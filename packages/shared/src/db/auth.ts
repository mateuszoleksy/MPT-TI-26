import { and, eq, gt, isNull, lte } from 'drizzle-orm';
import type { Database } from './index.js';
import {
  userSessions,
  users,
  type NewUser,
  type NewUserSession,
  type User,
  type UserSession,
} from './schema.js';

export type { User, UserSession } from './schema.js';

export type CreateUserInput = Pick<NewUser, 'email' | 'passwordHash'> & {
  name?: string | null;
};

export type CreateUserSessionInput = Pick<NewUserSession, 'userId' | 'tokenHash' | 'expiresAt'>;

export async function createUser(db: Database, input: CreateUserInput): Promise<User> {
  const [user] = await db.insert(users).values(input).returning();
  if (!user) throw new Error('Failed to create user');
  return user;
}

export async function findUserByEmail(db: Database, email: string): Promise<User | undefined> {
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return user;
}

export async function findUserById(db: Database, id: string): Promise<User | undefined> {
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return user;
}

export async function createUserSession(
  db: Database,
  input: CreateUserSessionInput,
): Promise<UserSession> {
  const [session] = await db.insert(userSessions).values(input).returning();
  if (!session) throw new Error('Failed to create user session');
  return session;
}

export async function findActiveUserSessionByTokenHash(
  db: Database,
  tokenHash: string,
  now = new Date(),
): Promise<UserSession | undefined> {
  const [session] = await db
    .select()
    .from(userSessions)
    .where(
      and(
        eq(userSessions.tokenHash, tokenHash),
        isNull(userSessions.revokedAt),
        gt(userSessions.expiresAt, now),
      ),
    )
    .limit(1);
  return session;
}

export async function revokeUserSession(
  db: Database,
  tokenHash: string,
  revokedAt = new Date(),
): Promise<UserSession | undefined> {
  const [session] = await db
    .update(userSessions)
    .set({ revokedAt })
    .where(and(eq(userSessions.tokenHash, tokenHash), isNull(userSessions.revokedAt)))
    .returning();
  return session;
}

export async function deleteExpiredUserSessions(db: Database, now = new Date()): Promise<number> {
  const deleted = await db
    .delete(userSessions)
    .where(lte(userSessions.expiresAt, now))
    .returning({ id: userSessions.id });
  return deleted.length;
}
