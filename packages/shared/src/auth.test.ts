import { describe, expect, test } from 'vitest';
import {
  AUTH_DISPLAY_NAME_MAX_LENGTH,
  AUTH_PASSWORD_MAX_LENGTH,
  AUTH_PASSWORD_MIN_LENGTH,
  AUTH_ROUTES,
  AUTH_SESSION_COOKIE_NAME,
  AUTH_SESSION_TTL_SECONDS,
  AuthEmailSchema,
  AuthErrorCodeSchema,
  AuthErrorResponseSchema,
  AuthSessionResponseSchema,
  AuthUserSchema,
  LoginRequestSchema,
  LogoutResponseSchema,
  RegisterRequestSchema,
  normalizeAuthEmail,
} from './auth.js';

describe('auth contract constants and email normalization', () => {
  test('exposes stable route and session cookie defaults', () => {
    expect(AUTH_SESSION_COOKIE_NAME).toBe('promo_session');
    expect(AUTH_SESSION_TTL_SECONDS).toBe(604_800);
    expect(AUTH_ROUTES).toEqual({
      register: '/api/auth/register',
      login: '/api/auth/login',
      logout: '/api/auth/logout',
      me: '/api/auth/me',
    });
  });

  test('normalizes email addresses and rejects invalid or overly long values', () => {
    expect(normalizeAuthEmail('  Student.Test@AGH.edu.pl  ')).toBe('student.test@agh.edu.pl');
    expect(AuthEmailSchema.parse('  Jan.Kowalski@Example.COM ')).toBe('jan.kowalski@example.com');
    expect(AuthEmailSchema.safeParse('not-an-email').success).toBe(false);
    expect(AuthEmailSchema.safeParse(`${'a'.repeat(245)}@example.com`).success).toBe(false);
  });
});

describe('auth request schemas', () => {
  test('validates RegisterRequestSchema with and without optional name', () => {
    const withName = RegisterRequestSchema.parse({
      email: '  Anna@Example.com ',
      password: 'haslo1234',
      name: '  Anna Nowak  ',
    });
    expect(withName).toEqual({
      email: 'anna@example.com',
      password: 'haslo1234',
      name: 'Anna Nowak',
    });

    const withoutName = RegisterRequestSchema.parse({
      email: 'anna@example.com',
      password: 'haslo1234',
    });
    expect(withoutName).toEqual({
      email: 'anna@example.com',
      password: 'haslo1234',
    });
  });

  test('enforces password length boundaries without trimming spaces', () => {
    expect(
      RegisterRequestSchema.safeParse({
        email: 'anna@example.com',
        password: 'a'.repeat(AUTH_PASSWORD_MIN_LENGTH - 1),
      }).success,
    ).toBe(false);

    expect(
      RegisterRequestSchema.safeParse({
        email: 'anna@example.com',
        password: 'a'.repeat(AUTH_PASSWORD_MIN_LENGTH),
      }).success,
    ).toBe(true);

    expect(
      RegisterRequestSchema.safeParse({
        email: 'anna@example.com',
        password: 'a'.repeat(AUTH_PASSWORD_MAX_LENGTH),
      }).success,
    ).toBe(true);

    expect(
      RegisterRequestSchema.safeParse({
        email: 'anna@example.com',
        password: 'a'.repeat(AUTH_PASSWORD_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);

    const spacedPassword = RegisterRequestSchema.parse({
      email: 'anna@example.com',
      password: '  sekretne haslo  ',
    });
    expect(spacedPassword.password).toBe('  sekretne haslo  ');
  });

  test('rejects blank or overly long display name', () => {
    expect(
      RegisterRequestSchema.safeParse({
        email: 'anna@example.com',
        password: 'haslo1234',
        name: '   ',
      }).success,
    ).toBe(false);

    expect(
      RegisterRequestSchema.safeParse({
        email: 'anna@example.com',
        password: 'haslo1234',
        name: 'x'.repeat(AUTH_DISPLAY_NAME_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  test('validates LoginRequestSchema without leaking registration password policy', () => {
    expect(
      LoginRequestSchema.parse({
        email: '  Jan@Example.com ',
        password: 'abc',
      }),
    ).toEqual({
      email: 'jan@example.com',
      password: 'abc',
    });

    expect(
      LoginRequestSchema.safeParse({
        email: 'jan@example.com',
        password: '',
      }).success,
    ).toBe(false);
  });
});

describe('auth response and error schemas', () => {
  test('validates user, session, and logout responses', () => {
    const user = AuthUserSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      email: 'anna@example.com',
      name: 'Anna Nowak',
      createdAt: '2026-12-14T19:00:00.000Z',
    });
    expect(AuthSessionResponseSchema.parse({ user })).toEqual({ user });
    expect(
      AuthUserSchema.parse({
        id: '550e8400-e29b-41d4-a716-446655440000',
        email: 'anna@example.com',
        name: null,
        createdAt: '2026-12-14T19:00:00.000Z',
      }).name,
    ).toBeNull();
    expect(LogoutResponseSchema.parse({ ok: true })).toEqual({ ok: true });
  });

  test('validates standardized auth error payloads', () => {
    for (const code of AuthErrorCodeSchema.options) {
      const parsed = AuthErrorResponseSchema.parse({
        code,
        message: 'Komunikat błędu',
      });
      expect(parsed.code).toBe(code);
    }

    const withFields = AuthErrorResponseSchema.parse({
      code: 'VALIDATION_ERROR',
      message: 'Nieprawidłowe dane formularza.',
      fieldErrors: {
        email: ['Podaj poprawny adres e-mail.'],
        password: ['Hasło musi mieć co najmniej 8 znaków.'],
      },
    });
    expect(withFields.fieldErrors?.email).toHaveLength(1);
  });
});
