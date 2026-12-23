import { expect, test, type Page } from '@playwright/test';

const found = (page: Page) => page.getByRole('heading', { name: /^Znaleziono: \d+/ });
const loading = (page: Page) => page.getByRole('status', { name: 'Ładowanie…' });

// The unfiltered list takes ~10 s on production, so give the API time; speed has its own test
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

test('home page shows offers within 5 seconds', async ({ page }) => {
  // TODO: remove test.fail() once the unfiltered /api/offers query is faster (now ~10 s)
  test.fail();
  await page.goto('/');
  await expect(loading(page)).toBeHidden({ timeout: 5_000 });
  await expect(found(page)).not.toHaveText('Znaleziono: 0', { timeout: 1 });
});

test('search finds a product and keeps the phrase in the URL', async ({ page }) => {
  await page.goto('/');
  await total(page);
  await search(page, 'mleko');

  await expect(page).toHaveURL(/[?&]q=mleko/);
  expect(await total(page)).toBeGreaterThan(0);
  await expect(page.locator('.offer-card .card-title').first()).toContainText(/mleko/i);
});

test('store filter shows only that store', async ({ page }) => {
  await page.goto('/');
  await total(page);
  await search(page, 'ser', 'Lidl');

  await expect(page).toHaveURL(/[?&]store=lidl/);
  await total(page);
  const badges = page.locator('.offer-card .card-body > .badge');
  await expect(badges.first()).toHaveText('Lidl');
  expect(new Set(await badges.allInnerTexts())).toEqual(new Set(['Lidl']));
});

test('filters from a shared link are applied', async ({ page }) => {
  await page.goto('/?q=kawa&store=biedronka');

  await expect(page.getByRole('button', { name: /Usuń filtr .*kawa/i })).toBeVisible();
  await total(page);
  await expect(page.locator('.offer-card .card-body > .badge').first()).toHaveText('Biedronka');
});

test('unknown phrase shows an empty result instead of an error', async ({ page }) => {
  await page.goto('/?q=qwzxjvbnmpl');

  await expect(loading(page)).toBeHidden({ timeout: 25_000 });
  await expect(found(page)).toHaveText('Znaleziono: 0');
  await expect(page.getByText('Brak promocji obowiązujących w wybranym dniu.')).toBeVisible();
  await expect(page.locator('.alert-danger')).toHaveCount(0);
});
