import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { config } from './lib/config.js';
import { HttpError } from './lib/errors.js';
import { loadUser } from './lib/auth.js';
import { assertRelativeMay } from './lib/relative-gate.js';
import { clientIp } from './lib/limits.js';
import { newErrorId, recordServerError } from './lib/errorlog.js';
import { getPool } from './lib/db.js';
import authRoutes from './routes/auth.js';
import familyRoutes from './routes/family.js';
import taskRoutes from './routes/tasks.js';
import rewardRoutes from './routes/rewards.js';
import moneyRoutes from './routes/money.js';
import insightRoutes from './routes/insights.js';
import notificationRoutes from './routes/notifications.js';
import adminRoutes from './routes/admin.js';
import screenRoutes from './routes/screen.js';
import screenSessionRoutes from './routes/screen-sessions.js';
import payoutRoutes from './routes/payouts.js';
import holidayRoutes from './routes/holidays.js';
import bonusRoutes from './routes/bonus.js';
import badgeRoutes from './routes/badges.js';
import bankRoutes from './routes/bank.js';
import extraRoutes from './routes/extras.js';
import privacyRoutes from './routes/privacy.js';
import relativeRoutes from './routes/relatives.js';
import catalogProposalRoutes from './routes/catalog-proposals.js';
import announcementRoutes from './routes/announcements.js';

declare module 'fastify' {
  interface FastifyInstance {
    routeList: { method: string; url: string }[];
  }
}

const RETIRE_SW = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
})()));
`;

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.logLevel },
    trustProxy: true,
    bodyLimit: 256 * 1024,
  });

  // Registro de rutas para la prueba que comprueba que cada ruta prohibida a un pariente responde 403.
  const routes: { method: string; url: string }[] = [];
  app.addHook('onRoute', (r) => {
    for (const m of Array.isArray(r.method) ? r.method : [r.method]) routes.push({ method: m, url: r.url });
  });
  app.decorate('routeList', routes);

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 10 } });
  await app.register(rateLimit, { global: false, keyGenerator: (req) => clientIp(req) });

  // Cabeceras de seguridad básicas.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');
  });

  // Dominio viejo (D80): las páginas van al dominio de APP_BASE_URL; la API sigue respondiendo
  // para no cortar a quien ya la tiene abierta. Las PWA instaladas sirven la app desde su caché,
  // así que en el dominio viejo sw.js es un trabajador que se retira y recarga la pestaña.
  app.addHook('onRequest', async (req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return;
    if (req.url.startsWith('/api/') || !config.appBaseUrl) return;
    const host = (req.headers.host ?? '').split(':')[0].toLowerCase();
    if (!config.legacyHosts.includes(host)) return;
    if (req.url === '/sw.js' || req.url.startsWith('/sw.js?')) {
      return reply.header('Cache-Control', 'no-store').type('application/javascript; charset=utf-8').send(RETIRE_SW);
    }
    return reply.redirect(config.appBaseUrl.replace(/\/$/, '') + req.url, 301);
  });

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    // Protección CSRF: las mutaciones deben llevar una cabecera personalizada (no enviable entre sitios sin CORS).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-mesada'] !== '1') {
      throw new HttpError(403, 'Petición no permitida', 'csrf');
    }
    req.user = await loadUser(req);
    // Los parientes solo pueden usar una lista cerrada de rutas (ver y animar); el resto, 403 (D60).
    if (req.user?.isRelative) assertRelativeMay(req.method, req.routeOptions.url);
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.status(400).send({ error: 'validation', message: first ? `${first.path.join('.') || 'datos'}: ${first.message}` : 'Datos no válidos', issues: err.issues });
    }
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, message: err.message });
    if (err.statusCode === 429) return reply.status(429).send({ error: 'rate_limited', message: 'Demasiados intentos. Espera un minuto.' });
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') return reply.status(413).send({ error: 'too_large', message: 'La foto es demasiado grande' });
    if (err.code === '23505') return reply.status(409).send({ error: 'duplicate', message: 'Ya existe un registro igual' });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: 'bad_request', message: err.message });
    // Error del servidor: se anota con un código que la persona puede dictarnos (D51).
    const errorId = newErrorId();
    req.log.error({ errorId, err }, 'error del servidor');
    void recordServerError(errorId, req, err, 500);
    return reply.status(500).send({ error: 'internal', errorId, message: `Algo ha fallado por nuestra parte. Inténtalo de nuevo en un momento. Si sigue pasando, indica este código: ${errorId}` });
  });

  // Salud: comprueba que la base responde. No devuelve datos ni detalles del fallo (están en el registro del servidor).
  app.get('/api/health', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      await Promise.race([getPool().query('SELECT 1'), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
      return { ok: true, db: 'up' };
    } catch (e) {
      req.log.error({ err: e }, 'health: la base de datos no responde');
      return reply.status(503).send({ ok: false, db: 'down' });
    }
  });

  await app.register(authRoutes);
  await app.register(familyRoutes);
  await app.register(taskRoutes);
  await app.register(rewardRoutes);
  await app.register(moneyRoutes);
  await app.register(insightRoutes);
  await app.register(notificationRoutes);
  await app.register(adminRoutes);
  await app.register(screenRoutes);
  await app.register(screenSessionRoutes);
  await app.register(payoutRoutes);
  await app.register(holidayRoutes);
  await app.register(bonusRoutes);
  await app.register(badgeRoutes);
  await app.register(announcementRoutes);
  await app.register(bankRoutes);
  await app.register(extraRoutes);
  await app.register(privacyRoutes);
  await app.register(relativeRoutes);
  await app.register(catalogProposalRoutes);

  // En producción el servidor puede servir también la PWA compilada.
  if (config.staticDir && fs.existsSync(config.staticDir)) {
    await app.register(fastifyStatic, { root: config.staticDir, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: 'not_found', message: 'No encontrado' });
      return reply.sendFile('index.html');
    });
  }

  fs.mkdirSync(path.resolve(config.uploadDir), { recursive: true });
  return app;
}
