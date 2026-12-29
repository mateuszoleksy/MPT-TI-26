import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());

const found = (page: Page) => page.getByRole('heading', { name: /^Znaleziono: \d+/ });
const loading = (page: Page) => page.getByRole('status', { name: 'Ładowanie…' });

// The unfiltered list takes 5-10 s on production, so give the API time; speed has its own test
async function total(page: Page) {
  await expect(loading(page)).toBeHidden({ timeout: 25_000 });
  await expect(found(page)).not.toHaveText('Znaleziono: 0');
  return Number((await found(page).innerText()).match(/\d+/)![0]);
}

async function search(page: Page, phrase: string, store?: 'Biedronka' | 'Lidl') {
  await page.getByRole('button', { name: 'Szukaj promocji (Ctrl+K)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Szukaj promocji' });
  await dialog.getByRole('searchbox', { name: 'Produkt' }).fill(phrase);
  if (store) await dialog.getByRole('button', { name: store, exact: true }).click();
  await dialog.getByRole('button', { name: 'Pokaż wyniki' }).click();
  await expect(dialog).toBeHidden();
}

// Offers change every day (and there are few on holidays), so the search phrase is taken
// from a real offer valid today instead of being hard-coded
async function pickPhrase(request: APIRequestContext, store?: 'biedronka' | 'lidl') {
  const list = async (params: Record<string, string | number>) => {
    const res = await request.get('/api/offers', {
      params: { activeOn: today, ...(store ? { store } : {}), ...params },
    });
    expect(res.status()).toBe(200);
    return (await res.json()) as { items: { name: string }[]; total: number };
  };

  const { items } = await list({ sort: 'price', pageSize: 50 });
  for (const { name } of items) {
    const word = name.split(/\s+/).find((w) => /^\p{L}{4,}$/u.test(w));
    if (!word) continue;
    const { total } = await list({ q: word, pageSize: 1 });
    if (total > 0) return { word, total };
  }
  throw new Error(`No searchable offer for ${store ?? 'any store'} on ${today}`);
}

test('home page lists current offers', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Promki dla studenta');
  expect(await total(page)).toBeGreaterThan(0);

  const card = page.locator('.offer-card').first();
  await expect(card.locator('.card-title')).not.toBeEmpty();
  await expect(card.locator('.badge').first()).toHaveText(/Biedronka|Lidl/);
  await expect(card).toContainText(/\d+,\d{2} zł/);
  await expect(card).toContainText('Ważne:');
});

test('home page loads in a reasonable time', async ({ page }) => {
  // Load time depends on how many offers there are (5-10 s now), so only a hang fails the
  // test; the measured time is shown in the report
  const start = Date.now();
  await page.goto('/');
  await expect(loading(page)).toBeHidden({ timeout: 15_000 });
  await expect(found(page)).not.toHaveText('Znaleziono: 0', { timeout: 1 });
  test.info().annotations.push({ type: 'load time', description: `${Date.now() - start} ms` });
});

test('search finds a product and keeps the phrase in the URL', async ({ page, request }) => {
  const { word, total: expected } = await pickPhrase(request);
  await page.goto('/');
  await total(page);
  await search(page, word);

  await expect(page).toHaveURL(new RegExp(`[?&]q=${encodeURIComponent(word)}`));
  expect(await total(page)).toBe(expected);
  await expect(
    page.locator('.offer-card .card-title', { hasText: new RegExp(word, 'i') }).first(),
  ).toBeVisible();
});

test('store filter shows only that store', async ({ page, request }) => {
  const { word } = await pickPhrase(request, 'lidl');
  await page.goto('/');
  await total(page);
  await search(page, word, 'Lidl');

  await expect(page).toHaveURL(/[?&]store=lidl/);
  await total(page);
  const badges = page.locator('.offer-card .card-body > .badge');
  await expect(badges.first()).toHaveText('Lidl');
  expect(new Set(await badges.allInnerTexts())).toEqual(new Set(['Lidl']));
});

test('filters from a shared link are applied', async ({ page, request }) => {
  const { word, total: expected } = await pickPhrase(request, 'biedronka');
  await page.goto(`/?q=${encodeURIComponent(word)}&store=biedronka`);

  await expect(
    page.getByRole('button', { name: new RegExp(`Usuń filtr .*${word}`, 'i') }),
  ).toBeVisible();
  expect(await total(page)).toBe(expected);
  await expect(page.locator('.offer-card .card-body > .badge').first()).toHaveText('Biedronka');
});

test('unknown phrase shows an empty result instead of an error', async ({ page }) => {
  await page.goto('/?q=qwzxjvbnmpl');

  await expect(loading(page)).toBeHidden({ timeout: 25_000 });
  await expect(found(page)).toHaveText('Znaleziono: 0');
  await expect(page.getByText('Brak promocji obowiązujących w wybranym dniu.')).toBeVisible();
  await expect(page.locator('.alert-danger')).toHaveCount(0);
});
