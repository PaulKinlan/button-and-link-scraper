# Should be a link

In accessibility, it's important to make sure that links are styled as links.

I'd like to see if I can build a simple ML model that detects if a link is styled as a button or not.

## Requirements

- Node.js `>=20.0.0`
- Google Chrome / Chromium (managed by Puppeteer or via `PUPPETEER_EXECUTABLE_PATH`)

## Setup

```sh
npm install
```

## Usage

Scrape all entries from `urls.txt` into `./data/images/`:

```sh
npm run scrape
```

Or scrape individual URLs / custom files:

```sh
node index.js --url "[button,link]:https://example.com"
node index.js --file urls.txt --out ./data/images
```

Run syntax checks and automated tests (uses a local test server; no external network access required):

```sh
npm run check
npm test
```

## Proposal

1. Get the data. What do buttons look like?
   1. Get a list of text links, and a list of image links
   2. Get a list of buttons.
   3. Get an image of each button and each link.
   4. Hand validate the images.
2. Split the data into a training set and a test set.
3. Train a model
4. Evaluate the model.
5. ???
6. Profit. Deploy the model.
