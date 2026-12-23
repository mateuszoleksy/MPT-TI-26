import { expect, test } from '@playwright/test';

// The scraper runs daily, so the database should always hold offers that are valid today
// for both stores. Checked through the public API, nothing is written.

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());

type Offer = { store: string; name: string; validFrom: string; validTo: string; sourceUrl: string };

test('api and database are up', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok' });
});

for (const store of ['biedronka', 'lidl']) {
  test(`scraper imported offers valid today for ${store}`, async ({ request }) => {
    const res = await request.get('/api/offers', {
      params: { store, activeOn: today, pageSize: 50 },
    });
    expect(res.status()).toBe(200);
    const { items, total } = (await res.json()) as { items: Offer[]; total: number };

    expect(total).toBeGreaterThan(20);
    for (const offer of items) {
      expect(offer.store).toBe(store);
      expect(offer.name.trim()).not.toBe('');
      expect(offer.validFrom <= today && today <= offer.validTo).toBe(true);
      expect(offer.sourceUrl).toMatch(/^https:\/\/blix\.pl\//);
    }
  });
}
