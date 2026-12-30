import { createHash } from 'node:crypto';
import pg from 'pg';
import { type SQL, and, asc, desc, eq, gte, inArray, like, lte, or, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  DEFAULT_IMAGE_MATCH_THRESHOLD,
  OfferImageMatchSchema,
  SourceOfferSchema,
  createImageCatalogIndex,
  extractOfferBrand,
  extractOfferEan,
  filterAndRankOffers,
  foldPolishText,
  matchOfferImage,
  rankOffersForQuickCategory,
  quickCategories,
  stemPolishWord,
  normalizeEan,
  warsawDate,
  type ImageCandidateRecord,
  type ImageMatchMethod,
  type OfferFilters,
  type OfferImageMatch,
  type SourceOffer,
} from '../index.js';
import * as schema from './schema.js';

export function connectDatabase(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is required');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 10_000, max: 5 });
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}
export type Database = NodePgDatabase<typeof schema>;
export {
  EmailTakenError,
  createInMemoryAuthRepository,
  createPostgresAuthRepository,
  createUser,
  createUserSession,
  deleteExpiredUserSessions,
  findActiveUserSessionByTokenHash,
  findUserByEmail,
  findUserById,
  findUserSessionWithUserByTokenHash,
  revokeUserSession,
  type AuthRepository,
  type AuthSessionRecord,
  type AuthSessionWithUser,
  type AuthUserRecord,
  type CreateUserInput,
  type CreateUserSessionInput,
  type User,
  type UserSession,
} from './auth.js';

export async function checkDatabase(db: Database) {
  await db.execute(sql`select 1`);
}

function withoutEvidence(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutEvidence);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== 'evidence' && key !== 'sourceUrl')
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, withoutEvidence(item)]),
    );
  return value;
}

/**
 * The same offer printed on several pages or leaflets gets one key, so the list shows it once.
 * Offers without a known package size, outdated data or conflicting conditions are never grouped.
 */
export function duplicateKey(offer: SourceOffer) {
  const assortment = offer.assortment as { unit?: string; amount?: number } | undefined;
  const unit = offer.unit ?? assortment?.unit;
  const unitQuantity = offer.unitQuantity ?? assortment?.amount;
  const promotion = offer.promotion as { conflicts?: unknown[] } | undefined;
  if (!unit || !(Number(unitQuantity) > 0) || offer.stale || offer.ocrStale) return undefined;
  if (promotion?.conflicts?.length) return undefined;
  return createHash('sha256')
    .update(
      JSON.stringify([
        offer.store,
        offer.offerKind,
        offer.name.trim().toLowerCase(),
        offer.reportedPrice,
        offer.priceRegular,
        offer.pricePrevious ?? null,
        offer.priceQuantity ?? null,
        unit,
        unitQuantity,
        offer.validFrom,
        offer.validTo,
        offer.requiresApp,
        offer.conditions,
        withoutEvidence(promotion ?? null),
      ]),
    )
    .digest('hex');
}

