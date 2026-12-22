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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { SourceOffer } from '../index.js';

const bytea = customType<{ data: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    name: text('name'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('users_email_unique').on(table.email)],
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_sessions_token_hash_unique').on(table.tokenHash),
    index('user_sessions_user_id_idx').on(table.userId),
    index('user_sessions_expires_at_idx').on(table.expiresAt),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type UserSession = typeof userSessions.$inferSelect;
export type NewUserSession = typeof userSessions.$inferInsert;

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
