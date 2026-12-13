import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { config } from '../src/lib/config.js';
import { closePool, getPool, many } from '../src/lib/db.js';
import { notify } from '../src/lib/notify/dispatch.js';
import { processPush, setPushSender, type PushMessage } from '../src/lib/notify/push.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// E · Avisos push en el móvil (Web Push con claves VAPID). Sin claves, todo sigue igual y no se envía nada.
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const sent: PushMessage[] = [];
let answer = 201;
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => {
  resetLoginFailures();
  await resetDb();
  F = await createFamily(app);
  sent.length = 0;
  answer = 201;
  config.push = { publicKey: 'BPub-de-prueba', privateKey: 'priv-de-prueba', subject: 'mailto:avisos@example.com' };
  setPushSender(async (m) => { sent.push(m); return answer; });
});
afterEach(() => { config.push = { publicKey: '', privateKey: '', subject: '' }; });

const sub = (n = 1) => ({ endpoint: `https://push.example.com/abc${n}`, keys: { p256dh: `clave${n}`, auth: `auth${n}` } });
const tomorrow = () => new Date(Date.now() + 86_400_000);

describe('Avisos push', () => {
  it('sin claves está apagado: la web no ofrece activarlo y no se guarda nada', async () => {
    config.push = { publicKey: '', privateKey: '', subject: '' };
    expect((await F.luciaC.get('/api/push/key')).body).toEqual({ enabled: false, publicKey: null });
    expect((await F.luciaC.post('/api/push/subscribe', sub())).status).toBe(409);
  });

  it('con claves, el hijo activa los avisos en su móvil y le llega cada aviso de la app', async () => {
    expect((await F.luciaC.get('/api/push/key')).body).toEqual({ enabled: true, publicKey: 'BPub-de-prueba' });
    expect((await F.luciaC.post('/api/push/subscribe', sub())).status).toBe(200);
    // Volver a activarlo en el mismo móvil no duplica.
    expect((await F.luciaC.post('/api/push/subscribe', sub())).status).toBe(200);
    expect((await F.luciaC.get('/api/push/key')).body.enabled).toBe(true);
    await notify(getPool(), { userId: F.ids.lucia, event: 'cheer', title: 'Mamá te felicita', body: 'Muy bien', link: '/progreso' });
    await notify(getPool(), { userId: F.ids.hugo, event: 'cheer', title: 'Para Hugo', body: '' });
    expect(await processPush({ now: tomorrow() })).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].endpoint).toBe(sub().endpoint);
    expect(sent[0].keys).toEqual(sub().keys);
    expect(JSON.parse(sent[0].payload)).toMatchObject({ title: '💌 Mamá te felicita', body: 'Muy bien', link: '/progreso' });
    // Ya enviado: no se repite.
    expect(await processPush({ now: tomorrow() })).toBe(0);
  });

  it('respeta el horario de silencio de la familia', async () => {
    await F.luciaC.post('/api/push/subscribe', sub());
    await getPool().query(`UPDATE families SET quiet_start = '00:00', quiet_end = '23:59'`);
    await notify(getPool(), { userId: F.ids.lucia, event: 'cheer', title: 'De noche' });
    expect(await processPush()).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('si el móvil ya no existe (410), se olvida esa suscripción', async () => {
    await F.luciaC.post('/api/push/subscribe', sub());
    answer = 410;
    await notify(getPool(), { userId: F.ids.lucia, event: 'cheer', title: 'Hola' });
    await processPush({ now: tomorrow() });
    expect(await many(getPool(), 'SELECT 1 FROM push_subscriptions')).toHaveLength(0);
  });

  it('desactivar borra solo la suscripción propia', async () => {
    await F.luciaC.post('/api/push/subscribe', sub(1));
    await F.mama.post('/api/push/subscribe', sub(2));
    // Hugo no puede quitar la de Lucía aunque conozca la dirección.
    await F.hugoC.post('/api/push/unsubscribe', { endpoint: sub(1).endpoint });
    expect(await many(getPool(), 'SELECT 1 FROM push_subscriptions')).toHaveLength(2);
    expect((await F.luciaC.post('/api/push/unsubscribe', { endpoint: sub(1).endpoint })).status).toBe(200);
    const left = await many<{ endpoint: string }>(getPool(), 'SELECT endpoint FROM push_subscriptions');
    expect(left.map((r) => r.endpoint)).toEqual([sub(2).endpoint]);
  });

  it('solo acepta direcciones https', async () => {
    expect((await F.luciaC.post('/api/push/subscribe', { ...sub(), endpoint: 'http://push.example.com/x' })).status).toBe(400);
  });
});
