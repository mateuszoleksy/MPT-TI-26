import assert from 'node:assert/strict';
import { describe, expect, test } from 'vitest';
import { AUTH_ROUTES, AUTH_SESSION_COOKIE_NAME, AUTH_SESSION_TTL_SECONDS } from '@promo/shared';
import { createInMemoryAuthRepository, type AuthRepository } from '@promo/shared/db';
import { buildApp } from './app.js';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  hashPassword,
  hashSessionToken,
  parseCookies,
  verifyPassword,
} from './auth/crypto.js';

function extractCookieValue(setCookieHeader: string | string[] | undefined): string {
  const header = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  assert.ok(header, 'Expected Set-Cookie header');
  const pair = header.split(';')[0];
  const value = pair.slice(pair.indexOf('=') + 1);
  return decodeURIComponent(value);
}

describe('auth crypto and cookie helpers', () => {
  test('hashes passwords with random salt and preserves whitespace', async () => {
    const hashA = await hashPassword('  haslo z spacjami  ');
    const hashB = await hashPassword('  haslo z spacjami  ');
    expect(hashA).not.toBe(hashB);
    expect(await verifyPassword('  haslo z spacjami  ', hashA)).toBe(true);
    expect(await verifyPassword('haslo z spacjami', hashA)).toBe(false);
    expect(await verifyPassword('wrong', hashA)).toBe(false);
    expect(await verifyPassword('anything', 'not-a-valid-hash')).toBe(false);
    expect(await verifyPassword('anything', 'scrypt$bad$8$1$salt$abcd')).toBe(false);
  });

  test('hashes session tokens with HMAC-SHA256 keyed by secret', () => {
    const h1 = hashSessionToken('token-abc', 'secret-1');
    const h2 = hashSessionToken('token-abc', 'secret-1');
    const h3 = hashSessionToken('token-abc', 'secret-2');
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  test('serializes and parses session cookies', () => {
    const cookie = buildSessionCookie('abc123', { maxAgeSeconds: 60, secure: false });
    expect(cookie).toBe(
      `${AUTH_SESSION_COOKIE_NAME}=abc123; HttpOnly; Path=/; SameSite=Lax; Max-Age=60`,
    );

    const secureCookie = buildSessionCookie('abc123', { maxAgeSeconds: 60, secure: true });
    expect(secureCookie).toContain('; Secure');

    const cleared = buildClearSessionCookie({ secure: true });
    expect(cleared).toBe(
      `${AUTH_SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0; Secure`,
    );

    expect(parseCookies(`foo=bar; ${AUTH_SESSION_COOKIE_NAME}=abc%20123; broken`)).toEqual({
      foo: 'bar',
      [AUTH_SESSION_COOKIE_NAME]: 'abc 123',
    });
    expect(parseCookies(undefined)).toEqual({});
  });
});

describe('auth HTTP routes', () => {
  const secret = 'test-session-secret-1234567890';

  async function createTestApp(
    options: {
      repo?: AuthRepository;
      cookieSecure?: boolean;
      now?: () => Date;
      corsOrigin?: string;
    } = {},
  ) {
    const repo = options.repo ?? createInMemoryAuthRepository(options.now);
    const app = await buildApp(
      async (filters) => ({ items: [], total: 0, filters }),
      async () => {},
      false,
      async () => null,
      {
        auth: {
          repository: repo,
          config: {
            sessionSecret: secret,
            cookieSecure: options.cookieSecure ?? false,
            sessionTtlSeconds: AUTH_SESSION_TTL_SECONDS,
            now: options.now,
          },
        },
        corsOrigin: options.corsOrigin,
      },
    );
    return { app, repo };
  }

  test('registers user, normalizes email, sets HttpOnly cookie and stores only hashed token', async () => {
    const { app, repo } = await createTestApp({ cookieSecure: true });
    try {
      const res = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.register,
        payload: {
          email: '  Student@Example.COM ',
          password: '  bezpieczne123  ',
          name: '  Anna  ',
        },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.user.email).toBe('student@example.com');
      expect(body.user.name).toBe('Anna');
      expect(body.user.passwordHash).toBeUndefined();

      const setCookie = String(res.headers['set-cookie']);
      expect(setCookie).toContain(`${AUTH_SESSION_COOKIE_NAME}=`);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('Path=/');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain(`Max-Age=${AUTH_SESSION_TTL_SECONDS}`);
      expect(setCookie).toContain('Secure');

      const rawToken = extractCookieValue(res.headers['set-cookie']);
      expect(await repo.findSessionByTokenHash(rawToken)).toBeNull();
      const storedSession = await repo.findSessionByTokenHash(hashSessionToken(rawToken, secret));
      expect(storedSession?.user.email).toBe('student@example.com');
      expect(storedSession?.user.passwordHash).toMatch(/^scrypt\$/);

      const withoutName = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.register,
        payload: { email: 'other@example.com', password: 'password123' },
      });
      expect(withoutName.statusCode).toBe(201);
      expect(withoutName.json().user.name).toBeNull();

      const duplicate = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.register,
        payload: { email: 'STUDENT@example.com', password: 'anotherPassword123' },
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().code).toBe('EMAIL_TAKEN');
    } finally {
      await app.close();
    }
  });

  test('validates register and login payloads with Polish fieldErrors', async () => {
    const { app } = await createTestApp();
    try {
      const badRegister = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.register,
        payload: { email: 'not-an-email', password: 'short', name: '   ' },
      });
      expect(badRegister.statusCode).toBe(400);
      const regBody = badRegister.json();
      expect(regBody.code).toBe('VALIDATION_ERROR');
      expect(regBody.fieldErrors.email).toEqual(['Podaj poprawny adres e-mail.']);
      expect(regBody.fieldErrors.password[0]).toContain('od 8');
      expect(regBody.fieldErrors.name[0]).toContain('od 1');

      const badLogin = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.login,
        payload: { email: 'anna@example.com', password: '' },
      });
      expect(badLogin.statusCode).toBe(400);
      expect(badLogin.json().fieldErrors).toEqual({ password: ['Podaj hasło.'] });
    } finally {
      await app.close();
    }
  });

  test('logs in, preserves password spaces, and returns identical errors for unknown email and bad password', async () => {
    const { app } = await createTestApp();
    try {
      await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.register,
        payload: { email: 'jan@example.com', password: ' secret123 ' },
      });

      const wrongPass = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.login,
        payload: { email: 'jan@example.com', password: 'secret123' },
      });
      const unknownUser = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.login,
        payload: { email: 'nobody@example.com', password: 'secret123' },
      });
      expect(wrongPass.statusCode).toBe(401);
      expect(unknownUser.statusCode).toBe(401);
      expect(wrongPass.json()).toEqual(unknownUser.json());
      expect(wrongPass.json().code).toBe('INVALID_CREDENTIALS');

      const ok = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.login,
        payload: { email: ' JAN@example.com ', password: ' secret123 ' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().user.email).toBe('jan@example.com');
      expect(String(ok.headers['set-cookie'])).toContain('HttpOnly');
    } finally {
      await app.close();
    }
  });

  test('handles /me, session expiration and logout lifecycle', async () => {
    let currentTime = new Date('2026-12-20T12:00:00.000Z');
    const { app } = await createTestApp({ now: () => currentTime });
    try {
      const noCookie = await app.inject({ method: 'GET', url: AUTH_ROUTES.me });
      expect(noCookie.statusCode).toBe(401);
      expect(noCookie.json().code).toBe('UNAUTHORIZED');

      const reg = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.register,
        payload: { email: 'jan@example.com', password: 'password123', name: 'Jan' },
      });
      const token = extractCookieValue(reg.headers['set-cookie']);

      const meOk = await app.inject({
        method: 'GET',
        url: AUTH_ROUTES.me,
        headers: { cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` },
      });
      expect(meOk.statusCode).toBe(200);
      expect(meOk.json().user).toMatchObject({ email: 'jan@example.com', name: 'Jan' });

      const logoutAnonymous = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.logout,
        payload: {},
      });
      expect(logoutAnonymous.statusCode).toBe(200);
      expect(logoutAnonymous.json()).toEqual({ ok: true });
      expect(String(logoutAnonymous.headers['set-cookie'])).toContain('Max-Age=0');

      const logoutOk = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.logout,
        headers: { cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` },
        payload: {},
      });
      expect(logoutOk.statusCode).toBe(200);
      expect(logoutOk.json()).toEqual({ ok: true });
      expect(String(logoutOk.headers['set-cookie'])).toContain('Max-Age=0');

      const afterLogout = await app.inject({
        method: 'GET',
        url: AUTH_ROUTES.me,
        headers: { cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` },
      });
      expect(afterLogout.statusCode).toBe(401);
      expect(afterLogout.json().code).toBe('UNAUTHORIZED');
      expect(String(afterLogout.headers['set-cookie'])).toContain('Max-Age=0');

      const loginAgain = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.login,
        payload: { email: 'jan@example.com', password: 'password123' },
      });
      const expiredToken = extractCookieValue(loginAgain.headers['set-cookie']);
      currentTime = new Date(currentTime.getTime() + (AUTH_SESSION_TTL_SECONDS + 1) * 1000);

      const expiredMe = await app.inject({
        method: 'GET',
        url: AUTH_ROUTES.me,
        headers: { cookie: `${AUTH_SESSION_COOKIE_NAME}=${expiredToken}` },
      });
      expect(expiredMe.statusCode).toBe(401);
      expect(expiredMe.json().code).toBe('SESSION_EXPIRED');
      expect(String(expiredMe.headers['set-cookie'])).toContain('Max-Age=0');
    } finally {
      await app.close();
    }
  });

  test('returns 500 INTERNAL_ERROR without leaking details on repository failure', async () => {
    const failingRepo: AuthRepository = {
      async findUserByEmail() {
        throw new Error('sensitive db connection string');
      },
      async createUser() {
        throw new Error('sensitive db connection string');
      },
      async createSession() {
        throw new Error('sensitive db connection string');
      },
      async findSessionByTokenHash() {
        throw new Error('sensitive db connection string');
      },
      async revokeSessionByTokenHash() {
        throw new Error('sensitive db connection string');
      },
    };
    const { app } = await createTestApp({ repo: failingRepo });
    try {
      const res = await app.inject({
        method: 'POST',
        url: AUTH_ROUTES.login,
        payload: { email: 'jan@example.com', password: 'password123' },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json().code).toBe('INTERNAL_ERROR');
      expect(res.body).not.toContain('sensitive db');
    } finally {
      await app.close();
    }
  });

  test('enables credentials CORS headers and respects corsOrigin allowlist', async () => {
    const { app } = await createTestApp({ corsOrigin: 'https://promo.example.com' });
    try {
      const allowed = await app.inject({
        method: 'GET',
        url: AUTH_ROUTES.me,
        headers: { origin: 'https://promo.example.com' },
      });
      expect(allowed.headers['access-control-allow-credentials']).toBe('true');
      expect(allowed.headers['access-control-allow-origin']).toBe('https://promo.example.com');

      const disallowed = await app.inject({
        method: 'GET',
        url: AUTH_ROUTES.me,
        headers: { origin: 'https://evil.example.com' },
      });
      expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
