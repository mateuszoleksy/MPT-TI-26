import { beforeAll, afterAll, beforeEach, expect, test } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { fileURLToPath } from 'node:url';
import { OfferFiltersSchema, SourceOfferSchema, detectedConditionLabels } from '../index.js';
import {
  getOfferImage,
  listSourceOffers,
  matchAndSaveOfferImages,
  saveProductImage,
  saveSourceOffers,
  type Database,
} from './index.js';
import * as schema from './schema.js';

const client = new PGlite();
const actual = drizzle(client, { schema });
const db = actual as unknown as Database;
const migrationsFolder = fileURLToPath(new URL('../../migrations', import.meta.url));
function row(id: string, store = 'lidl', price = 2.49, name = 'Masło') {
  return SourceOfferSchema.parse({
    id,
    store,
    name,
    category: null,
    priceRegular: null,
    reportedPrice: price,
    priceBasis: 'unknown',
    unit: null,
    unitQuantity: null,
    conditions: null,
    requiresApp: null,
    imageUrl: null,
    sourceUrl: 'https://blix.pl/sklep/lidl/gazetka/123/',
    validFrom: '2026-11-09',
    validTo: '2026-11-14',
    reviewRequired: true,
    leafletId: '123',
    pageNumber: 1,
  });
}
const filters = (input: Record<string, unknown> = {}) =>
  OfferFiltersSchema.parse({ activeOn: '2026-11-11', ...input });
beforeAll(async () => {
  await migrate(actual, { migrationsFolder });
  await migrate(actual, { migrationsFolder });
});
afterAll(() => client.close());
beforeEach(async () => {
  await actual.delete(schema.offerImageMatches);
  await actual.delete(schema.offerCandidates);
  await actual.delete(schema.productImages);
  await actual.delete(schema.scrapeRuns);
});

test('updates occurrences without creating duplicates', async () => {
  await saveSourceOffers(db, [row('a'), row('b', 'biedronka')], { failures: [], pending: 0 });
  await saveSourceOffers(db, [row('a', 'lidl', 3.99)], { failures: [], pending: 0 });
  const result = await listSourceOffers(db, filters({ sort: 'price' }));
  expect(result.total).toBe(2);
  expect(result.items.find((item) => item.id === 'a')?.reportedPrice).toBe(3.99);
  expect(result.items[0].requiresApp).toBeNull();
  expect(result.items[0].priceBasis).toBe('unknown');
  expect(await actual.select().from(schema.scrapeRuns)).toHaveLength(2);
});

test('keeps OCR details on a basic reimport and clears them when the source price changes', async () => {
  const basic = row('ocr');
  await saveSourceOffers(db, [
    { ...basic, unit: 'kg', unitQuantity: 0.4, productDetails: { quantity: { value: 0.4 } } },
  ]);
  await saveSourceOffers(db, [basic]);
  expect((await listSourceOffers(db, filters())).items[0].unitQuantity).toBe(0.4);

  await saveSourceOffers(db, [{ ...basic, reportedPrice: 3.49 }]);
  const [offer] = (await listSourceOffers(db, filters())).items;
  expect(offer.reportedPrice).toBe(3.49);
  expect(offer.unitQuantity).toBeNull();
  expect(offer.productDetails).toBeUndefined();
});

test('preserves quantities and separate reference prices in the API payload', async () => {
  const item = {
    ...row('size'),
    unit: 'kg',
    unitQuantity: 0.2,
    priceRegular: 4.99,
    productDetails: {
      quantity: { value: { unit: 'kg', amount: 0.2 }, status: 'detected', evidence: [] },
      lowest30DaysPrice: {
        value: { amount: 3.99, basis: 'item' },
        status: 'detected',
        evidence: [],
      },
    },
  };
  await saveSourceOffers(db, [item]);
  const result = await listSourceOffers(db, filters());
  expect(result.items[0].unit).toBe('kg');
  expect(result.items[0].unitQuantity).toBe(0.2);
  expect(result.items[0].priceRegular).toBe(4.99);
  expect(result.items[0].productDetails).toEqual(item.productDetails);
  expect(result.items[0].priceBasis).toBe('unknown');
});

