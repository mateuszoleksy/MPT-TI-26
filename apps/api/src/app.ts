import Fastify from 'fastify';
import cors from '@fastify/cors';
import { OfferFiltersSchema, type OfferFilters, type SourceOffer } from '@promo/shared';
import type { AuthRepository } from '@promo/shared/db';
import { registerAuthRoutes, type AuthConfig } from './auth/routes.js';

type ReadOffers = (
  filters: OfferFilters,
) => Promise<{ items: SourceOffer[]; total: number; filters: OfferFilters }>;
type ReadOfferImage = (offerId: string) => Promise<{ contentType: string; data: Buffer } | null>;

export interface BuildAppOptions {
  auth?: {
    repository: AuthRepository;
    config: AuthConfig;
  };
  corsOrigin?: string;
}

export async function buildApp(
  readOffers: ReadOffers,
  checkDatabase: () => Promise<void>,
  logger = true,
  readOfferImage: ReadOfferImage = async () => null,
  options: BuildAppOptions = {},
) {
  const app = Fastify({ logger });
  const allowedOrigins = options.corsOrigin
    ?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  await app.register(cors, {
    credentials: true,
    origin: allowedOrigins && allowedOrigins.length > 0 ? allowedOrigins : true,
  });
  app.get('/api/health', async (req, reply) => {
    try {
      await checkDatabase();
      return { status: 'ok' };
    } catch (error) {
      req.log.error({ err: error }, 'Database healthcheck failed');
      return reply.code(503).send({ status: 'error' });
    }
  });
  app.get('/api/offers', async (req, reply) => {
    const parsed = OfferFiltersSchema.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send(parsed.error.flatten());
    return readOffers(parsed.data);
  });
  app.get<{ Params: { id: string } }>('/api/offers/:id/image', async (req, reply) => {
    const image = await readOfferImage(req.params.id);
    if (!image) return reply.code(404).send({ error: 'Image not found' });
    return reply
      .header('Content-Type', image.contentType)
      .header('Cache-Control', 'public, max-age=86400')
      .send(image.data);
  });
  if (options.auth) {
    registerAuthRoutes(app, options.auth.repository, options.auth.config);
  }
  return app;
}
