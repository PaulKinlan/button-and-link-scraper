import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  computeClipRect,
  init,
  loadUrlsFromFile,
  parseCliArgs,
  parseUrlEntry,
  resolveExecutablePath,
  saveScreenshot,
} from "../index.js";

test("computeClipRect adds padding and clamps to document bounds", () => {
  assert.deepEqual(
    computeClipRect({
      x: 2,
      y: 3,
      width: 50,
      height: 20,
      scrollX: 0,
      scrollY: 0,
      maxRight: 100,
      maxBottom: 100,
    }),
    { x: 0, y: 0, width: 62, height: 33 }
  );

  assert.deepEqual(
    computeClipRect({
      x: 85,
      y: 80,
      width: 15,
      height: 20,
      scrollX: 0,
      scrollY: 0,
      maxRight: 100,
      maxBottom: 100,
    }),
    { x: 75, y: 70, width: 25, height: 30 }
  );

  assert.deepEqual(
    computeClipRect({
      x: 10,
      y: 10,
      width: 0,
      height: 20,
      scrollX: 0,
      scrollY: 0,
      maxRight: 100,
      maxBottom: 100,
    }),
    { width: 0, height: 0 }
  );
});

test("parseUrlEntry parses tagged, untagged, blank, and invalid entries", () => {
  assert.deepEqual(parseUrlEntry("[button,link]:https://example.com/a"), {
    url: "https://example.com/a",
    extract: { button: true, link: true },
  });

  assert.deepEqual(parseUrlEntry("[link]:https://example.com/b"), {
    url: "https://example.com/b",
    extract: { button: false, link: true },
  });

  assert.deepEqual(parseUrlEntry("[button]:https://example.com/c"), {
    url: "https://example.com/c",
    extract: { button: true, link: false },
  });

  assert.deepEqual(parseUrlEntry("https://example.com/plain"), {
    url: "https://example.com/plain",
    extract: { button: true, link: true },
  });

  assert.equal(parseUrlEntry("   "), null);
  assert.equal(parseUrlEntry("# comment"), null);

  assert.throws(() => parseUrlEntry("[link]:not-a-url"), /Invalid URL entry/);
  assert.throws(
    () => parseUrlEntry("javascript:alert(1)"),
    /Unsupported URL protocol/
  );
});

test("loadUrlsFromFile loads and validates all entries from urls.txt", async () => {
  const entries = await loadUrlsFromFile(
    new URL("../urls.txt", import.meta.url)
  );
  assert.ok(entries.length > 0);
  const firstParsed = parseUrlEntry(entries[0]);
  assert.equal(firstParsed.url, "https://paul.kinlan.me/");
  assert.deepEqual(firstParsed.extract, { button: false, link: true });

  for (const entry of entries) {
    const parsed = parseUrlEntry(entry);
    assert.ok(parsed && parsed.url);
  }
});

test("parseCliArgs supports --url, --file, --out, and --help", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "scraper-cli-"));
  const urlsFile = path.join(tmpDir, "urls.txt");
  await writeFile(
    urlsFile,
    "# comment\n\n[link]:https://example.com/1\n[button]:https://example.com/2\n"
  );

  try {
    const parsed = await parseCliArgs([
      "--url",
      "[button,link]:https://example.com/0",
      "--file",
      urlsFile,
      "--out",
      tmpDir,
    ]);
    assert.equal(parsed.help, false);
    assert.equal(parsed.urls.length, 3);
    assert.equal(parsed.options.outputDir, tmpDir);

    const helpParsed = await parseCliArgs(["--help"]);
    assert.equal(helpParsed.help, true);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("saveScreenshot writes valid PNG and JPEG files", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "scraper-img-"));
  try {
    const pngBuffer = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 3,
        background: { r: 20, g: 120, b: 220 },
      },
    })
      .png()
      .toBuffer();

    const { pngPath, jpegPath } = await saveScreenshot(
      pngBuffer,
      "sample-id",
      "buttons",
      "normal",
      tmpDir
    );

    const [pngMeta, jpegMeta] = await Promise.all([
      sharp(pngPath).metadata(),
      sharp(jpegPath).metadata(),
    ]);

    assert.equal(pngMeta.format, "png");
    assert.equal(pngMeta.width, 40);
    assert.equal(pngMeta.height, 20);
    assert.equal(jpegMeta.format, "jpeg");
    assert.equal(jpegMeta.width, 40);
    assert.equal(jpegMeta.height, 20);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("scrapes local page buttons and links without crashing on single-type filters", async () => {
  const executablePath = resolveExecutablePath();
  assert.ok(
    executablePath && fs.existsSync(executablePath),
    "Expected Chrome/Chromium executable to run headless integration test"
  );

  const html = `<!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <style>
        body { margin: 40px; font-family: sans-serif; }
        .row { margin: 24px 0; }
        .overlay-wrap { position: relative; display: inline-block; }
        .overlay-cover {
          position: absolute;
          inset: 0;
          background: rgba(255, 0, 0, 0.8);
          z-index: 10;
        }
      </style>
    </head>
    <body>
      <div class="row">
        <a id="plain-link" href="/plain">Plain text link</a>
      </div>
      <div class="row">
        <a id="nested-link" href="/nested"><span>Nested span link</span></a>
      </div>
      <div class="row">
        <a id="role-btn-link" href="/btn" role="button">Role button link</a>
      </div>
      <div class="row">
        <a id="img-link" href="/img"><img alt="pixel" width="16" height="16" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" /></a>
      </div>
      <div class="row overlay-wrap">
        <a id="occluded-link" href="/hidden">Occluded link</a>
        <div class="overlay-cover"></div>
      </div>
      <div class="row">
        <button id="primary-btn" type="button">Primary Button</button>
      </div>
      <div class="row">
        <button id="tiny-btn" type="button" style="width: 14px; height: 14px; padding: 0; border: 1px solid #000;">+</button>
      </div>
      <div class="row">
        <input id="submit-input" type="submit" value="Submit Form" />
      </div>
      <div class="row overlay-wrap">
        <button id="occluded-btn" type="button">Hidden Button</button>
        <div class="overlay-cover"></div>
      </div>
    </body>
  </html>`;

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "scraper-e2e-"));

  try {
    const results = await init(
      [
        `[button,link]:${baseUrl}`,
        `[link]:${baseUrl}`,
        `[button]:${baseUrl}`,
      ],
      {
        outputDir: tmpDir,
        executablePath,
        launchArgs: ["--no-sandbox", "--disable-setuid-sandbox"],
        quiet: true,
      }
    );

    assert.equal(results.length, 3);
    assert.deepEqual(
      results.map((r) => ({ ok: r.ok, buttons: r.buttons, links: r.links })),
      [
        { ok: true, buttons: 6, links: 2 },
        { ok: true, buttons: 0, links: 2 },
        { ok: true, buttons: 6, links: 0 },
      ]
    );

    const buttonFiles = await readdir(path.join(tmpDir, "buttons"));
    const linkFiles = await readdir(path.join(tmpDir, "text-links"));
    // 2 runs with buttons * 3 visible buttons * 2 states (normal, hover) * 2 formats (png, jpeg) = 24
    assert.equal(buttonFiles.length, 24);
    // 2 runs with links * 2 visible links * 1 state (normal) * 2 formats (png, jpeg) = 8
    assert.equal(linkFiles.length, 8);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(tmpDir, { recursive: true, force: true });
  }
});