test('retains package counts, unit-price readings and unresolved evidence in SQL', async () => {
  const details = {
    pieceQuantity: {
      value: { unit: 'szt', amount: 20, kind: 'torebka' },
      status: 'detected',
      evidence: [],
    },
    unitPrices: [
      {
        amount: 0.09,
        unit: 'szt',
        perQuantity: 1,
        priceRole: 'unassigned',
        evidence: {
          text: '0,09 zł/szt.',
          origin: 'ocr',
          confidence: 0.99,
          sourceUrl: 'https://blix.pl/',
        },
      },
    ],
    unassignedReadings: [
      { text: '2,79', origin: 'ocr', confidence: 0.8, sourceUrl: 'https://blix.pl/' },
    ],
  };
  await saveSourceOffers(db, [
    { ...row('tea'), unit: 'szt', unitQuantity: 20, priceRegular: 2.79, productDetails: details },
  ]);
  const result = await listSourceOffers(db, filters());
  expect(result.items[0].unitQuantity).toBe(20);
  expect(result.items[0].unit).toBe('szt');
  expect(result.items[0].productDetails).toEqual(details);
});

test('keeps a previous price distinct from the current regular price', async () => {
  await saveSourceOffers(db, [
    { ...row('bread', 'lidl', 0.59), priceRegular: 0.59, pricePrevious: 0.7 },
  ]);
  const result = await listSourceOffers(db, filters());
  expect(result.items[0].reportedPrice).toBe(0.59);
  expect(result.items[0].priceRegular).toBe(0.59);
  expect(result.items[0].pricePrevious).toBe(0.7);
});

test('filters and paginates source records in SQL', async () => {
  await saveSourceOffers(
    db,
    [
      row('a', 'lidl', 10, 'Coffee'),
      row('b', 'biedronka', 5, 'Coffee'),
      row('c', 'lidl', 2, 'Milk'),
    ],
    { failures: [], pending: 0 },
  );
  const result = await listSourceOffers(
    db,
    filters({ q: 'coffee', maxPrice: 6, store: 'biedronka', activeOn: '2026-11-11' }),
  );
  expect(result.items.map((item) => item.id)).toEqual(['b']);
  const page = await listSourceOffers(db, filters({ sort: 'price', page: 2, pageSize: 1 }));
  expect(page.total).toBe(3);
  expect(page.items[0].id).toBe('b');
  expect((await listSourceOffers(db, filters({ activeOn: '2026-11-15' }))).total).toBe(0);
});

test('does not treat unknown or stale requirements as app-free', async () => {
  await saveSourceOffers(
    db,
    [
      { ...row('unknown'), name: 'Produkt nieznany' },
      { ...row('known'), name: 'Produkt bez aplikacji', requiresApp: false },
      { ...row('stale'), name: 'Produkt nieaktualny', requiresApp: false, stale: true },
    ],
    { failures: [], pending: 0 },
  );
  expect(
    (await listSourceOffers(db, filters({ excludeAppOnly: 'true' }))).items.map((item) => item.id),
  ).toEqual(['known']);
  expect((await listSourceOffers(db, filters({ excludeAppOnly: 'false' }))).total).toBe(3);
});

test('treats OCR-checked offers without app or loyalty requirement as app-free', async () => {
  await saveSourceOffers(
    db,
    [
      {
        ...row('checked-free'),
        checkedAt: 1_700_000_000_000,
        promotion: {
          requiresApp: { value: null },
          loyalty: { value: null },
        },
      },
      {
        ...row('checked-loyalty'),
        checkedAt: 1_700_000_000_000,
        promotion: {
          requiresApp: { value: null },
          loyalty: { value: 'card-or-app' },
        },
      },
      {
        ...row('checked-app'),
        checkedAt: 1_700_000_000_000,
        promotion: {
          requiresApp: { value: true },
          loyalty: { value: null },
        },
      },
      {
        ...row('checked-stale'),
        checkedAt: 1_700_000_000_000,
        stale: true,
        promotion: {
          requiresApp: { value: false },
          loyalty: { value: null },
        },
      },
    ],
    { failures: [], pending: 0 },
  );
  expect(
    (await listSourceOffers(db, filters({ excludeAppOnly: 'true' }))).items.map((item) => item.id),
  ).toEqual(['checked-free']);
});

