import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { SourceOffer } from '@promo/shared';
import { buildApp } from './app.js';

test('validates filters before reading the database', async () => {
  let calls = 0;
  const app = await buildApp(
    async (filters) => {
      calls++;
      return { items: [], total: 0, filters };
    },
    async () => {},
    false,
  );
  try {
    assert.equal((await app.inject('/api/offers?store=unknown')).statusCode, 400);
    assert.equal(calls, 0);
    const response = await app.inject('/api/offers?store=lidl&excludeAppOnly=false&page=2');
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().filters.excludeAppOnly, false);
    assert.equal(response.json().filters.page, 2);
    assert.equal(calls, 1);
    const search = await app.inject('/api/offers?q=%20%20kawa%20%20');
    assert.equal(search.statusCode, 200);
    assert.equal(search.json().filters.q, 'kawa');
    const blankSearch = await app.inject('/api/offers?q=%20%20%20');
    assert.equal(blankSearch.statusCode, 200);
    assert.equal(blankSearch.json().filters.q, undefined);
    assert.equal(calls, 3);
  } finally {
    await app.close();
  }
});

test('passes an HTTP search phrase to the offer reader and returns matching offers', async () => {
  const offers = [{ name: 'Mleko UHT 3,2%' }, { name: 'Masło ekstra 82%' }];
  const app = await buildApp(
    async (filters) => {
      const items = filters.q
        ? offers.filter((offer) => offer.name.toLowerCase().includes(filters.q!.toLowerCase()))
        : offers;
      return { items: items as unknown as SourceOffer[], total: items.length, filters };
    },
    async () => {},
    false,
  );
  try {
    const response = await app.inject('/api/offers?q=%20%20MLEKO%20%20');
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().items, [{ name: 'Mleko UHT 3,2%' }]);
    assert.equal(response.json().filters.q, 'MLEKO');
  } finally {
    await app.close();
  }
});

test('does not return demo data on database failure', async () => {
  const app = await buildApp(
    async () => {
      throw new Error('Database unavailable');
    },
    async () => {},
    false,
  );
  try {
    assert.equal((await app.inject('/api/offers')).statusCode, 500);
  } finally {
    await app.close();
  }
});

test('healthcheck checks the database and recovers after a failure', async () => {
  let unavailable = false;
  let checks = 0;
  const app = await buildApp(
    async (filters) => ({ items: [], total: 0, filters }),
    async () => {
      checks++;
      if (unavailable) throw new Error('secret connection details');
    },
    false,
  );
  try {
    const healthy = await app.inject('/api/health');
    assert.equal(healthy.statusCode, 200);
    assert.deepEqual(healthy.json(), { status: 'ok' });
    unavailable = true;
    const failed = await app.inject('/api/health');
    assert.equal(failed.statusCode, 503);
    assert.deepEqual(failed.json(), { status: 'error' });
    unavailable = false;
    assert.equal((await app.inject('/api/health')).statusCode, 200);
    assert.equal(checks, 3);
  } finally {
    await app.close();
  }
});

test('serves matched offer image bytes and returns 404 when missing', async () => {
  const imageBytes = Buffer.from([137, 80, 78, 71]);
  const app = await buildApp(
    async (filters) => ({ items: [], total: 0, filters }),
    async () => {},
    false,
    async (offerId) =>
      offerId === 'offer-1' ? { contentType: 'image/png', data: imageBytes } : null,
  );
  try {
    const hit = await app.inject('/api/offers/offer-1/image');
    assert.equal(hit.statusCode, 200);
    assert.equal(hit.headers['content-type'], 'image/png');
    assert.equal(hit.headers['cache-control'], 'public, max-age=86400');
    assert.deepEqual(hit.rawPayload, imageBytes);

    const miss = await app.inject('/api/offers/offer-missing/image');
    assert.equal(miss.statusCode, 404);
    assert.deepEqual(miss.json(), { error: 'Image not found' });
  } finally {
    await app.close();
  }
});
