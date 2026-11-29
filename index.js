import fs from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import minimist from "minimist";
import puppeteer from "puppeteer";
import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";

const DEFAULT_OUTPUT_DIR = "./data/images";
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "file:"]);

const log = (str) => process.stdout.write(str);

/**
 * Parses a URL line such as `[button,link]:https://example.com` or a plain URL.
 * Returns null for empty or comment lines.
 */
export function parseUrlEntry(rawLine) {
  if (typeof rawLine !== "string") {
    throw new TypeError("URL entry must be a string");
  }

  const trimmed = rawLine.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  const taggedMatch = /^\[([^\]]+)\]:\s*(.+)$/.exec(trimmed);
  let extract;
  let url;

  if (taggedMatch) {
    const filter = taggedMatch[1].toLowerCase();
    url = taggedMatch[2].trim();
    extract = {
      button: filter.includes("button"),
      link: filter.includes("link"),
    };
  } else {
    url = trimmed;
    extract = { button: true, link: true };
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid URL entry: ${rawLine}`);
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      `Unsupported URL protocol "${parsed.protocol}" in entry: ${rawLine}`
    );
  }

  return { url: parsed.href, extract };
}

/**
 * Loads non-empty URL entries from a newline-delimited file.
 */
export async function loadUrlsFromFile(filePath) {
  const contents = await readFile(filePath, "utf8");
  return contents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

/**
 * Resolves a browser executable from options, env, Puppeteer cache, or OS Chrome.
 */
export function resolveExecutablePath(preferredPath) {
  if (preferredPath) {
    return preferredPath;
  }

  if (process.env.PUPPETEER_EXECUTABLE_PATH) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }

  try {
    const bundled = puppeteer.executablePath();
    if (bundled && fs.existsSync(bundled)) {
      return bundled;
    }
  } catch {
    // Fall through to system browser candidates.
  }

  const systemCandidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];

  return systemCandidates.find((candidate) => fs.existsSync(candidate));
}

export async function navigate(browser, url, { logConsole = false } = {}) {
  const page = await browser.newPage();
  try {
    if (logConsole) {
      page.on("console", (msg) => console.log(msg.text()));
    }
    await page.goto(url, { waitUntil: "load" });
    await page.addStyleTag({ content: "* { scroll-behavior: auto !important; }" });
    return page;
  } catch {
    await page.close().catch(() => {});
    return null;
  }
}

export async function saveScreenshot(
  buffer,
  uuid,
  className,
  state,
  outputDir = DEFAULT_OUTPUT_DIR
) {
  const targetDir = path.join(outputDir, className);
  await mkdir(targetDir, { recursive: true });

  const image = sharp(buffer);
  const pngPath = path.join(targetDir, `${uuid}-${state}.png`);
  const jpegPath = path.join(targetDir, `${uuid}-${state}.jpeg`);

  await Promise.all([
    image.clone().png().toFile(pngPath),
    image.clone().jpeg({ quality: 25 }).toFile(jpegPath),
  ]);

  return { pngPath, jpegPath };
}

/**
 * Computes a padded clip rectangle clamped within document/viewport bounds.
 */
export function computeClipRect({
  x,
  y,
  width,
  height,
  scrollX,
  scrollY,
  maxRight,
  maxBottom,
  padding = 10,
}) {
  if (width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }

  const rawX = scrollX + x - padding;
  const rawY = scrollY + y - padding;
  const clipX = Math.max(rawX, 0);
  const clipY = Math.max(rawY, 0);
  const clipWidth = Math.min(rawX + width + padding * 2, maxRight) - clipX;
  const clipHeight = Math.min(rawY + height + padding * 2, maxBottom) - clipY;

  if (clipWidth <= 0 || clipHeight <= 0) {
    return { width: 0, height: 0 };
  }

  return { x: clipX, y: clipY, width: clipWidth, height: clipHeight };
}

async function measureVisibleClipRect(page, elementHandle, { checkCorners }) {
  const layout = await page.evaluate(
    (el, verifyCorners) => {
      function isPointVisible(element, px, py) {
        const stack = document.elementsFromPoint(px, py);
        if (stack.length === 0) {
          return false;
        }
        return stack[0] === element || element.contains(stack[0]);
      }

      el.scrollIntoView({
        behavior: "auto",
        block: "center",
        inline: "center",
      });

      const { x, y, width, height } = el.getBoundingClientRect();
      if (width <= 0 || height <= 0) {
        return null;
      }

      if (!isPointVisible(el, x + width / 2, y + height / 2)) {
        return null;
      }

      if (verifyCorners) {
        const padX = Math.min(10, width / 4);
        const padY = Math.min(10, height / 4);
        const cornersVisible =
          isPointVisible(el, x + padX, y + padY) &&
          isPointVisible(el, x + width - padX, y + padY) &&
          isPointVisible(el, x + padX, y + height - padY) &&
          isPointVisible(el, x + width - padX, y + height - padY);
        if (!cornersVisible) {
          return null;
        }
      }

      return {
        x,
        y,
        width,
        height,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        maxRight: Math.max(
          document.documentElement.scrollWidth,
          window.innerWidth
        ),
        maxBottom: Math.max(
          document.documentElement.scrollHeight,
          window.innerHeight
        ),
      };
    },
    elementHandle,
    checkCorners
  );

  if (!layout) {
    return { width: 0, height: 0 };
  }

  return computeClipRect(layout);
}

async function extractElements(
  page,
  { selector, className, checkCorners, includeHover, outputDir = DEFAULT_OUTPUT_DIR }
) {
  const handles = await page.$$(selector);
  const output = [];

  for (const handle of handles) {
    const bounding = await handle.boundingBox();
    if (bounding == null || bounding.width <= 0 || bounding.height <= 0) {
      continue;
    }

    const rect = await measureVisibleClipRect(page, handle, { checkCorners });
    if (rect.width <= 0 || rect.height <= 0) {
      continue;
    }

    const uuid = uuidv4();
    const screenshot = await page.screenshot({ clip: rect });
    output.push(screenshot);
    await saveScreenshot(screenshot, uuid, className, "normal", outputDir);

    if (includeHover) {
      await handle.hover();
      const screenshotHover = await page.screenshot({ clip: rect });
      output.push(screenshotHover);
      await saveScreenshot(screenshotHover, uuid, className, "hover", outputDir);
    }
  }

  return output;
}

export function extractLinks(page, outputDir = DEFAULT_OUTPUT_DIR) {
  return extractElements(page, {
    selector: "a:not([role=button]):not(:has(img)):not(:has(button))",
    className: "text-links",
    checkCorners: false,
    includeHover: false,
    outputDir,
  });
}

export function extractButtons(page, outputDir = DEFAULT_OUTPUT_DIR) {
  return extractElements(page, {
    selector:
      "button, input[type='button'], input[type='submit'], input[type='reset'], input[type='file']",
    className: "buttons",
    checkCorners: true,
    includeHover: true,
    outputDir,
  });
}

export async function get(
  urls = [],
  browser,
  { outputDir = DEFAULT_OUTPUT_DIR, logConsole = false, quiet = false } = {}
) {
  const results = [];

  for (let urlIdx = 0; urlIdx < urls.length; urlIdx++) {
    const entry = parseUrlEntry(urls[urlIdx]);
    if (!entry) {
      continue;
    }

    const { url, extract } = entry;
    if (!quiet) {
      log(`Fetching ${urlIdx + 1}/${urls.length} ${url}`);
    }

    const page = await navigate(browser, url, { logConsole });

    if (page != null) {
      try {
        let buttons = [];
        let links = [];

        if (extract.button) {
          buttons = await extractButtons(page, outputDir);
        }
        if (extract.link) {
          links = await extractLinks(page, outputDir);
        }

        if (!quiet) {
          log(
            `. Done. Buttons: ${buttons.length}, Links: ${links.length}\n`
          );
        }
        results.push({
          url,
          ok: true,
          buttons: buttons.length,
          links: links.length,
        });
      } catch (err) {
        if (!quiet) {
          log(`. Failed.\n`);
        }
        console.error(`url ${url} failed with error`, err);
        results.push({ url, ok: false, error: err });
      } finally {
        await page.close().catch(() => {});
      }
    } else {
      if (!quiet) {
        log(`. Failed.\n`);
      }
      console.error(`url ${url} failed`);
      results.push({ url, ok: false });
    }
  }

  return results;
}

export async function init(urls = [], options = {}) {
  const {
    outputDir = DEFAULT_OUTPUT_DIR,
    executablePath,
    headless = true,
    launchArgs,
    logConsole = false,
    quiet = false,
  } = options;

  const resolvedPath = resolveExecutablePath(executablePath);
  const launchOptions = {
    devtools: false,
    defaultViewport: null,
    headless,
  };
  if (resolvedPath) {
    launchOptions.executablePath = resolvedPath;
  }
  if (Array.isArray(launchArgs) && launchArgs.length > 0) {
    launchOptions.args = launchArgs;
  }

  const browser = await puppeteer.launch(launchOptions);
  try {
    return await get(urls, browser, { outputDir, logConsole, quiet });
  } finally {
    await browser.close();
  }
}

export async function parseCliArgs(argv = process.argv.slice(2)) {
  const args = minimist(argv, {
    string: ["url", "file", "out", "executable-path"],
    boolean: ["help", "verbose"],
    alias: { f: "file", o: "out", u: "url", h: "help" },
  });

  if (args.help) {
    return { help: true, urls: [], options: {} };
  }

  const urls = [];
  if (typeof args.url === "string") {
    urls.push(args.url);
  } else if (Array.isArray(args.url)) {
    urls.push(...args.url.filter((u) => typeof u === "string"));
  }

  if (typeof args.file === "string" && args.file.length > 0) {
    const fileUrls = await loadUrlsFromFile(args.file);
    urls.push(...fileUrls);
  }

  if (Array.isArray(args._) && args._.length > 0) {
    urls.push(...args._.map(String));
  }

  return {
    help: false,
    urls,
    options: {
      outputDir: args.out || DEFAULT_OUTPUT_DIR,
      executablePath: args["executable-path"],
      logConsole: Boolean(args.verbose),
    },
  };
}

async function runCli() {
  const { help, urls, options } = await parseCliArgs();
  if (help) {
    console.log(
      "Usage: node index.js [--url <entry> ...] [--file <urls.txt>] [--out <dir>] [--executable-path <path>]"
    );
    return;
  }

  if (urls.length === 0) {
    console.error(
      "No URLs specified. Pass --url <entry> or --file <path>."
    );
    process.exitCode = 1;
    return;
  }

  await init(urls, options);
  console.log("done");
}

const isEntrypoint =
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) ===
    fs.realpathSync(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runCli().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