export async function saveSourceOffers(
  db: Database,
  input: unknown[],
  details?: { failures: unknown[]; pending: number; saved?: number },
) {
  const unique = new Map<string, SourceOffer>();
  for (const value of input) {
    const parsed = SourceOfferSchema.parse(value);
    const row = { ...parsed, duplicateKey: duplicateKey(parsed) };
    const previous = unique.get(row.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(row))
      throw new Error('Conflicting source occurrence');
    unique.set(row.id, row);
  }
  const rows = [...unique.values()];
  await db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += 100) {
      await tx
        .insert(schema.offerCandidates)
        .values(
          rows.slice(i, i + 100).map((row) => ({
            id: row.id,
            store: row.store,
            leafletId: row.leafletId,
            name: row.name,
            category: row.category,
            reportedPrice: row.reportedPrice,
            validFrom: row.validFrom,
            validTo: row.validTo,
            payload: row,
          })),
        )
        .onConflictDoUpdate({
          target: schema.offerCandidates.id,
          // A basic import can replace enriched data when the source offer changes.
          setWhere: sql`not (
            excluded.payload->'productDetails' is null
            and ${schema.offerCandidates.payload}->'productDetails' is not null
            and ${schema.offerCandidates.store} = excluded.store
            and ${schema.offerCandidates.leafletId} = excluded.leaflet_id
            and coalesce(${schema.offerCandidates.payload}->>'sourceName', ${schema.offerCandidates.name}) = excluded.name
            and ${schema.offerCandidates.category} is not distinct from excluded.category
            and ${schema.offerCandidates.reportedPrice} = excluded.reported_price
            and ${schema.offerCandidates.validFrom} = excluded.valid_from
            and ${schema.offerCandidates.validTo} = excluded.valid_to
            and ${schema.offerCandidates.payload}->'sourceUrl' is not distinct from excluded.payload->'sourceUrl'
            and ${schema.offerCandidates.payload}->'imageUrl' is not distinct from excluded.payload->'imageUrl'
          )`,
          set: {
            store: sql`excluded.store`,
            leafletId: sql`excluded.leaflet_id`,
            name: sql`excluded.name`,
            category: sql`excluded.category`,
            reportedPrice: sql`excluded.reported_price`,
            validFrom: sql`excluded.valid_from`,
            validTo: sql`excluded.valid_to`,
            payload: sql`excluded.payload`,
            updatedAt: new Date(),
          },
        });
    }
    if (details)
      await tx.insert(schema.scrapeRuns).values({
        status: details.failures.length || details.pending ? 'partial' : 'complete',
        saved: details.saved ?? rows.length,
        details,
      });
  });
  return rows.length;
}

function mapOfferRow(
  row: { payload: SourceOffer; imageMatch: OfferImageMatch | null },
  imageOfferId = row.payload.id,
) {
  const item = SourceOfferSchema.parse(row.payload);
  if (row.imageMatch) {
    item.imageMatch = OfferImageMatchSchema.parse({
      ...row.imageMatch,
      imagePath:
        row.imageMatch.status === 'matched'
          ? `/api/offers/${encodeURIComponent(imageOfferId)}/image`
          : null,
    });
  }
  return item;
}

