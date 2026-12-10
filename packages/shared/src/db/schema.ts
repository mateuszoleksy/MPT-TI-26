import {
  date,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  index,
  customType,
} from 'drizzle-orm/pg-core';
import type { SourceOffer } from '../index.js';

const bytea = customType<{ data: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const offerCandidates = pgTable(
  'offer_candidates',
  {
    id: text('id').primaryKey(),
    store: text('store').notNull(),
    leafletId: text('leaflet_id').notNull(),
    name: text('name').notNull(),
    category: text('category'),
    reportedPrice: doublePrecision('reported_price').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to').notNull(),
    payload: jsonb('payload').$type<SourceOffer>().notNull(),
    updatedAt: timestamp('updated_at', {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('offer_candidates_store_dates').on(table.store, table.validFrom, table.validTo),
  ],
);

export const scrapeRuns = pgTable('scrape_runs', {
  id: serial('id').primaryKey(),
  recordedAt: timestamp('recorded_at', {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
  status: text('status').notNull(),
  saved: integer('saved').notNull(),
  details: jsonb('details').notNull(),
});

export const productImages = pgTable('product_images', {
  url: text('url').primaryKey(),
  contentType: text('content_type').notNull(),
  data: bytea('data').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  downloadedAt: timestamp('downloaded_at', {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
  source: text('source').default('blix').notNull(),
  ean: text('ean'),
  productName: text('product_name'),
  brand: text('brand'),
});

export const offerImageMatches = pgTable(
  'offer_image_matches',
  {
    offerId: text('offer_id')
      .primaryKey()
      .references(() => offerCandidates.id, { onDelete: 'cascade' }),
    imageUrl: text('image_url').references(() => productImages.url),
    status: text('status').notNull(),
    matchMethod: text('match_method').notNull(),
    matchScore: doublePrecision('match_score').notNull(),
    matchedAt: timestamp('matched_at', {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('offer_image_matches_status_idx').on(table.status)],
);