test('preserves existing data when validation fails', async () => {
  await saveSourceOffers(db, [row('a')], { failures: [], pending: 0 });
  await expect(
    saveSourceOffers(db, [{ ...row('a'), reportedPrice: -1 }], { failures: [], pending: 0 }),
  ).rejects.toThrow();
  expect((await listSourceOffers(db, filters())).items[0].reportedPrice).toBe(2.49);
});

test('does not rank unverified prices as confirmed discounts', async () => {
  await saveSourceOffers(db, [row('a')], { failures: [], pending: 0 });
  expect((await listSourceOffers(db, filters({ minDiscount: 1 }))).total).toBe(0);
});

test('treats wildcard characters in search literally', async () => {
  await saveSourceOffers(
    db,
    [row('a', 'lidl', 5, '100% Arabica'), row('b', 'lidl', 6, '1000 Arabica')],
    { failures: [], pending: 0 },
  );
  expect((await listSourceOffers(db, filters({ q: '100%' }))).items.map((item) => item.id)).toEqual(
    ['a'],
  );
});

test('trims search phrases and matches product names without case sensitivity', async () => {
  await saveSourceOffers(db, [row('a', 'lidl', 5, 'Kawa Arabica')], {
    failures: [],
    pending: 0,
  });
  expect(
    (await listSourceOffers(db, filters({ q: '  arabica  ' }))).items.map((item) => item.id),
  ).toEqual(['a']);
  expect((await listSourceOffers(db, filters({ q: '   ' }))).total).toBe(1);
});

test('formats detected conditions without marking them verified', () => {
  const value = {
    ...row('a'),
    promotion: {
      requiresApp: { value: null },
      loyalty: { value: 'card-or-app' },
      couponActivation: { value: null },
      multiBuy: { value: { kind: 'quantity-discount', quantity: 2, percent: 30 } },
    },
  };
  expect(detectedConditionLabels(value)).toEqual([
    'Z kartą lub aplikacją',
    '30% taniej przy zakupie 2 szt.',
  ]);
  expect(detectedConditionLabels({ ...value, ocrStale: true })).toEqual([]);
  expect(value.requiresApp).toBeNull();
});

test('rolls back the whole save on a database constraint failure', async () => {
  await saveSourceOffers(db, [row('existing')], { failures: [], pending: 0 });
  await expect(
    saveSourceOffers(db, [row('new'), { ...row('bad'), validTo: '2026-11-01' }], {
      failures: [],
      pending: 0,
    }),
  ).rejects.toThrow();
  expect((await listSourceOffers(db, filters())).items.map((item) => item.id)).toEqual([
    'existing',
  ]);
  expect(await actual.select().from(schema.scrapeRuns)).toHaveLength(1);
});

test('shows only offers active today by default using the Warsaw date', async () => {
  await saveSourceOffers(
    db,
    [
      { ...row('expired'), validTo: '2026-11-10' },
      row('active'),
      { ...row('future'), validFrom: '2026-11-12' },
    ],
    { failures: [], pending: 0 },
  );
  const result = await listSourceOffers(
    db,
    OfferFiltersSchema.parse({ sort: 'price' }),
    new Date('2026-11-10T23:30:00Z'),
  );
  expect(result.items.map((item) => item.id).sort()).toEqual(['active']);
  const historical = await listSourceOffers(db, filters({ activeOn: '2026-11-10' }));
  expect(historical.items.map((item) => item.id).sort()).toEqual(['active', 'expired']);
  const future = await listSourceOffers(db, filters({ activeOn: '2026-11-12' }));
  expect(future.items.map((item) => item.id).sort()).toEqual(['active', 'future']);
});

test('groups the same offer across leaflets before pagination and keeps all source occurrences', async () => {
  const a = { ...row('a'), unit: 'kg', unitQuantity: 0.2 };
  const b = {
    ...a,
    id: 'b',
    leafletId: '456',
    sourceUrl: 'https://blix.pl/sklep/lidl/gazetka/456/',
  };
  await saveSourceOffers(db, [a, b, row('c', 'lidl', 3.99)]);
  const first = await listSourceOffers(db, filters({ sort: 'price', pageSize: 1 }));
  expect(first.total).toBe(2);
  expect(first.items).toHaveLength(1);
  expect(first.items[0].sources?.map((item) => item.id)).toEqual(['a', 'b']);
  const second = await listSourceOffers(db, filters({ sort: 'price', pageSize: 1, page: 2 }));
  expect(second.items[0].id).toBe('c');
  expect(await actual.select().from(schema.offerCandidates)).toHaveLength(3);
  expect((await listSourceOffers(db, filters({ q: 'Masło', maxPrice: 3 }))).total).toBe(1);
});

