import { parseArgs } from 'node:util';
import { DEFAULT_IMAGE_MATCH_THRESHOLD } from '@promo/shared';
import { connectDatabase, matchAndSaveOfferImages } from '@promo/shared/db';

async function main() {
  const { values: args } = parseArgs({
    options: {
      threshold: { type: 'string' },
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });

  const minSimilarity =
    args.threshold === undefined ? DEFAULT_IMAGE_MATCH_THRESHOLD : Number(args.threshold);

  if (!Number.isFinite(minSimilarity) || minSimilarity <= 0 || minSimilarity > 1) {
    throw new Error('--threshold must be a number in (0, 1]');
  }

  const database = connectDatabase();

  try {
    const summary = await matchAndSaveOfferImages(database.db, {
      minSimilarity,
      dryRun: Boolean(args['dry-run']),
    });

    if (args.json) {
      console.info(
        JSON.stringify({
          dryRun: Boolean(args['dry-run']),
          minSimilarity,
          ...summary,
        }),
      );
      return;
    }

    const coveragePercent = `${(summary.coverageRatio * 100).toFixed(1)}%`;
    console.info(
      `[images:match] ${args['dry-run'] ? 'Dry run — ' : ''}Matched ${summary.matched}/${summary.total} offers (${coveragePercent})`,
    );
    console.table({
      total: summary.total,
      matched: summary.matched,
      placeholder: summary.placeholder,
      coverage: coveragePercent,
      ean: summary.byMethod.ean,
      direct: summary.byMethod.direct,
      name_brand: summary.byMethod.name_brand,
      none: summary.byMethod.none,
    });
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));

  process.exitCode = 1;
});
