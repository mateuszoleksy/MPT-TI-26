import { parseArgs } from 'node:util';
import {
  connectDatabase,
  listPendingImageUrls,
  matchAndSaveOfferImages,
  saveProductImage,
} from '@promo/shared/db';
import { downloadImage } from './image-downloader.js';

async function main() {
  const { values: args } = parseArgs({
    options: {
      limit: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'no-match': { type: 'boolean' },
    },
  });

  const limit = args.limit === undefined ? Number.MAX_SAFE_INTEGER : Number(args.limit);

  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('--limit must be a positive integer');
  }

  const database = connectDatabase();

  try {
    const pending = await listPendingImageUrls(database.db);
    const urls = pending.slice(0, limit);

    console.info(`[images] Pending images: ${pending.length}`);
    console.info(`[images] Selected images: ${urls.length}`);

    if (args['dry-run']) {
      console.table(urls.slice(0, 20));
      console.info('[images] Dry run: no images downloaded.');
      return;
    }

    let saved = 0;
    let skipped = 0;
    let failed = 0;

    for (const [index, url] of urls.entries()) {
      console.info(`[images] Processing ${index + 1}/${urls.length}`);

      try {
        const image = await downloadImage(url);
        const inserted = await saveProductImage(database.db, {
          ...image,
          url,
        });

        if (inserted) {
          saved++;
          console.info(`[images] Saved ${image.data.length} bytes`);
        } else {
          skipped++;
          console.info('[images] Image already exists');
        }
      } catch (error) {
        failed++;

        const message = error instanceof Error ? error.message : String(error);

        console.error(`[images] Failed: ${url}: ${message}`);
      }
    }

    console.info('[images] Summary:');
    console.table({
      pending: pending.length,
      selected: urls.length,
      saved,
      skipped,
      failed,
      remaining: pending.length - saved - skipped,
    });

    if (!args['no-match']) {
      const matchSummary = await matchAndSaveOfferImages(database.db);
      console.info(
        `[images] Matched ${matchSummary.matched}/${matchSummary.total} offers (${Math.round(matchSummary.coverageRatio * 100)}%), placeholder: ${matchSummary.placeholder}`,
      );
    }

    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));

  process.exitCode = 1;
});