test('deduplicates repeated offers even when package size is unknown', async () => {
  await saveSourceOffers(db, [row('a'), { ...row('b'), pageNumber: 2 }]);
  expect((await listSourceOffers(db, filters())).total).toBe(1);
});

test('retains original assortment names and finds a named variant', async () => {
  const assortment = { name: 'Cukierki Tic Tac', unit: 'kg', amount: 0.018 };
  await saveSourceOffers(db, [
    {
      ...row('a'),
      name: 'Cukierki Tic Tac - różne rodzaje',
      sourceName: 'Cukierki Tic Tac Orange',
      assortment,
    },
    {
      ...row('b'),
      name: 'Cukierki Tic Tac - różne rodzaje',
      sourceName: 'Cukierki Tic Tac',
      unit: 'kg',
      unitQuantity: 0.018,
      leafletId: '456',
      assortment,
    },
  ]);
  const grouped = await listSourceOffers(db, filters({ q: 'Tic Tac' }));
  expect(grouped.total).toBe(1);
  expect(grouped.items[0].unitQuantity).toBe(0.018);
  expect(grouped.items[0].sources?.map((s) => s.sourceName)).toEqual([
    'Cukierki Tic Tac Orange',
    'Cukierki Tic Tac',
  ]);
  expect((await listSourceOffers(db, filters({ q: 'Orange' }))).total).toBe(1);
});

test('hides explicit regular prices before counting and pagination without deleting rows', async () => {
  await saveSourceOffers(db, [
    { ...row('regular', 'lidl', 1), offerKind: 'regular' },
    { ...row('reduction', 'lidl', 2), offerKind: 'price-reduction' },
    row('unknown', 'lidl', 3),
  ]);
  const first = await listSourceOffers(db, filters({ sort: 'price', pageSize: 1 }));
  expect(first.total).toBe(2);
  expect(first.items[0].id).toBe('reduction');
  const second = await listSourceOffers(db, filters({ sort: 'price', pageSize: 1, page: 2 }));
  expect(second.items[0].id).toBe('unknown');
  expect(await actual.select().from(schema.offerCandidates)).toHaveLength(3);
});

test('groups repeated offers across pages before counting and pagination', async () => {
  const a = {
    ...row('a'),
    name: 'Pierogi ruskie',
    unit: 'kg',
    unitQuantity: 0.4,
    offerKind: 'price-reduction',
    pricePrevious: 3.49,
    pageNumber: 10,
    sourceUrl: 'https://blix.pl/sklep/lidl/gazetka/123/?page=10',
  };
  await saveSourceOffers(db, [
    a,
    {
      ...a,
      id: 'b',
      pageNumber: 11,
      sourceUrl: 'https://blix.pl/sklep/lidl/gazetka/123/#page=11',
    },
    {
      ...a,
      id: 'c',
      pageNumber: 12,
      sourceUrl: 'https://blix.pl/sklep/lidl/gazetka/123/page/12',
    },
    {
      ...a,
      id: 'duplicate-page',
      sourceUrl: 'https://blix.pl/sklep/lidl/gazetka/123/?page=10',
    },
    row('other', 'lidl', 3.99),
  ]);
  const result = await listSourceOffers(db, filters({ pageSize: 1 }));
  expect(result.total).toBe(2);
  expect(result.items[0].sources?.map((s) => s.sourceUrl)).toEqual([
    'https://blix.pl/sklep/lidl/gazetka/123/?page=10',
    'https://blix.pl/sklep/lidl/gazetka/123/#page=11',
    'https://blix.pl/sklep/lidl/gazetka/123/page/12',
  ]);
  expect(result.items[0].sources?.map((s) => s.pageNumber)).toEqual([10, 11, 12]);
  expect(await actual.select().from(schema.offerCandidates)).toHaveLength(5);
});

