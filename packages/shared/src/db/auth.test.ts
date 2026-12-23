import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { fileURLToPath } from 'node:url';
import {
  EmailTakenError,
  createInMemoryAuthRepository,
  createPostgresAuthRepository,
  createUser,
  createUserSession,
  deleteExpiredUserSessions,
  findActiveUserSessionByTokenHash,
  findUserByEmail,
  findUserById,
  revokeUserSession,
  type AuthRepository,
  type Database,
} from './index.js';
import * as schema from './schema.js';

const client = new PGlite();
const actual = drizzle(client, { schema });
const db = actual as unknown as Database;
const migrationsFolder = fileURLToPath(new URL('../../migrations', import.meta.url));

beforeAll(async () => {
  await migrate(actual, { migrationsFolder });
  await migrate(actual, { migrationsFolder });
});
afterAll(() => client.close());
beforeEach(async () => {
  await actual.delete(schema.userSessions);
  await actual.delete(schema.users);
});

test('creates users and finds them by email and id', async () => {
  const user = await createUser(db, {
    email: 'student@example.com',
    passwordHash: 'scrypt$salt$derived-key',
    name: 'Jan Kowalski',
  });

  expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  expect(user.passwordHash).toBe('scrypt$salt$derived-key');
  expect(user.name).toBe('Jan Kowalski');
  expect(user.createdAt).toBeInstanceOf(Date);
  expect(user.updatedAt).toBeInstanceOf(Date);
  expect(await findUserByEmail(db, user.email)).toEqual(user);
  expect(await findUserById(db, user.id)).toEqual(user);
  expect(await findUserByEmail(db, 'missing@example.com')).toBeUndefined();
  expect(await findUserById(db, '00000000-0000-0000-0000-000000000000')).toBeUndefined();
});

test('enforces unique email and cascades user deletion to sessions', async () => {
  const user = await createUser(db, {
    email: 'student@example.com',
    passwordHash: 'scrypt$salt$derived-key',
  });

  await expect(
    createUser(db, {
      email: user.email,
      passwordHash: 'another-scrypt-hash',
    }),
  ).rejects.toThrow();

  await createUserSession(db, {
    userId: user.id,
    tokenHash: 'unique-hmac-sha256-hash',
    expiresAt: new Date(Date.now() + 60_000),
  });
  await expect(
    createUserSession(db, {
      userId: user.id,
      tokenHash: 'unique-hmac-sha256-hash',
      expiresAt: new Date(Date.now() + 120_000),
    }),
  ).rejects.toThrow();
  await actual.delete(schema.users);
  expect(await actual.select().from(schema.userSessions)).toHaveLength(0);
});

test('creates, finds, revokes and expires sessions', async () => {
  const user = await createUser(db, {
    email: 'student@example.com',
    passwordHash: 'scrypt$salt$derived-key',
  });
  const now = new Date('2026-12-22T12:00:00.000Z');
  const active = await createUserSession(db, {
    userId: user.id,
    tokenHash: 'active-session-hash',
    expiresAt: new Date('2026-12-29T12:00:00.000Z'),
  });
  await createUserSession(db, {
    userId: user.id,
    tokenHash: 'expired-session-hash',
    expiresAt: new Date('2026-12-21T12:00:00.000Z'),
  });

  expect(active.tokenHash).toBe('active-session-hash');
  expect(await findActiveUserSessionByTokenHash(db, active.tokenHash, now)).toEqual(active);
  expect(await findActiveUserSessionByTokenHash(db, 'expired-session-hash', now)).toBeUndefined();

  const revoked = await revokeUserSession(db, active.tokenHash, now);
  expect(revoked?.revokedAt).toEqual(now);
  expect(await revokeUserSession(db, active.tokenHash, now)).toBeUndefined();
  expect(await findActiveUserSessionByTokenHash(db, active.tokenHash, now)).toBeUndefined();
  expect(await deleteExpiredUserSessions(db, now)).toBe(1);
  expect(await actual.select().from(schema.userSessions)).toHaveLength(1);
});

test('rejects sessions that reference a missing user', async () => {
  await expect(
    createUserSession(db, {
      userId: '00000000-0000-0000-0000-000000000000',
      tokenHash: 'orphan-session-hash',
      expiresAt: new Date('2026-12-29T12:00:00.000Z'),
    }),
  ).rejects.toThrow();
});

async function runRepositoryContractTests(repo: AuthRepository) {
  expect(await repo.findUserByEmail('repo@example.com')).toBeNull();

  const user = await repo.createUser({
    email: 'repo@example.com',
    passwordHash: 'scrypt$16384$8$1$salt$hash',
    name: 'Jan Kowalski',
  });
  expect(user.id).toMatch(/^[0-9a-f-]{36}$/i);
  expect(user.email).toBe('repo@example.com');
  expect(user.name).toBe('Jan Kowalski');
  expect(user.createdAt).toBeInstanceOf(Date);

  const loaded = await repo.findUserByEmail('repo@example.com');
  expect(loaded?.id).toBe(user.id);
  expect(loaded?.passwordHash).toBe('scrypt$16384$8$1$salt$hash');

  await expect(
    repo.createUser({
      email: 'repo@example.com',
      passwordHash: 'scrypt$16384$8$1$other$hash',
      name: null,
    }),
  ).rejects.toThrow(EmailTakenError);

  const expiresAt = new Date('2027-01-01T00:00:00.000Z');
  const session = await repo.createSession({
    userId: user.id,
    tokenHash: 'repo-token-hash-1',
    expiresAt,
  });
  expect(session.userId).toBe(user.id);
  expect(session.revokedAt).toBeNull();
  expect(session.expiresAt.toISOString()).toBe(expiresAt.toISOString());

  const joined = await repo.findSessionByTokenHash('repo-token-hash-1');
  expect(joined?.session.id).toBe(session.id);
  expect(joined?.user.email).toBe('repo@example.com');
  expect(await repo.findSessionByTokenHash('missing-token')).toBeNull();

  const revokedAt = new Date('2026-12-23T10:00:00.000Z');
  expect(await repo.revokeSessionByTokenHash('repo-token-hash-1', revokedAt)).toBe(true);
  expect(await repo.revokeSessionByTokenHash('repo-token-hash-1', new Date())).toBe(false);

  const afterRevoke = await repo.findSessionByTokenHash('repo-token-hash-1');
  expect(afterRevoke?.session.revokedAt?.toISOString()).toBe(revokedAt.toISOString());
}

test('createPostgresAuthRepository works with migrated Drizzle auth tables', async () => {
  await runRepositoryContractTests(createPostgresAuthRepository(db));
});

test('createInMemoryAuthRepository matches PostgreSQL repository semantics', async () => {
  await runRepositoryContractTests(createInMemoryAuthRepository());
});