export async function listSourceOffers(db: Database, filters: OfferFilters, now = new Date()) {
  const table = schema.offerCandidates;
  const oim = schema.offerImageMatches;
  const pi = schema.productImages;
  const clauses: (SQL | undefined)[] = [
    sql`coalesce(${table.payload}->>'offerKind', 'unknown') <> 'regular'`,
  ];
  if (filters.store?.length) clauses.push(inArray(table.store, filters.store));
  if (filters.category?.length) clauses.push(inArray(table.category, filters.category));
  if (filters.maxPrice !== undefined) clauses.push(lte(table.reportedPrice, filters.maxPrice));
  if (filters.activeOn)
    clauses.push(lte(table.validFrom, filters.activeOn), gte(table.validTo, filters.activeOn));
  else clauses.push(lte(table.validFrom, warsawDate(now)), gte(table.validTo, warsawDate(now)));
  if (filters.excludeAppOnly)
    clauses.push(
      sql`(${table.payload}->>'requiresApp' = 'false' OR (${table.payload}->>'checkedAt' IS NOT NULL AND coalesce(${table.payload}->>'requiresApp', ${table.payload}->'promotion'->'requiresApp'->>'value', 'false') <> 'true' AND ${table.payload}->'promotion'->'loyalty'->>'value' IS NULL)) AND ${table.payload}->>'stale' = 'false'`,
    );
  if (filters.minDiscount !== undefined) clauses.push(sql`false`);
  if (filters.q || filters.quickCategory) {
    const details = sql`${table.payload}->'productDetails'`;
    const detailText = ['description', 'details', 'notes', 'variant', 'flavor', 'ingredients'].map(
      (key) => sql`coalesce(${details}->${key}->>'value', ${details}->>${key})`,
    );
    const searchParts = [
      sql`coalesce(${table.name}, '')`,
      sql`coalesce(${table.payload}->>'sourceName', '')`,
      sql`coalesce(${table.payload}->>'brand', '')`,
      sql`coalesce(${table.category}, '')`,
      sql`coalesce(${table.payload}->>'conditions', '')`,
      sql`coalesce(${table.payload}->'assortment'->>'name', '')`,
      ...detailText.map((value) => sql`coalesce(${value}, '')`),
    ];
    const searchableText = sql`translate(lower(${sql.join(searchParts, sql` || ' ' || `)}), 'ąćęłńóśźż', 'acelnoszz')`;
    const escapeRegex = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (filters.q) {
      const foldedQuery = foldPolishText(filters.q);
      if (/[%_\\]/.test(filters.q)) {
        clauses.push(like(searchableText, `%${foldedQuery.replace(/[\\%_]/g, '\\$&')}%`));
      } else {
        const terms = foldedQuery.split(/\s+/).filter(Boolean);
        clauses.push(
          or(
            ...terms.map(
              (term) =>
                sql`${searchableText} ~ ${`(^|[^a-z0-9])${escapeRegex(stemPolishWord(term))}`}`,
            ),
          ),
        );
      }
    }
    if (filters.quickCategory && !filters.q) {
      const alternatives = quickCategories[filters.quickCategory].keywords.map((keyword) => {
        const terms = keyword.toLowerCase().split(/\s+/).filter(Boolean);
        const fields = [sql`lower(${table.name})`, sql`lower(${table.payload}->>'sourceName')`];
        return and(...terms.map((term) => or(...fields.map((field) => like(field, `%${term}%`)))));
      });
      clauses.push(or(...alternatives));
    }
  }
  const where = and(...clauses);
  const packageUnit = sql`translate(lower(trim(coalesce(${table.payload}->>'unit', ${table.payload}->'assortment'->>'unit', ${table.payload}->'productDetails'->'quantity'->'value'->>'unit', ''))), 'ąćęłńóśźż', 'acelnoszz')`;
  const packageQuantity = sql`coalesce(${table.payload}->>'unitQuantity', ${table.payload}->'assortment'->>'amount', ${table.payload}->'productDetails'->'quantity'->'value'->>'amount', '')`;
  const priceQuantityUnit = sql`coalesce(${table.payload}->'priceQuantity'->>'unit', '')`;
  const priceQuantityAmount = sql`coalesce(${table.payload}->'priceQuantity'->>'amount', '')`;
  const packageSize = sql`translate(lower(regexp_replace(trim(coalesce(${table.payload}->'productDetails'->'packageSize'->>'value', ${table.payload}->'productDetails'->>'packageSize', '')), '\\s+', ' ', 'g')), 'ąćęłńóśźż', 'acelnoszz')`;
  const normalizedConditions = sql`translate(lower(regexp_replace(trim(coalesce(${table.payload}->>'conditions', '')), '\\s+', ' ', 'g')), 'ąćęłńóśźż', 'acelnoszz')`;
  const minQuantity = sql`coalesce(${table.payload}->'promotion'->'multiBuy'->'value'->>'quantity', ${table.payload}->'promotion'->'multiBuy'->'value'->>'minQuantity', ${table.payload}->'promotion'->'minQuantity'->>'value', '')`;
  const multiBuyKind = sql`coalesce(${table.payload}->'promotion'->'multiBuy'->'value'->>'kind', '')`;
  const multiBuyPercent = sql`coalesce(${table.payload}->'promotion'->'multiBuy'->'value'->>'percent', '')`;
  const promotionConflicts = sql`coalesce((${table.payload}->'promotion'->'conflicts')::text, '')`;
  const requiresApp = sql`coalesce(${table.payload}->>'requiresApp', ${table.payload}->'promotion'->'requiresApp'->>'value', 'unknown')`;
  const groupKey = sql`concat_ws('|', ${table.store}, regexp_replace(translate(lower(trim(${table.name})), 'ąćęłńóśźż', 'acelnoszz'), '\\s+', ' ', 'g'), ${table.reportedPrice}::text, ${table.validFrom}, ${table.validTo}, ${packageUnit}, ${packageQuantity}, ${priceQuantityUnit}, ${priceQuantityAmount}, ${packageSize}, coalesce(${table.payload}->>'offerKind', 'unknown'), ${normalizedConditions}, ${minQuantity}, ${multiBuyKind}, ${multiBuyPercent}, ${promotionConflicts}, ${requiresApp})`;
  const grouped = db
    .select({
      payload:
        sql<SourceOffer>`jsonb_set((jsonb_agg(${table.payload} order by (nullif(${table.payload}->>'conditions', '') is not null or ${table.payload}->>'offerKind' = 'price-reduction') desc, (coalesce(nullif(${table.payload}->>'priceRegular', '')::numeric, nullif(${table.payload}->>'pricePrevious', '')::numeric) is not null) desc, (nullif(${table.payload}->>'unitQuantity', '') is not null) desc, jsonb_array_length(coalesce(${table.payload}->'sources', '[]'::jsonb)) desc, ${table.id})->0), '{sources}', jsonb_agg(jsonb_build_object('id', ${table.id}, 'sourceUrl', ${table.payload}->>'sourceUrl', 'sourceName', coalesce(${table.payload}->>'sourceName', ${table.name}), 'leafletId', ${table.leafletId}, 'pageNumber', ${table.payload}->'pageNumber') order by ${table.id}))`.as(
          'payload',
        ),
      reportedPrice: sql<number>`min(${table.reportedPrice})`.as('reported_price'),
      validTo: sql<string>`min(${table.validTo})`.as('valid_to'),
      updatedAt: sql<Date>`max(${table.updatedAt})`.as('updated_at'),
      id: sql<string>`min(${table.id})`.as('id'),
    })
    .from(table)
    .where(where)
    .groupBy(groupKey)
    .as('grouped');
  return db.transaction(
    async (tx) => {
      const mapRowsWithImages = async (rows: Array<{ payload: SourceOffer }>) => {
        const sourceIds = [
          ...new Set(
            rows.flatMap(({ payload }) => payload.sources?.map((s) => s.id) ?? [payload.id]),
          ),
        ];
        const matches = sourceIds.length
          ? await tx
              .select({
                offerId: oim.offerId,
                status: oim.status,
                method: oim.matchMethod,
                score: oim.matchScore,
                imageUrl: oim.imageUrl,
                source: pi.source,
              })
              .from(oim)
              .leftJoin(pi, eq(oim.imageUrl, pi.url))
              .where(inArray(oim.offerId, sourceIds))
          : [];
        const matchesById = new Map<string, typeof matches>();
        for (const match of matches) {
          const current = matchesById.get(match.offerId) ?? [];
          current.push(match);
          matchesById.set(match.offerId, current);
        }

        return rows.map(({ payload }) => {
          const sourceIdsForOffer = payload.sources?.map((source) => source.id) ?? [payload.id];
          const bestMatch = sourceIdsForOffer
            .flatMap((id) => matchesById.get(id) ?? [])
            .sort(
              (a, b) =>
                Number(b.status === 'matched') - Number(a.status === 'matched') ||
                b.score - a.score,
            )[0];
          const imageMatch = bestMatch
            ? (OfferImageMatchSchema.parse({
                status: bestMatch.status,
                method: bestMatch.method,
                score: bestMatch.score,
                imageUrl: bestMatch.imageUrl,
                source: bestMatch.source,
              }) as OfferImageMatch)
            : null;
          return mapOfferRow({ payload, imageMatch }, bestMatch?.offerId ?? payload.id);
        });
      };

      if (filters.q || filters.quickCategory) {
        const groupedRows = await tx
          .select({
            payload: grouped.payload,
            reportedPrice: grouped.reportedPrice,
            validTo: grouped.validTo,
            updatedAt: grouped.updatedAt,
            id: grouped.id,
          })
          .from(grouped);

        const searchableRows = groupedRows.map((row) => ({
          id: row.id,
          name: row.payload.name,
          category: row.payload.category,
          sourceName: row.payload.sourceName,
          sources: row.payload.sources,
          brand: row.payload.brand,
          conditions: row.payload.conditions,
          assortment: row.payload.assortment,
          productDetails: row.payload.productDetails,
          row,
        }));
        const queryRanked = filters.q
          ? filterAndRankOffers(searchableRows, filters.q, {
              allowNonFood: Boolean(filters.category?.length),
            })
          : rankOffersForQuickCategory(searchableRows, filters.quickCategory!);
        const categoryMatches = filters.quickCategory
          ? new Set(
              rankOffersForQuickCategory(searchableRows, filters.quickCategory).map(
                (entry) => entry.offer.id,
              ),
            )
          : null;
        const ranked = categoryMatches
          ? queryRanked.filter((entry) => categoryMatches.has(entry.offer.id))
          : queryRanked;

        const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
        const updatedAtMs = (entry: (typeof ranked)[number]) =>
          new Date(entry.offer.row.updatedAt).getTime();

        ranked.sort((a, b) => {
          if (filters.sort === 'price') {
            return (
              a.offer.row.reportedPrice - b.offer.row.reportedPrice ||
              b.score - a.score ||
              compareText(a.offer.row.id, b.offer.row.id)
            );
          }
          if (filters.sort === 'validTo') {
            return (
              compareText(a.offer.row.validTo, b.offer.row.validTo) ||
              b.score - a.score ||
              compareText(a.offer.row.id, b.offer.row.id)
            );
          }
          return (
            b.score - a.score ||
            updatedAtMs(b) - updatedAtMs(a) ||
            compareText(a.offer.row.id, b.offer.row.id)
          );
        });

        const total = ranked.length;
        const offset = (filters.page - 1) * filters.pageSize;
        const slice = ranked.slice(offset, offset + filters.pageSize);
        return {
          items: await mapRowsWithImages(slice.map((entry) => entry.offer.row)),
          total,
          filters,
        };
      }

      const rankedRows = db
        .select({
          id: table.id,
          groupKey: sql<string>`${groupKey}`.as('group_key'),
          payload: table.payload,
          reportedPrice: table.reportedPrice,
          validTo: table.validTo,
          updatedAt: table.updatedAt,
          groupRank:
            sql<number>`row_number() over (partition by ${groupKey} order by (nullif(${table.payload}->>'conditions', '') is not null or ${table.payload}->>'offerKind' = 'price-reduction') desc, (coalesce(nullif(${table.payload}->>'priceRegular', '')::numeric, nullif(${table.payload}->>'pricePrevious', '')::numeric) is not null) desc, (nullif(${table.payload}->>'unitQuantity', '') is not null) desc, jsonb_array_length(coalesce(${table.payload}->'sources', '[]'::jsonb)) desc, ${table.id})`.as(
              'group_rank',
            ),
        })
        .from(table)
        .where(where)
        .as('ranked_offer_candidates');
      const fastGrouped = db
        .select({
          id: rankedRows.id,
          groupKey: rankedRows.groupKey,
          payload: rankedRows.payload,
          reportedPrice: rankedRows.reportedPrice,
          validTo: rankedRows.validTo,
          updatedAt: rankedRows.updatedAt,
          total: sql<number>`(count(*) over())::int`.as('total'),
        })
        .from(rankedRows)
        .where(sql`${rankedRows.groupRank} = 1`)
        .as('deduplicated_offers');
      const fastOrder =
        filters.sort === 'price'
          ? asc(fastGrouped.reportedPrice)
          : filters.sort === 'validTo'
            ? asc(fastGrouped.validTo)
            : desc(fastGrouped.updatedAt);
      const rows = await tx
        .select({
          payload: fastGrouped.payload,
          groupKey: fastGrouped.groupKey,
          total: fastGrouped.total,
        })
        .from(fastGrouped)
        .orderBy(fastOrder, asc(fastGrouped.id))
        .limit(filters.pageSize)
        .offset((filters.page - 1) * filters.pageSize);
      let total = rows[0]?.total;
      if (total === undefined) {
        const [count] = await tx
          .select({ value: sql<number>`count(distinct ${groupKey})::int` })
          .from(table)
          .where(where);
        total = count.value;
      }
      const pageKeys = [...new Set(rows.map((row) => row.groupKey))];
      const sourceRows = pageKeys.length
        ? await tx
            .select({
              groupKey,
              id: table.id,
              sourceUrl: sql<string>`${table.payload}->>'sourceUrl'`,
              sourceName: sql<string>`coalesce(${table.payload}->>'sourceName', ${table.name})`,
              leafletId: table.leafletId,
              pageNumber: sql<number>`${table.payload}->'pageNumber'`,
            })
            .from(table)
            .where(and(where, inArray(groupKey, pageKeys)))
            .orderBy(asc(groupKey), asc(table.id))
        : [];
      const sourcesByGroup = new Map<unknown, NonNullable<SourceOffer['sources']>>();
      for (const row of sourceRows) {
        const sources = sourcesByGroup.get(row.groupKey) ?? [];
        if (!sources.some((source) => source.sourceUrl === row.sourceUrl)) {
          sources.push({
            id: row.id,
            sourceUrl: row.sourceUrl,
            sourceName: row.sourceName,
            leafletId: row.leafletId,
            pageNumber: row.pageNumber,
          });
          sourcesByGroup.set(row.groupKey, sources);
        }
      }
      return {
        items: await mapRowsWithImages(
          rows.map(({ payload, groupKey }) => {
            const sources = sourcesByGroup.get(groupKey) ?? [];
            const primarySource = sources.find((source) => source.sourceUrl === payload.sourceUrl);
            const otherSources = sources
              .filter((source) => source.sourceUrl !== payload.sourceUrl)
              .sort((left, right) =>
                left.sourceUrl < right.sourceUrl
                  ? -1
                  : left.sourceUrl > right.sourceUrl
                    ? 1
                    : left.id < right.id
                      ? -1
                      : left.id > right.id
                        ? 1
                        : 0,
              );
            return {
              payload: {
                ...payload,
                sources: [
                  primarySource ?? {
                    id: payload.id,
                    sourceUrl: payload.sourceUrl,
                    sourceName: payload.sourceName,
                    leafletId: payload.leafletId,
                    pageNumber: payload.pageNumber,
                  },
                  ...otherSources,
                ],
              },
            };
          }),
        ),
        total,
        filters,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

export interface ProductImage {
  url: string;
  contentType: string;
  data: Buffer;
  source?: string;
  ean?: string | null;
  productName?: string | null;
  brand?: string | null;
}

export interface ImageMatchSummary {
  total: number;
  matched: number;
  placeholder: number;
  coverageRatio: number;
  byMethod: Record<ImageMatchMethod, number>;
}

export async function listPendingImageUrls(db: Database) {
  const imageUrl = sql<string>`
    ${schema.offerCandidates.payload}->>'imageUrl'
  `;

  const rows = await db
    .selectDistinct({ url: imageUrl })
    .from(schema.offerCandidates)
    .where(
      sql`${imageUrl} is not null
        and ${imageUrl} <> ''
        and not exists (
          select 1
          from ${schema.productImages}
          where ${schema.productImages.url} = ${imageUrl}
        )`,
    )
    .orderBy(imageUrl);

  return rows.map((row) => row.url);
}

export async function saveProductImage(db: Database, image: ProductImage): Promise<boolean> {
  const inserted = await db
    .insert(schema.productImages)
    .values({
      url: image.url,
      contentType: image.contentType,
      data: image.data,
      sizeBytes: image.data.length,
      source: image.source ?? 'blix',
      ean: normalizeEan(image.ean) ?? null,
      productName: image.productName ?? null,
      brand: image.brand ?? null,
    })
    .onConflictDoNothing({
      target: schema.productImages.url,
    })
    .returning({
      url: schema.productImages.url,
    });

  return inserted.length > 0;
}

export async function getOfferImage(db: Database, offerId: string): Promise<ProductImage | null> {
  const rows = await db
    .select({
      url: schema.productImages.url,
      contentType: schema.productImages.contentType,
      data: schema.productImages.data,
      source: schema.productImages.source,
      ean: schema.productImages.ean,
      productName: schema.productImages.productName,
      brand: schema.productImages.brand,
    })
    .from(schema.offerImageMatches)
    .innerJoin(
      schema.productImages,
      eq(schema.offerImageMatches.imageUrl, schema.productImages.url),
    )
    .where(
      and(
        eq(schema.offerImageMatches.offerId, offerId),
        eq(schema.offerImageMatches.status, 'matched'),
      ),
    )
    .limit(1);

  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    url: row.url,
    contentType: row.contentType,
    data: Buffer.from(row.data),
    source: row.source,
    ean: row.ean,
    productName: row.productName,
    brand: row.brand,
  };
}

export async function matchAndSaveOfferImages(
  db: Database,
  options: { minSimilarity?: number; offerIds?: string[]; dryRun?: boolean } = {},
): Promise<ImageMatchSummary> {
  const minSimilarity = options.minSimilarity ?? DEFAULT_IMAGE_MATCH_THRESHOLD;
  if (!Number.isFinite(minSimilarity) || minSimilarity <= 0 || minSimilarity > 1) {
    throw new Error('minSimilarity must be in (0, 1]');
  }

  const byMethod: Record<ImageMatchMethod, number> = {
    ean: 0,
    direct: 0,
    name_brand: 0,
    none: 0,
  };

  if (options.offerIds && options.offerIds.length === 0) {
    return { total: 0, matched: 0, placeholder: 0, coverageRatio: 0, byMethod };
  }

  const imageRows = await db
    .select({
      url: schema.productImages.url,
      source: schema.productImages.source,
      ean: schema.productImages.ean,
      productName: schema.productImages.productName,
      brand: schema.productImages.brand,
    })
    .from(schema.productImages);

  const linkedOffers = await db
    .select({
      url: schema.productImages.url,
      name: schema.offerCandidates.name,
      payload: schema.offerCandidates.payload,
    })
    .from(schema.productImages)
    .innerJoin(
      schema.offerCandidates,
      sql`${schema.offerCandidates.payload}->>'imageUrl' = ${schema.productImages.url}`,
    )
    .orderBy(schema.offerCandidates.id);

  const fallbackMeta = new Map<
    string,
    { name: string; ean: string | null; brand: string | null }
  >();
  for (const row of linkedOffers) {
    if (!fallbackMeta.has(row.url)) {
      fallbackMeta.set(row.url, {
        name: row.payload.sourceName?.trim() || row.name,
        ean: extractOfferEan(row.payload),
        brand: extractOfferBrand(row.payload),
      });
    }
  }

  const catalog: ImageCandidateRecord[] = imageRows.map((img) => {
    const meta = fallbackMeta.get(img.url);
    return {
      url: img.url,
      source: img.source,
      ean: img.ean ?? meta?.ean ?? null,
      name: img.productName ?? meta?.name ?? null,
      brand: img.brand ?? meta?.brand ?? null,
    };
  });

  const index = createImageCatalogIndex(catalog);

  const offerQuery = db
    .select({
      id: schema.offerCandidates.id,
      name: schema.offerCandidates.name,
      payload: schema.offerCandidates.payload,
    })
    .from(schema.offerCandidates);

  const targets = options.offerIds
    ? await offerQuery.where(inArray(schema.offerCandidates.id, options.offerIds))
    : await offerQuery;

  const matches = targets.map((row) => {
    const result = matchOfferImage(
      {
        id: row.id,
        name: row.name,
        sourceName: row.payload.sourceName ?? null,
        brand: row.payload.brand ?? null,
        ean: row.payload.ean ?? null,
        imageUrl: row.payload.imageUrl ?? null,
        productDetails: row.payload.productDetails,
      },
      index,
      { minSimilarity },
    );
    byMethod[result.method]++;
    return { offerId: row.id, result };
  });

  if (!options.dryRun && matches.length > 0) {
    const matchedAt = new Date();
    await db.transaction(async (tx) => {
      for (let i = 0; i < matches.length; i += 100) {
        await tx
          .insert(schema.offerImageMatches)
          .values(
            matches.slice(i, i + 100).map(({ offerId, result }) => ({
              offerId,
              imageUrl: result.imageUrl,
              status: result.status,
              matchMethod: result.method,
              matchScore: result.score,
              matchedAt,
            })),
          )
          .onConflictDoUpdate({
            target: schema.offerImageMatches.offerId,
            set: {
              imageUrl: sql`excluded.image_url`,
              status: sql`excluded.status`,
              matchMethod: sql`excluded.match_method`,
              matchScore: sql`excluded.match_score`,
              matchedAt: sql`excluded.matched_at`,
            },
          });
      }
    });
  }

  const total = matches.length;
  const placeholder = byMethod.none;
  const matched = total - placeholder;
  return {
    total,
    matched,
    placeholder,
    coverageRatio: total === 0 ? 0 : Math.round((matched / total) * 10_000) / 10_000,
    byMethod,
  };
}
