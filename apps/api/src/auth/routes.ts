import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  AUTH_DISPLAY_NAME_MAX_LENGTH,
  AUTH_PASSWORD_MAX_LENGTH,
  AUTH_PASSWORD_MIN_LENGTH,
  AUTH_ROUTES,
  AUTH_SESSION_COOKIE_NAME,
  AUTH_SESSION_TTL_SECONDS,
  AuthErrorResponseSchema,
  AuthSessionResponseSchema,
  AuthUserSchema,
  LoginRequestSchema,
  LogoutResponseSchema,
  RegisterRequestSchema,
  type AuthErrorResponse,
  type AuthUser,
} from '@promo/shared';
import { EmailTakenError, type AuthRepository, type AuthUserRecord } from '@promo/shared/db';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  parseCookies,
  verifyPassword,
} from './crypto.js';

export interface AuthConfig {
  sessionSecret: string;
  cookieSecure: boolean;
  sessionTtlSeconds?: number;
  now?: () => Date;
  ephemeralSecret?: boolean;
}

export function readAuthConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const rawSecret = env.AUTH_SESSION_SECRET?.trim();
  const ephemeralSecret = !rawSecret;
  return {
    sessionSecret: rawSecret || randomBytes(32).toString('hex'),
    cookieSecure: env.AUTH_COOKIE_SECURE === 'true',
    sessionTtlSeconds: AUTH_SESSION_TTL_SECONDS,
    ephemeralSecret,
  };
}

let dummyHashPromise: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('invalid-placeholder-password');
  }
  return dummyHashPromise;
}

function formatValidationError(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
  isLogin: boolean,
): AuthErrorResponse {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of issues) {
    const field = String(issue.path[0] ?? 'body');
    let message = issue.message;
    if (field === 'email') {
      message = 'Podaj poprawny adres e-mail.';
    } else if (field === 'password') {
      message = isLogin
        ? 'Podaj hasło.'
        : `Hasło musi mieć od ${AUTH_PASSWORD_MIN_LENGTH} do ${AUTH_PASSWORD_MAX_LENGTH} znaków.`;
    } else if (field === 'name') {
      message = `Imię może mieć od 1 do ${AUTH_DISPLAY_NAME_MAX_LENGTH} znaków.`;
    }
    const existing = fieldErrors[field] ?? [];
    if (!existing.includes(message)) {
      fieldErrors[field] = [...existing, message];
    }
  }
  return AuthErrorResponseSchema.parse({
    code: 'VALIDATION_ERROR',
    message: 'Nieprawidłowe dane formularza.',
    fieldErrors,
  });
}

function toAuthUser(record: AuthUserRecord): AuthUser {
  return AuthUserSchema.parse({
    id: record.id,
    email: record.email,
    name: record.name,
    createdAt: record.createdAt.toISOString(),
  });
}

function internalError(): AuthErrorResponse {
  return AuthErrorResponseSchema.parse({
    code: 'INTERNAL_ERROR',
    message: 'Wystąpił błąd serwera. Spróbuj ponownie.',
  });
}

