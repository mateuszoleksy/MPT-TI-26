import { randomUUID } from 'node:crypto';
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

export interface AuthUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  name: string | null;
  createdAt: Date;
}

export interface AuthSessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface AuthSessionWithUser {
  session: AuthSessionRecord;
  user: AuthUserRecord;
}

export class EmailTakenError extends Error {
  constructor() {
    super('Email already taken');
    this.name = 'EmailTakenError';
  }
}

export interface AuthRepository {
  findUserByEmail(email: string): Promise<AuthUserRecord | null>;
  createUser(input: {
    email: string;
    passwordHash: string;
    name: string | null;
  }): Promise<AuthUserRecord>;
  createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<AuthSessionRecord>;
  findSessionByTokenHash(tokenHash: string): Promise<AuthSessionWithUser | null>;
  revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<boolean>;
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    const record = current as { code?: unknown; cause?: unknown };
    if (record.code === '23505') return true;
    current = record.cause;
  }
  return false;
}

export async function findUserSessionWithUserByTokenHash(
  db: Database,
  tokenHash: string,
): Promise<AuthSessionWithUser | null> {
  const [row] = await db
    .select({ session: userSessions, user: users })
    .from(userSessions)
    .innerJoin(users, eq(userSessions.userId, users.id))
    .where(eq(userSessions.tokenHash, tokenHash))
    .limit(1);
  return row ?? null;
}

export function createPostgresAuthRepository(db: Database): AuthRepository {
  return {
    async findUserByEmail(email) {
      return (await findUserByEmail(db, email)) ?? null;
    },

    async createUser({ email, passwordHash, name }) {
      try {
        return await createUser(db, { email, passwordHash, name });
      } catch (error) {
        if (isUniqueViolation(error)) throw new EmailTakenError();
        throw error;
      }
    },

    async createSession({ userId, tokenHash, expiresAt }) {
      return createUserSession(db, { userId, tokenHash, expiresAt });
    },

    async findSessionByTokenHash(tokenHash) {
      return findUserSessionWithUserByTokenHash(db, tokenHash);
    },

    async revokeSessionByTokenHash(tokenHash, revokedAt) {
      return Boolean(await revokeUserSession(db, tokenHash, revokedAt));
    },
  };
}

export function createInMemoryAuthRepository(now: () => Date = () => new Date()): AuthRepository {
  const usersByEmail = new Map<string, AuthUserRecord>();
  const usersById = new Map<string, AuthUserRecord>();
  const sessionsByTokenHash = new Map<string, AuthSessionRecord>();

  return {
    async findUserByEmail(email) {
      const user = usersByEmail.get(email);
      return user ? { ...user } : null;
    },

    async createUser({ email, passwordHash, name }) {
      if (usersByEmail.has(email)) throw new EmailTakenError();
      const user: AuthUserRecord = {
        id: randomUUID(),
        email,
        passwordHash,
        name,
        createdAt: new Date(now().getTime()),
      };
      usersByEmail.set(email, user);
      usersById.set(user.id, user);
      return { ...user };
    },

    async createSession({ userId, tokenHash, expiresAt }) {
      const session: AuthSessionRecord = {
        id: randomUUID(),
        userId,
        tokenHash,
        expiresAt: new Date(expiresAt.getTime()),
        revokedAt: null,
        createdAt: new Date(now().getTime()),
      };
      sessionsByTokenHash.set(tokenHash, session);
      return { ...session };
    },

    async findSessionByTokenHash(tokenHash) {
      const session = sessionsByTokenHash.get(tokenHash);
      if (!session) return null;
      const user = usersById.get(session.userId);
      if (!user) return null;
      return {
        session: {
          ...session,
          expiresAt: new Date(session.expiresAt.getTime()),
          revokedAt: session.revokedAt ? new Date(session.revokedAt.getTime()) : null,
          createdAt: new Date(session.createdAt.getTime()),
        },
        user: {
          ...user,
          createdAt: new Date(user.createdAt.getTime()),
        },
      };
    },

    async revokeSessionByTokenHash(tokenHash, revokedAt) {
      const session = sessionsByTokenHash.get(tokenHash);
      if (!session || session.revokedAt !== null) return false;
      session.revokedAt = new Date(revokedAt.getTime());
      return true;
    },
  };
}
