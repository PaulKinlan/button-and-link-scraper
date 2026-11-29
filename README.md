# button-and-link-scraper

A Node.js CLI tool using Puppeteer and `sharp` to scrape web pages and capture labeled screenshots of `<button>` / `[role=button]` elements and visible text `<a>` links for training an accessibility ML classifier.

## Features

- **Element filtering & visibility checks:** Extracts visible, non-occluded `<button>`, `<input type="submit">`, and `[role="button"]` elements (`buttons`), plus text-only `<a>` links (`text-links`, excluding `[role="button"]`, `<img>`, and nested `<button>` elements).
- **Normal & hover capture:** Captures PNG and compressed JPEG (`quality: 25`) screenshots for buttons (normal and hover states) and text links (normal state).
- **Per-URL extraction filters:** Supports `[button,link]:<url>`, `[button]:<url>`, `[link]:<url>`, or plain `<url>` entries (`http:`, `https:`, and `file:`).
- **Browser resolution:** Uses a CLI-supplied path, `PUPPETEER_EXECUTABLE_PATH`, Puppeteer's bundled browser, or common system Chrome/Chromium paths.
- **ML dataset & training pipeline:** Includes `urls.txt`, deduplication/archive scripts, `.github/workflows/generate-training-data.yml`, and the TensorFlow training script in `ml/train.py`.

## Requirements

- Node.js `>=20.0.0`
- Google Chrome / Chromium (managed by Puppeteer or configured via `PUPPETEER_EXECUTABLE_PATH` / `--executable-path`)

## Setup

```sh
npm install
```

## Usage

Scrape all entries listed in `urls.txt` into `./data/images/`:

```sh
npm run scrape
```

Or pass individual URLs, custom input files, or output directories:

```sh
node index.js --url "[button,link]:https://example.com"
node index.js --file urls.txt --out ./data/images
node index.js --help
```

### CLI Options

- `--url`, `-u` — URL entry to scrape (repeatable)
- `--file`, `-f` — Path to a newline-delimited URL list (ignores blank lines and `#` comments)
- `--out`, `-o` — Output directory (defaults to `./data/images`)
- `--executable-path` — Explicit Chrome/Chromium executable path
- `--verbose` — Forward browser console messages to stdout
- `--help`, `-h` — Print usage summary

### Scripts

- `npm run check` — Syntax-check `index.js` and `test/index.test.js` (`node --check`)
- `npm test` — Run tests (`node --test test/index.test.js`, includes a local Puppeteer integration test)
- `npm run scrape` — Scrape `urls.txt` (`node index.js --file urls.txt`)
- `npm run clean` — Remove scraped `.png`/`.jpeg` files under `./data/images/{buttons,text-links}/`
- `npm run dedupe-images` — Remove duplicate scraped images by SHA hash
- `npm run sha` — Generate sorted SHA checksums into `./data/images.sha`
- `npm run generate-zip` — Archive `./data/images/` into `./data/images.tgz`

## Project Layout

- `index.js` — CLI entrypoint, URL parser, Puppeteer scraper, and `sharp` screenshot saver
- `urls.txt` — Curated list of target URLs with `[button]` / `[link]` filters
- `data/` — Dataset directory and `images.sha`
- `ml/train.py`, `ml/README.md` — TensorFlow CNN training script consuming the `latest` release archive
- `test/index.test.js` — Unit and local HTTP server integration tests
- `.github/workflows/generate-training-data.yml` — Runs tests, scrapes `urls.txt`, deduplicates, and uploads `data/images.tgz` to the `latest` release

## License

Licensed under the [Apache License 2.0](licence).
