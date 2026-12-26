import { expect, test, type Page } from '@playwright/test';

const password = 'Haslo-e2e-123';
const newEmail = () => `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

const nav = (page: Page) => page.getByRole('navigation').first();
const modal = (page: Page) => page.getByRole('dialog');

async function openForm(page: Page, mode: 'Zaloguj' | 'Załóż konto') {
  await nav(page).getByRole('button', { name: mode, exact: true }).click();
  await expect(modal(page)).toBeVisible();
}

async function fill(page: Page, email: string, pass: string, name?: string) {
  if (name) await modal(page).getByLabel('Imię (opcjonalnie)').fill(name);
  await modal(page).getByLabel('E-mail').fill(email);
  await modal(page).getByLabel('Hasło', { exact: true }).fill(pass);
}

async function register(page: Page, email: string, name = 'Ola') {
  await openForm(page, 'Załóż konto');
  await fill(page, email, password, name);
  await modal(page).getByRole('button', { name: 'Załóż konto' }).click();
  await expect(nav(page)).toContainText(`Cześć, ${name}`);
}

async function login(page: Page, email: string, pass: string) {
  await openForm(page, 'Zaloguj');
  await fill(page, email, pass);
  await modal(page).getByRole('button', { name: 'Zaloguj się' }).click();
}

async function logout(page: Page) {
  await nav(page).getByRole('button', { name: 'Wyloguj' }).click();
  await expect(nav(page).getByRole('button', { name: 'Zaloguj', exact: true })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(nav(page).getByRole('button', { name: 'Zaloguj', exact: true })).toBeVisible();
});

test('registration logs the user in and the session survives a reload', async ({ page }) => {
  await register(page, newEmail());
  await expect(modal(page)).toBeHidden();

  await page.reload();
  await expect(nav(page)).toContainText('Cześć, Ola');
});

test('registration rejects invalid data and a taken e-mail', async ({ page }) => {
  await openForm(page, 'Załóż konto');
  await fill(page, 'to-nie-email', 'krotkie');
  await modal(page).getByRole('button', { name: 'Załóż konto' }).click();
  await expect(modal(page)).toContainText('Podaj poprawny adres e-mail.');
  await expect(modal(page)).toContainText('Hasło musi mieć od 8 do 128 znaków.');

  const email = newEmail();
  await modal(page).getByRole('button', { name: 'Zamknij' }).click();
  await register(page, email);
  await logout(page);

  await openForm(page, 'Załóż konto');
  await fill(page, email, password);
  await modal(page).getByRole('button', { name: 'Załóż konto' }).click();
  await expect(modal(page).getByRole('alert')).toHaveText(
    'Konto z tym adresem e-mail już istnieje.',
  );
});

test('correct login works, also with different letter case', async ({ page }) => {
  const email = newEmail();
  await register(page, email, 'Kuba');
  await logout(page);

  await login(page, `  ${email.toUpperCase()} `, password);
  await expect(modal(page)).toBeHidden();
  await expect(nav(page)).toContainText('Cześć, Kuba');
});

test('wrong password and unknown e-mail are rejected the same way', async ({ page }) => {
  const email = newEmail();
  await register(page, email);
  await logout(page);

  await login(page, email, 'zle-haslo-123');
  await expect(modal(page).getByRole('alert')).toHaveText('Nieprawidłowy e-mail lub hasło.');

  await modal(page).getByLabel('E-mail').fill(newEmail());
  await modal(page).getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(modal(page).getByRole('alert')).toHaveText('Nieprawidłowy e-mail lub hasło.');
  await expect(nav(page)).not.toContainText('Cześć');
});

test('logout ends the session on the server', async ({ page }) => {
  await register(page, newEmail());
  await logout(page);

  const me = await page.request.get('/api/auth/me');
  expect(me.status()).toBe(401);
  await page.reload();
  await expect(nav(page).getByRole('button', { name: 'Zaloguj', exact: true })).toBeVisible();
});

test('protected api rejects requests without a session', async ({ request }) => {
  const res = await request.get('/api/auth/me');
  expect(res.status()).toBe(401);
  expect((await res.json()).code).toBe('UNAUTHORIZED');
});

// TODO: enable after #88 (MPT26-105) adds the /konto and /logowanie pages
test.skip('protected account page needs login', async ({ page }) => {
  await page.goto('/konto');
  await expect(page).toHaveURL(/\/logowanie$/);
  await expect(page.getByText('Dane użytkownika')).toHaveCount(0);

  const email = newEmail();
  await modal(page)
    .getByRole('button', { name: /Załóż je/ })
    .click();
  await fill(page, email, password, 'Ola');
  await modal(page).getByRole('button', { name: 'Załóż konto' }).click();
  await expect(page).toHaveURL(/\/konto$/);
  await expect(page.getByText(`E-mail: ${email}`)).toBeVisible();
});
