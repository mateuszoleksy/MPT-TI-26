import Fastify from 'fastify';
import { expect, test, vi } from 'vitest';
import type { AuthUser } from '@promo/shared';
import { withAuthenticatedUser, type ResolveSession } from './auth-guard.js';

const user: AuthUser = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  email: 'test@example.com',
  name: 'Test',
  createdAt: '2026-12-20T12:00:00.000Z',
};

function setup(resolveSession: ResolveSession) {
  const app = Fastify({ logger: false });

  const handler = vi.fn((authenticatedUser: AuthUser) => ({
    user: authenticatedUser,
  }));

  app.get('/private', withAuthenticatedUser(resolveSession, handler));
  app.get('/public', async () => ({ ok: true }));

  return { app, handler };
}

test('rejects unauthenticated requests', async () => {
  const { app, handler } = setup(async () => ({
    status: 'unauthorized',
  }));

  try {
    const response = await app.inject('/private');
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('UNAUTHORIZED');
    expect(handler).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});

test('rejects expired sessions', async () => {
  const { app, handler } = setup(async () => ({
    status: 'expired',
  }));

  try {
    const response = await app.inject('/private');
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe('SESSION_EXPIRED');
    expect(handler).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});

test('allows authenticated requests', async () => {
  const { app, handler } = setup(async () => ({
    status: 'authenticated',
    user,
  }));

  try {
    const response = await app.inject('/private');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ user });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(handler).toHaveBeenCalledOnce();
  } finally {
    await app.close();
  }
});

test('blocks access when session verification fails', async () => {
  const { app, handler } = setup(async () => {
    throw new Error('Database unavailable');
  });

  try {
    const response = await app.inject('/private');
    expect(response.statusCode).toBe(500);
    expect(response.json().code).toBe('INTERNAL_ERROR');
    expect(response.body).not.toContain('Database unavailable');
    expect(handler).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});

test('does not restrict public endpoints', async () => {
  const resolveSession = vi.fn(async () => ({
    status: 'unauthorized' as const,
  }));

  const { app } = setup(resolveSession);

  try {
    const response = await app.inject('/public');
    expect(response.statusCode).toBe(200);
    expect(resolveSession).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