test('keeps different variants, quantities, terms, dates and incomplete offers separate', async () => {
  const a = {
    ...row('a'),
    name: 'Pierogi ruskie',
    unit: 'kg',
    unitQuantity: 0.4,
    offerKind: 'price-reduction',
    pricePrevious: 3.49,
  };
  const variants = [
    { name: 'Pierogi z serem' },
    { unitQuantity: 0.5 },
    { requiresApp: true },
    { conditions: 'Przy zakupie 2 sztuk' },
    { pricePrevious: 4.49 },
    { validTo: '2026-11-15' },
    { unitQuantity: null },
    { stale: true },
    { offerKind: 'unknown' },
    { promotion: { conflicts: ['multiBuy'] } },
  ];
  await saveSourceOffers(db, [a, ...variants.map((v, i) => ({ ...a, ...v, id: `b${i}` }))]);
  expect((await listSourceOffers(db, filters())).total).toBe(9);
});

test('groups matching offers across leaflets while retaining every occurrence', async () => {
  const offer = {
    ...row('a'),
    name: 'Pierogi ruskie',
    unit: 'kg',
    unitQuantity: 0.4,
    offerKind: 'price-reduction',
    pricePrevious: 3.49,
  };
  await saveSourceOffers(
    db,
    ['123', '456'].flatMap((leafletId) =>
      [10, 11].map((pageNumber) => ({
        ...offer,
        id: `${leafletId}-${pageNumber}`,
        leafletId,
        pageNumber,
        sourceUrl: `https://blix.pl/sklep/lidl/gazetka/${leafletId}/?pageNumber=${pageNumber}`,
      })),
    ),
  );
  const result = await listSourceOffers(db, filters({ pageSize: 1 }));
  expect(result.total).toBe(1);
  expect(result.items[0].sources).toHaveLength(4);
  expect(new Set(result.items[0].sources?.map((s) => s.leafletId)).size).toBe(2);
  expect(await actual.select().from(schema.offerCandidates)).toHaveLength(4);
});

test('stores product images without duplicates and skips downloaded URLs', async () => {
  const { listPendingImageUrls, saveProductImage } = await import('./index.js');

  await actual.delete(schema.productImages);

  const firstUrl = 'https://imgproxy.blix.pl/first.jpg';
  const secondUrl = 'https://imgproxy.blix.pl/second.jpg';

  await saveSourceOffers(db, [
    { ...row('image-a'), imageUrl: firstUrl },
    { ...row('image-b'), imageUrl: firstUrl },
    { ...row('image-c'), imageUrl: secondUrl },
    { ...row('image-d'), imageUrl: null },
  ]);

  expect(await listPendingImageUrls(db)).toEqual([firstUrl, secondUrl]);

  const image = {
    url: firstUrl,
    contentType: 'image/jpeg',
    data: Buffer.from([255, 216, 255, 217]),
  };

  expect(await saveProductImage(db, image)).toBe(true);
  expect(await saveProductImage(db, image)).toBe(false);

  const stored = await actual.select().from(schema.productImages);

  expect(stored).toHaveLength(1);
  expect(stored[0].url).toBe(firstUrl);
  expect(stored[0].contentType).toBe('image/jpeg');
  expect(stored[0].sizeBytes).toBe(4);
  expect(Buffer.from(stored[0].data)).toEqual(image.data);

  expect(await listPendingImageUrls(db)).toEqual([secondUrl]);
});