export function registerAuthRoutes(
  app: FastifyInstance,
  repo: AuthRepository,
  config: AuthConfig,
): void {
  if (config.ephemeralSecret) {
    app.log.warn('AUTH_SESSION_SECRET is not set; using an ephemeral per-process session secret');
  }

  const ttl = config.sessionTtlSeconds ?? AUTH_SESSION_TTL_SECONDS;
  const getNow = config.now ?? (() => new Date());

  app.post(AUTH_ROUTES.register, async (req, reply) => {
    const parsed = RegisterRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send(formatValidationError(parsed.error.issues, false));
    }

    try {
      const existing = await repo.findUserByEmail(parsed.data.email);
      if (existing) {
        return reply.code(409).send(
          AuthErrorResponseSchema.parse({
            code: 'EMAIL_TAKEN',
            message: 'Konto z tym adresem e-mail już istnieje.',
          }),
        );
      }

      const passwordHash = await hashPassword(parsed.data.password);
      const user = await repo.createUser({
        email: parsed.data.email,
        passwordHash,
        name: parsed.data.name ?? null,
      });

      const token = generateSessionToken();
      const tokenHash = hashSessionToken(token, config.sessionSecret);
      const expiresAt = new Date(getNow().getTime() + ttl * 1000);
      await repo.createSession({ userId: user.id, tokenHash, expiresAt });

      return reply
        .header(
          'Set-Cookie',
          buildSessionCookie(token, { maxAgeSeconds: ttl, secure: config.cookieSecure }),
        )
        .code(201)
        .send(AuthSessionResponseSchema.parse({ user: toAuthUser(user) }));
    } catch (error) {
      if (error instanceof EmailTakenError) {
        return reply.code(409).send(
          AuthErrorResponseSchema.parse({
            code: 'EMAIL_TAKEN',
            message: 'Konto z tym adresem e-mail już istnieje.',
          }),
        );
      }
      req.log.error({ err: error }, 'Register failed');
      return reply.code(500).send(internalError());
    }
  });

  app.post(AUTH_ROUTES.login, async (req, reply) => {
    const parsed = LoginRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send(formatValidationError(parsed.error.issues, true));
    }

    try {
      const user = await repo.findUserByEmail(parsed.data.email);
      const hashToCheck = user ? user.passwordHash : await getDummyHash();
      const passwordOk = await verifyPassword(parsed.data.password, hashToCheck);

      if (!user || !passwordOk) {
        return reply.code(401).send(
          AuthErrorResponseSchema.parse({
            code: 'INVALID_CREDENTIALS',
            message: 'Nieprawidłowy e-mail lub hasło.',
          }),
        );
      }

      const token = generateSessionToken();
      const tokenHash = hashSessionToken(token, config.sessionSecret);
      const expiresAt = new Date(getNow().getTime() + ttl * 1000);
      await repo.createSession({ userId: user.id, tokenHash, expiresAt });

      return reply
        .header(
          'Set-Cookie',
          buildSessionCookie(token, { maxAgeSeconds: ttl, secure: config.cookieSecure }),
        )
        .code(200)
        .send(AuthSessionResponseSchema.parse({ user: toAuthUser(user) }));
    } catch (error) {
      req.log.error({ err: error }, 'Login failed');
      return reply.code(500).send(internalError());
    }
  });

  app.post(AUTH_ROUTES.logout, async (req, reply) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[AUTH_SESSION_COOKIE_NAME];
      if (token) {
        const tokenHash = hashSessionToken(token, config.sessionSecret);
        await repo.revokeSessionByTokenHash(tokenHash, getNow());
      }

      return reply
        .header('Set-Cookie', buildClearSessionCookie({ secure: config.cookieSecure }))
        .code(200)
        .send(LogoutResponseSchema.parse({ ok: true }));
    } catch (error) {
      req.log.error({ err: error }, 'Logout failed');
      return reply.code(500).send(internalError());
    }
  });

  app.get(AUTH_ROUTES.me, async (req, reply) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[AUTH_SESSION_COOKIE_NAME];
      if (!token) {
        return reply.code(401).send(
          AuthErrorResponseSchema.parse({
            code: 'UNAUTHORIZED',
            message: 'Wymagane logowanie.',
          }),
        );
      }

      const tokenHash = hashSessionToken(token, config.sessionSecret);
      const found = await repo.findSessionByTokenHash(tokenHash);
      if (!found || found.session.revokedAt !== null) {
        return reply
          .header('Set-Cookie', buildClearSessionCookie({ secure: config.cookieSecure }))
          .code(401)
          .send(
            AuthErrorResponseSchema.parse({
              code: 'UNAUTHORIZED',
              message: 'Wymagane logowanie.',
            }),
          );
      }

      if (found.session.expiresAt.getTime() <= getNow().getTime()) {
        return reply
          .header('Set-Cookie', buildClearSessionCookie({ secure: config.cookieSecure }))
          .code(401)
          .send(
            AuthErrorResponseSchema.parse({
              code: 'SESSION_EXPIRED',
              message: 'Sesja wygasła. Zaloguj się ponownie.',
            }),
          );
      }

      return reply
        .code(200)
        .send(AuthSessionResponseSchema.parse({ user: toAuthUser(found.user) }));
    } catch (error) {
      req.log.error({ err: error }, 'Session lookup failed');
      return reply.code(500).send(internalError());
    }
  });
}
