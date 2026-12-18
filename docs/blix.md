# Blix scraper and OCR

Run commands from the repository root in Bash/WSL. Complete [database setup](integration.md) before using `--persist`. Batch imports cover leaflets currently listed as active.

## Local setup

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r apps/scraper/scripts/requirements-ocr.txt
```

Activate `.venv` in each OCR terminal, or set `PYTHON` to its Python executable.

## Import

Preview one leaflet without writing to PostgreSQL. Set `LEAFLET_ID` to the number in its Blix URL and adjust the store and product name:

```sh
npm run --silent offers:conditions -- --store biedronka --leaflet "$LEAFLET_ID" --match 'product name' --ocr --json
```

Small batch for both stores:

```sh
npm run offers:conditions -- --all --ocr --budget 8 --state "$HOME/.cache/promki/ocr.json" --persist
```

Full cycle, continuing from the same state:

```sh
time npm run offers:conditions -- --all --ocr --drain --budget 36 --max-hours 4 --state "$HOME/.cache/promki/ocr.json" --persist
```

`--all` discovers both stores. Add `--store lidl` or `--store biedronka` to select one. `--persist` saves to the database. Without `--drain`, the budget limits the run.

Progress is saved after each batch. Repeat the command to resume or refresh. New or changed offers are queued again. Do not run two workers on the same state file.

Duration depends on hardware, offer count, network and cache. `time` measures the run. Four hours is a processing limit, not an estimate. A running batch may finish after it.

`pending: 0` and `complete: true` mean processing finished without reported failures. They do not mean every field was recognized. Batch exit codes are **0** for no errors or pending work, **1** for source or OCR errors, and **2** for pending work. npm also labels code 2 as a failed command. Add `--json` for error details. To save the result:

```sh
npm run --silent offers:conditions -- --all --ocr --budget 8 --state "$HOME/.cache/promki/ocr.json" --persist --json > result.json
```

Reprocess saved text without downloads or OCR:

```sh
npm run offers:conditions -- --cached-only --state "$HOME/.cache/promki/ocr.json" --persist
```

Import without OCR: `npm run offers:blix -- --store lidl --persist` (or `biedronka`).

## Docker

Start the standard stack as described in [integration.md](integration.md), then:

```sh
docker compose --profile worker build ocr
docker compose --profile worker run --rm ocr
```

This is the canonical one-shot OCR mode; it uses the image default command from `Dockerfile.ocr`. Python is included. State and the `/data/ocr` image/OCR cache are stored in the named `ocrdata` volume, so the cache survives container removal and later runs. The worker runs one cycle with a four-hour processing limit. Repeat to resume. A basic reimport preserves OCR details when the source record matches. Changes to the source price, dates or image link require a fresh OCR read.

## Scheduled OCR

```sh
docker compose -f docker-compose.yml -f docker-compose.ocr.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.ocr.yml logs -f scraper
```

This intentionally overrides the image command with the scheduled `dist/index.js --ocr` entry point. It uses `SCRAPE_CRON` and `SCRAPE_TZ` (default 06:00 in Warsaw), waits for migrations, imports both stores and saves OCR progress in the same named `ocrdata` volume. Each cycle saves basic offers before processing OCR batches. After four hours, the cycle finishes the current batch and stops. The one-shot and scheduled modes share `/data` but must not run concurrently against the same state.

On the measured ASUS Zenbook 14 (6 CPU cores / 12 logical threads), four OCR threads were fastest in the five-offer CPU benchmark. `OCR_THREADS=4` is the Docker default; lower it in `.env` if the laptop becomes unresponsive under sustained load.

`OCR_PAGE_MAX_SIDE=1280` is enabled by default for full-page context scans only. It has a separate cache from product crops. The product crop detector remains at 1600 px: tests at 1024 and 1280 px missed or fragmented some offer prices in the five-offer sample.

The 1280 px full-page sample also did not return the `54,99` Ostoya price as one line, although the original-resolution product crop still detected its `54` and `99` tokens. Treat the page limit as a context-only speed/quality trade-off; verify promotions whose reward text is only present outside the product crop.

`OCR_REUSE_UNCHANGED=1` is enabled by default. It reuses saved conditions only when the page image hash and OCR configuration match; the earlier run must have completed the full-page read. The worker still checks image freshness using its HTTP cache. The OCR configuration version was bumped, so the first run after this change will reprocess results produced by the previous OCR settings.

If a required full-page read fails, the offer stays in the queue and keeps its last successful OCR result if the source offer is unchanged. The batch report's `ocrInferences` counts successful new reads of offer crops. Full-page reads are outside this count.

Both Docker OCR modes fetch the next page while OCR processes the current one. HTTP requests run one at a time with a configurable `OCR_FETCH_DELAY` (default 0.4 seconds plus up to 0.1 seconds of jitter; accepted range 0.1–2 seconds). Set `OCR_PREFETCH_PAGES=0` in `.env` to disable prefetching.

To test the same mode once on the local database, activate `.venv` and run:

```sh
npm run scrape:once -w @promo/scraper -- --ocr
```

## Checks and limits

```sh
npm test
python -m unittest discover -s apps/scraper/scripts
```

Missing or conflicting fields remain unknown. For priced bundles, OCR also checks the full page and attaches the condition when the reward name and price match the offer. Other conditions outside the product crop may be missed. Empty leaflets are reported while other sources continue.

Regular, previous and lowest-30-days prices stay separate. OCR reuses identical image crops. The same offer on several pages or leaflets is shown once when its product, package size, prices, dates and conditions agree. Grouped offers keep their source links.

## Product image downloader

The image downloader retrieves product images from Blix
using image URLs stored in the offer candidates.

Apply database migrations and import offers before running
the downloader.

Preview pending images without downloading:

```sh
npm run offers:images -- --dry-run
```

Download a limited batch:

```sh
npm run offers:images -- --limit 5
```

Download all pending images:

```sh
npm run offers:images
```

Images are stored in the PostgreSQL `product_images` table
with their source URL, binary data, MIME type, size and
download timestamp.

The downloader supports:

- HTTPS URLs from imgproxy.blix.pl.
- A 15-second request timeout.
- A maximum of three download attempts.
- A two-second delay before each request.
- Exponential backoff and Retry-After handling.
- Retries for network errors, HTTP 408, 429 and 5xx.
- Image MIME type validation and a 10 MB size limit.
- URL-based deduplication.
- Resuming downloads without duplicating saved images.

Failed downloads remain pending and can be retried by
running the command again.

The downloader is independent of the OCR image cache.
It does not change existing offer image URLs or frontend
image rendering.

## Product image matching

Match downloaded images in `product_images` to offers in `offer_candidates` (results are stored in `offer_image_matches` and served by `GET /api/offers/:id/image`):

1. Exact **EAN** match (`method: 'ean'`).
2. **Direct** source URL match against downloaded `product_images` (`method: 'direct'`).
3. **Name + brand** token similarity with Polish normalization and configurable threshold (`method: 'name_brand'`).
4. Explicit **placeholder** fallback when no candidate meets the threshold (`status: 'placeholder'`).

Run matching manually (preview without writing with `--dry-run`, adjust similarity cutoff with `--threshold`, or print JSON with `--json`):

```sh
npm run offers:match-images -- --dry-run
npm run offers:match-images -- --threshold 0.80 --json
```

`npm run offers:images` also refreshes image matches automatically after downloading unless `--no-match` is passed.