test('matches product images by EAN, direct URL, and name+brand with placeholder fallback', async () => {
  const eanUrl = 'https://imgproxy.blix.pl/maslo-ean.jpg';
  const kawaUrl = 'https://imgproxy.blix.pl/kawa-lavazza.jpg';
  const eanBytes = Buffer.from([1, 2, 3, 4]);
  const kawaBytes = Buffer.from([5, 6, 7, 8]);

  await saveProductImage(db, {
    url: eanUrl,
    contentType: 'image/jpeg',
    data: eanBytes,
    source: 'blix',
    ean: '5900123456789',
    productName: 'Masło ekstra Mlekovita 200 g',
    brand: 'Mlekovita',
  });
  await saveProductImage(db, {
    url: kawaUrl,
    contentType: 'image/webp',
    data: kawaBytes,
  });

  await saveSourceOffers(db, [
    {
      ...row('offer-direct', 'biedronka', 24.99, 'Kawa ziarnista Lavazza Qualita Oro 1 kg'),
      brand: 'Lavazza',
      imageUrl: kawaUrl,
    },
    {
      ...row('offer-ean', 'lidl', 5.99, 'Masło stołowe'),
      ean: '5900123456789',
      imageUrl: null,
    },
    {
      ...row('offer-name', 'lidl', 22.99, 'Kawy ziarniste Lavazza Qualita Oro 500 g'),
      brand: 'Lavazza',
      imageUrl: null,
    },
    {
      ...row('offer-placeholder', 'lidl', 4.49, 'Ryż biały 1 kg'),
      imageUrl: 'https://imgproxy.blix.pl/not-downloaded.jpg',
    },
  ]);

  const dryRunSummary = await matchAndSaveOfferImages(db, { dryRun: true });
  expect(dryRunSummary).toEqual({
    total: 4,
    matched: 3,
    placeholder: 1,
    coverageRatio: 0.75,
    byMethod: { ean: 1, direct: 1, name_brand: 1, none: 1 },
  });
  expect(await actual.select().from(schema.offerImageMatches)).toHaveLength(0);

  const summary = await matchAndSaveOfferImages(db);
  expect(summary).toEqual(dryRunSummary);

  const offers = await listSourceOffers(db, filters({ sort: 'price' }));
  const byId = new Map(offers.items.map((item) => [item.id, item]));

  expect(byId.get('offer-ean')?.imageMatch).toEqual({
    status: 'matched',
    method: 'ean',
    score: 1,
    imageUrl: eanUrl,
    imagePath: '/api/offers/offer-ean/image',
    source: 'blix',
  });
  expect(byId.get('offer-direct')?.imageMatch).toEqual({
    status: 'matched',
    method: 'direct',
    score: 1,
    imageUrl: kawaUrl,
    imagePath: '/api/offers/offer-direct/image',
    source: 'blix',
  });
  expect(byId.get('offer-name')?.imageMatch?.status).toBe('matched');
  expect(byId.get('offer-name')?.imageMatch?.method).toBe('name_brand');
  expect(byId.get('offer-name')?.imageMatch?.imageUrl).toBe(kawaUrl);
  expect(byId.get('offer-placeholder')?.imageMatch).toEqual({
    status: 'placeholder',
    method: 'none',
    score: 0,
    imageUrl: null,
    imagePath: null,
    source: null,
  });

  const storedEanImage = await getOfferImage(db, 'offer-ean');
  expect(storedEanImage?.contentType).toBe('image/jpeg');
  expect(storedEanImage?.data).toEqual(eanBytes);
  expect(await getOfferImage(db, 'offer-placeholder')).toBeNull();

  // Re-matching after downloading the missing image upgrades placeholder -> direct without duplicates.
  const riceUrl = 'https://imgproxy.blix.pl/not-downloaded.jpg';
  await saveProductImage(db, {
    url: riceUrl,
    contentType: 'image/png',
    data: Buffer.from([9, 10]),
  });
  const secondRun = await matchAndSaveOfferImages(db);
  expect(secondRun.matched).toBe(4);
  expect(secondRun.placeholder).toBe(0);
  expect(await actual.select().from(schema.offerImageMatches)).toHaveLength(4);
});

test('ranks product name matches ahead of modifier names and description matches in SQL search', async () => {
  await saveSourceOffers(db, [
    { ...row('desc', 'lidl', 3.49, 'Sos słodko-kwaśny'), conditions: 'Idealny do ryżu' },
    row('modifier', 'lidl', 4.99, 'Wafle z ryżem'),
    row('exact', 'lidl', 5.49, 'Ryż biały 1kg'),
  ]);

  const defaultResult = await listSourceOffers(db, filters({ q: 'ryz' }));
  expect(defaultResult.items.map((item) => item.id)).toEqual(['exact', 'modifier', 'desc']);

  const relevanceResult = await listSourceOffers(db, filters({ q: 'ryż', sort: 'relevance' }));
  expect(relevanceResult.items.map((item) => item.id)).toEqual(['exact', 'modifier', 'desc']);
});

