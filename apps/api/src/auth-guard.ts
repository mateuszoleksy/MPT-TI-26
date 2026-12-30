import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthUser } from '@promo/shared';

export type SessionResolution =
  { status: 'authenticated'; user: AuthUser } | { status: 'unauthorized' } | { status: 'expired' };

export type ResolveSession = (request: FastifyRequest) => Promise<SessionResolution>;

type AuthenticatedHandler = (
  user: AuthUser,
  request: FastifyRequest,
  reply: FastifyReply,
) => unknown | Promise<unknown>;

export function withAuthenticatedUser(
  resolveSession: ResolveSession,
  handler: AuthenticatedHandler,
) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');

    let session: SessionResolution;

    try {
      session = await resolveSession(request);
    } catch {
      request.log.error('Session verification failed');

      return reply.code(500).send({
        code: 'INTERNAL_ERROR',
        message: 'Nie udało się zweryfikować sesji.',
      });
    }

    if (session.status === 'expired') {
      return reply.code(401).send({
        code: 'SESSION_EXPIRED',
        message: 'Sesja wygasła. Zaloguj się ponownie.',
      });
    }

    if (session.status !== 'authenticated') {
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        message: 'Zaloguj się, aby uzyskać dostęp.',
      });
    }

    return handler(session.user, request, reply);
  };
}
