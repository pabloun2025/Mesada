import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool } from '../src/lib/db.js';
import { runAutoSettle } from '../src/lib/money.js';
import { createFamily, resetDb } from './helpers.js';

// D84 · Los puntos son dinero al momento (100 pts = 5 €).
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const L = () => F.ids.lucia;

beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(async () => {
  await app.close();
  await closePool();
});
beforeEach(async () => {
  await resetDb();
  F = await createFamily(app);
  await getPool().query('UPDATE families SET points_instant = true WHERE id = $1', [F.ids.family]);
});

const wallet = async () => (await F.mama.get(`/api/wallet/${L()}`)).body.wallet;
const pts = (delta: number) => F.mama.post('/api/adjustments/points', { userId: L(), delta, note: 'Prueba', bonus: delta > 0 });

describe('los puntos pasan a dinero al momento', () => {
  it('al ganar puntos, el dinero sube y los puntos quedan en 0', async () => {
    expect((await pts(100)).status).toBe(200);
    expect(await wallet()).toMatchObject({ points_available: 0, cents_pending: 500, points_total: 100 });
  });

  it('con tope, lo que pasa se queda guardado y la tarea periódica lo pasa cuando hay hueco', async () => {
    await F.mama.patch('/api/family', { capCents: 300 });
    await pts(100);
    expect(await wallet()).toMatchObject({ points_available: 40, cents_pending: 300 });
    // Otra semana: el tope vuelve a tener hueco.
    await getPool().query(`UPDATE cap_uses SET cap_week = cap_week - 7 WHERE user_id = $1`, [L()]);
    expect(await runAutoSettle(getPool(), F.ids.family)).toBe(1);
    expect(await wallet()).toMatchObject({ points_available: 0, cents_pending: 500 });
  });

  it('quitar puntos descuenta su valor del dinero, aunque quede en negativo', async () => {
    await pts(40);
    await pts(-100);
    expect(await wallet()).toMatchObject({ points_available: 0, cents_pending: -300 });
  });

  it('un premio se paga con el dinero si no hay puntos guardados', async () => {
    await pts(100);
    const reward = (await F.mama.post('/api/rewards', { title: 'Helado', costPoints: 60 })).body.reward;
    const r = await F.luciaC.post(`/api/rewards/${reward.id}/redeem`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await wallet()).toMatchObject({ points_available: 0, cents_pending: 200 });
    const big = (await F.mama.post('/api/rewards', { title: 'Bici', costPoints: 1000 })).body.reward;
    expect((await F.luciaC.post(`/api/rewards/${big.id}/redeem`)).status).toBe(409);
  });

  it('la corrección puede dejar el saldo en negativo', async () => {
    const r = await F.mama.post('/api/adjustments/money', { userId: L(), deltaCents: -700, note: 'Ventana rota' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await wallet()).cents_pending).toBe(-700);
  });

  it('el hijo ya no pide dinero ni mete en la hucha suelta', async () => {
    await pts(100);
    expect((await F.luciaC.post('/api/payout-requests', { kind: 'money', amountCents: 200 })).status).toBe(409);
    expect((await F.luciaC.post('/api/savings/transfer', { userId: L(), cents: 100, direction: 'to_savings' })).status).toBe(409);
  });

  it('una familia solo de puntos (cambio 0) conserva los puntos', async () => {
    await getPool().query('UPDATE families SET rate_cents = 0 WHERE id = $1', [F.ids.family]);
    await pts(50);
    expect(await wallet()).toMatchObject({ points_available: 50, cents_pending: 0 });
  });
});