test('excludes non-food categories for food queries unless category or non-food query specifies them', async () => {
  await saveSourceOffers(db, [
    row('coffee', 'lidl', 19.99, 'Kawa 100% Arabica'),
    row('gel', 'lidl', 8.99, 'Żel pod prysznic z kawą'),
    { ...row('candle', 'lidl', 14.99, 'Świeca zapachowa kawa'), category: 'Dom i ogród' },
  ]);

  expect((await listSourceOffers(db, filters({ q: 'kawa' }))).items.map((item) => item.id)).toEqual(
    ['coffee'],
  );
  expect(
    (await listSourceOffers(db, filters({ q: 'kawa', category: ['Dom i ogród'] }))).items.map(
      (item) => item.id,
    ),
  ).toEqual(['candle']);
  expect(
    (await listSourceOffers(db, filters({ q: 'żel pod prysznic kawa' }))).items.map(
      (item) => item.id,
    ),
  ).toEqual(['gel']);
});

test('paginates search results after relevance ranking and respects price/validTo sorting', async () => {
  await saveSourceOffers(db, [
    { ...row('exact-dear', 'lidl', 9.99, 'Ryż biały 1kg'), validTo: '2026-11-16' },
    { ...row('modifier-cheap', 'lidl', 2.49, 'Wafle z ryżem'), validTo: '2026-11-12' },
    { ...row('dog-food', 'lidl', 1.99, 'Karma dla psa z ryżem'), validTo: '2026-11-11' },
    {
      ...row('desc-mid', 'lidl', 5.0, 'Przyprawa curry'),
      conditions: 'Dodatek do ryżu i kurczaka',
      validTo: '2026-11-14',
    },
  ]);

  const page1 = await listSourceOffers(
    db,
    filters({ q: 'ryz', sort: 'relevance', page: 1, pageSize: 2 }),
  );
  expect(page1.total).toBe(3);
  expect(page1.items.map((item) => item.id)).toEqual(['exact-dear', 'modifier-cheap']);

  const page2 = await listSourceOffers(
    db,
    filters({ q: 'ryz', sort: 'relevance', page: 2, pageSize: 2 }),
  );
  expect(page2.total).toBe(3);
  expect(page2.items.map((item) => item.id)).toEqual(['desc-mid']);

  const byPrice = await listSourceOffers(db, filters({ q: 'ryz', sort: 'price' }));
  expect(byPrice.items.map((item) => item.id)).toEqual([
    'modifier-cheap',
    'desc-mid',
    'exact-dear',
  ]);

  const byValidTo = await listSourceOffers(db, filters({ q: 'ryz', sort: 'validTo' }));
  expect(byValidTo.items.map((item) => item.id)).toEqual([
    'modifier-cheap',
    'desc-mid',
    'exact-dear',
  ]);
});

test('ranks ser as the main product ahead of products with cheese as an ingredient', async () => {
  await saveSourceOffers(db, [
    row('cheese-main', 'lidl', 8.99, 'Ser żółty Gouda'),
    row('cheese-white', 'lidl', 4.99, 'Sery białe twarogowe'),
    row('cheese-ingredient', 'lidl', 2.49, 'Bułka z serem'),
    row('curd', 'lidl', 3.99, 'Twaróg półtłusty'),
  ]);
  const expected = ['cheese-main', 'cheese-white', 'cheese-ingredient'];
  const result = await listSourceOffers(db, filters({ q: 'ser', sort: 'relevance' }));
  expect(result.items.map((item) => item.id)).toEqual(expected);

  const dairy = await listSourceOffers(
    db,
    filters({ q: 'ser', quickCategory: 'dairy', sort: 'relevance' }),
  );
  expect(dairy.items.map((item) => item.id)).toEqual(expected);

  const emptyCategory = await listSourceOffers(
    db,
    filters({ q: 'ser', quickCategory: '', sort: 'relevance' }),
  );
  expect(emptyCategory.items.map((item) => item.id)).toEqual(expected);
});

