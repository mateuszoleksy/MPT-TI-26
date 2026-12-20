import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AuthError, login, logout, me, mock, register } from '../src/auth.js';

const user = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  email: 'anna@example.com',
  name: 'Anna',
  createdAt: '2026-12-14T19:00:00.000Z',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.stubGlobal('localStorage', new JSDOM('', { url: 'http://localhost/' }).window.localStorage);
  mock.delay = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('validates input before calling the API', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);

  const err = await register({ email: 'zly-mail', password: 'krotkie' }).catch((e) => e);
  expect(err).toBeInstanceOf(AuthError);
  expect(err.code).toBe('VALIDATION_ERROR');
  expect(err.fieldErrors.email).toEqual(['Podaj poprawny adres e-mail.']);
  expect(err.fieldErrors.password[0]).toContain('od 8');

  const loginErr = await login({ email: 'anna@example.com', password: '' }).catch((e) => e);
  expect(loginErr.fieldErrors).toEqual({ password: ['Podaj hasło.'] });
  expect(fetchMock).not.toHaveBeenCalled();
});

test('sends cookies and normalized body to the real API', async () => {
  const fetchMock = vi.fn(async () => json(201, { user }));
  vi.stubGlobal('fetch', fetchMock);

  expect(
    await register({ email: ' Anna@Example.com ', password: 'haslo1234', name: '  ' }),
  ).toEqual(user);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/auth/register');
  expect(init.method).toBe('POST');
  expect(init.credentials).toBe('include');
  expect(JSON.parse(String(init.body))).toEqual({
    email: 'anna@example.com',
    password: 'haslo1234',
  });
});

test('maps API errors to Polish messages and treats 401 on /me as logged out', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/me')
        ? json(401, { code: 'SESSION_EXPIRED', message: 'Sesja wygasła.' })
        : json(401, { code: 'INVALID_CREDENTIALS', message: 'x' }),
    ),
  );

  const err = await login({ email: 'anna@example.com', password: 'zle' }).catch((e) => e);
  expect(err.code).toBe('INVALID_CREDENTIALS');
  expect(err.message).toBe('Nieprawidłowy e-mail lub hasło.');
  expect(await me()).toBeNull();

  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  expect((await me().catch((e) => e)).code).toBe('NETWORK_ERROR');
});

test('mock keeps users and session in localStorage', async () => {
  vi.stubEnv('VITE_AUTH_MOCK', 'true');
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);

  expect(await me()).toBeNull();
  const created = await register({
    email: 'Anna@Example.com',
    password: 'haslo1234',
    name: 'Anna',
  });
  expect(created).toMatchObject({ email: 'anna@example.com', name: 'Anna' });
  expect(await me()).toEqual(created);

  const taken = await register({ email: 'anna@example.com', password: 'haslo1234' }).catch(
    (e) => e,
  );
  expect(taken.code).toBe('EMAIL_TAKEN');

  await logout();
  expect(await me()).toBeNull();

  const wrong = await login({ email: 'anna@example.com', password: 'zlehaslo' }).catch((e) => e);
  expect(wrong.code).toBe('INVALID_CREDENTIALS');
  expect(await login({ email: 'anna@example.com', password: 'haslo1234' })).toEqual(created);
  expect(await me()).toEqual(created);
  expect(fetchMock).not.toHaveBeenCalled();
});
