import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many } from '../src/lib/db.js';
import { createFamily, resetDb } from './helpers.js';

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
});

const wallet = async () => (await F.mama.get(`/api/wallet/${L()}`)).body.wallet;
const goals = async () => (await F.mama.get(`/api/goals/${L()}`)).body.goals as any[];

/** Lucía: 2 € en la cuenta, 100 puntos (5 €) y 10 € en una meta. */
async function setup() {
  await F.mama.post('/api/adjustments/money', { userId: L(), deltaCents: 1200, note: 'Base' });
  await F.mama.post('/api/adjustments/points', { userId: L(), delta: 100, note: 'Base' });
  const g = (await F.luciaC.post('/api/goals', { userId: L(), title: 'Vinilo', targetCents: 5000 })).body.goal;
  expect((await F.mama.post(`/api/goals/${g.id}/proposal/approve`, {})).status).toBe(200);
  expect((await F.luciaC.post(`/api/goals/${g.id}/deposit`, { cents: 1000 })).status).toBe(200);
  return g.id as string;
}

describe('pagar más de lo que hay (saldo, puntos, ahorros y negativo)', () => {
  it('la vista previa reparte el pago sin mover nada', async () => {
    await setup();
    const r = await F.mama.post('/api/payments/preview', { userId: L(), amountCents: 3000, useSavings: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.breakdown).toMatchObject({ amount_cents: 3000, cash_cents: 200, used_points: 100, points_cents: 500, savings_cents: 1000, debt_cents: 1300, balance_after: -1300 });
    expect(r.body.breakdown.savings).toEqual([{ goal_id: expect.any(String), title: 'Vinilo', cents: 1000 }]);
    expect(await wallet()).toMatchObject({ cents_pending: 200, points_available: 100, cents_savings: 1000 });
  });

  it('el pago usa el saldo, convierte los puntos, saca de la meta y deja el resto en negativo', async () => {
    await setup();
    const r = await F.mama.post('/api/payments', { userId: L(), amountCents: 3000, method: 'cash', allowDebt: true, useSavings: true, note: 'Zapatillas' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.payment.amount_cents).toBe(3000);
    expect(await wallet()).toMatchObject({ cents_pending: -1300, points_available: 0, cents_savings: 0, cents_paid_total: 3000 });
    expect((await goals())[0]).toMatchObject({ status: 'active', balance_cents: 0 });
    const [n] = await many(getPool(), `SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'payment'`, [L()]);
    expect(n.title).toContain('30,00');
    expect(n.body).toContain('-13,00');
  });

  it('sin ahorros, la meta no se toca y el negativo es mayor', async () => {
    await setup();
    const r = await F.mama.post('/api/payments', { userId: L(), amountCents: 3000, allowDebt: true, useSavings: false });
    expect(r.status).toBe(200);
    expect(await wallet()).toMatchObject({ cents_pending: -2300, points_available: 0, cents_savings: 1000 });
  });

  it('si llega con lo que hay, no queda en negativo ni gasta más puntos de la cuenta', async () => {
    await setup();
    const r = await F.mama.post('/api/payments', { userId: L(), amountCents: 400, allowDebt: true, useSavings: true });
    expect(r.status).toBe(200);
    // 2 € de la cuenta y 40 puntos (2 €); los otros 60 puntos y la meta siguen igual.
    expect(await wallet()).toMatchObject({ cents_pending: 0, points_available: 60, cents_savings: 1000 });
  });

  it('con la cuenta ya en negativo, el pago la hunde más', async () => {
    const r1 = await F.mama.post('/api/payments', { userId: L(), amountCents: 500, allowDebt: true });
    expect(r1.status).toBe(200);
    expect((await F.mama.post('/api/payments', { userId: L(), amountCents: 300, allowDebt: true })).status).toBe(200);
    expect((await wallet()).cents_pending).toBe(-800);
  });

  it('sin permiso para dejar negativo, sigue sin poder pagar de más', async () => {
    expect((await F.mama.post('/api/payments', { userId: L(), amountCents: 300 })).status).toBe(409);
  });

  it('un hijo no puede pedir la vista previa ni pagar', async () => {
    expect((await F.luciaC.post('/api/payments/preview', { userId: L(), amountCents: 300 })).status).toBe(403);
    expect((await F.luciaC.post('/api/payments', { userId: L(), amountCents: 300, allowDebt: true })).status).toBe(403);
  });
});