test('deduplicates offers by product, store, price, and validity while preserving the best OCR data', async () => {
  const basic = {
    ...row('croissant-basic', 'biedronka', 1.49, 'Rogalik croissant'),
    conditions: 'Z aplikacją Moja Biedronka',
    unit: 'g',
    unitQuantity: 60,
  };
  const detailed = {
    ...basic,
    id: 'croissant-detailed',
    priceRegular: 1.79,
  };
  await saveSourceOffers(db, [basic, detailed]);
  const result = await listSourceOffers(db, filters());
  expect(result.total).toBe(1);
  expect(result.items[0]).toMatchObject({
    conditions: 'Z aplikacją Moja Biedronka',
    priceRegular: 1.79,
    unitQuantity: 60,
  });
});

test('filters offers by a quick shopping category', async () => {
  await saveSourceOffers(db, [
    row('pizza', 'lidl', 4.99, 'Pizza margherita'),
    row('soap', 'lidl', 3.99, 'Mydło w płynie'),
  ]);
  const result = await listSourceOffers(db, filters({ quickCategory: 'student' }));
  expect(result.items.map((item) => item.id)).toEqual(['pizza']);
});

test('combines text and quick-category filters and excludes non-food category matches', async () => {
  await saveSourceOffers(db, [
    row('yogurt', 'lidl', 2.99, 'Jogurt naturalny'),
    row('dog-yogurt', 'lidl', 5.99, 'Karma dla psa o smaku jogurtu naturalnego'),
    row('pizza', 'lidl', 4.99, 'Pizza margherita'),
  ]);

  const combined = await listSourceOffers(db, filters({ q: 'jogurt', quickCategory: 'healthy' }));
  expect(combined.items.map((item) => item.id)).toEqual(['yogurt']);

  const conflicting = await listSourceOffers(db, filters({ q: 'pizza', quickCategory: 'healthy' }));
  expect(conflicting.items).toEqual([]);
});

test('keeps offers with different package, promotion conditions, or app requirement separate', async () => {
  const base = {
    ...row('base', 'lidl', 2.99, 'Jogurt naturalny'),
    unit: 'g',
    unitQuantity: 400,
    conditions: 'Przy zakupie 1 sztuki',
    offerKind: 'price-reduction' as const,
    requiresApp: false,
    promotion: {
      multiBuy: { value: { kind: 'quantity-discount', quantity: 1, percent: 10 } },
    },
  };
  await saveSourceOffers(db, [
    base,
    { ...base, id: 'same-duplicate', pageNumber: 2 },
    { ...base, id: 'different-unit', unit: 'ml' },
    { ...base, id: 'different-package-size', productDetails: { packageSize: { value: '500 g' } } },
    { ...base, id: 'different-condition', conditions: 'Przy zakupie 2 sztuk' },
    {
      ...base,
      id: 'different-min-quantity',
      promotion: { multiBuy: { value: { kind: 'quantity-discount', quantity: 2, percent: 10 } } },
    },
    { ...base, id: 'different-offer-kind', offerKind: 'unknown' },
    { ...base, id: 'requires-app', requiresApp: true },
  ]);

  const result = await listSourceOffers(db, filters());
  expect(result.total).toBe(7);
  const groupedOffer = result.items.find((item) => item.id === 'base')!;
  expect(groupedOffer.sources).toHaveLength(1);
  expect(groupedOffer.sources?.[0].sourceUrl).toBe(groupedOffer.sourceUrl);
});

test('maps a deduplicated image using the offer ID that owns the image match', async () => {
  const shared = {
    ...row('image-basic', 'lidl', 2.99, 'Jogurt naturalny'),
    unit: 'g',
    unitQuantity: 400,
    conditions: 'Cena promocyjna',
  };
  await saveSourceOffers(db, [
    shared,
    { ...shared, id: 'image-detailed', priceRegular: 3.99, pageNumber: 2 },
  ]);
  const imageUrl = 'https://imgproxy.blix.pl/jogurt.jpg';
  await saveProductImage(db, {
    url: imageUrl,
    contentType: 'image/jpeg',
    data: Buffer.from('image'),
  });
  await actual.insert(schema.offerImageMatches).values({
    offerId: 'image-basic',
    imageUrl,
    status: 'matched',
    matchMethod: 'direct',
    matchScore: 1,
  });

  const [offer] = (await listSourceOffers(db, filters())).items;
  expect(offer.id).toBe('image-detailed');
  expect(offer.imageMatch?.imagePath).toBe('/api/offers/image-basic/image');
  expect(await getOfferImage(db, 'image-basic')).not.toBeNull();
});
