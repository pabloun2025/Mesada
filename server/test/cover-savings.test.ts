import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, one } from '../src/lib/db.js';
import { coverAllDebts } from '../src/lib/ledger.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// Un hijo no queda «debiendo» si tiene ahorros: lo que falta se saca de lo que él puso en sus metas.
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app);
  await getPool().query('UPDATE families SET points_instant = true WHERE id = $1', [F.ids.family]);
});

const bal = async (userId: string, account: 'available' | 'savings') =>
  (await one<{ c: number }>(getPool(), 'SELECT COALESCE(SUM(delta_cents),0)::int AS c FROM money_ledger WHERE user_id = $1 AND account = $2', [userId, account]))!.c;

async function withSavings(cents: number) {
  const L = F.ids.lucia;
  await F.mama.post('/api/adjustments/money', { userId: L, deltaCents: cents, note: 'Base' });
  const g = (await F.mama.post('/api/goals', { userId: L, title: 'Bici', targetCents: 10000 })).body.goal;
  const d = await F.luciaC.post(`/api/goals/${g.id}/deposit`, { cents });
  expect(d.status, JSON.stringify(d.body)).toBe(200);
  expect(await bal(L, 'available')).toBe(0);
  return g;
}

describe('Saldo negativo con ahorros', () => {
  it('una corrección que deja el saldo en negativo se cubre con los ahorros', async () => {
    await withSavings(2550);
    const r = await F.mama.post('/api/adjustments/money', { userId: F.ids.lucia, deltaCents: -1000, note: 'Rompió un vaso' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await bal(F.ids.lucia, 'available')).toBe(0);
    expect(await bal(F.ids.lucia, 'savings')).toBe(1550);
  });

  it('si los ahorros no llegan, saca todo y el resto queda como deuda', async () => {
    await withSavings(500);
    await F.mama.post('/api/adjustments/money', { userId: F.ids.lucia, deltaCents: -1200, note: 'Multa' });
    expect(await bal(F.ids.lucia, 'savings')).toBe(0);
    expect(await bal(F.ids.lucia, 'available')).toBe(-700);
  });

  it('si lo suyo no llega, usa también el interés y los aportes', async () => {
    const g = await withSavings(300);
    expect((await F.mama.post(`/api/goals/${g.id}/gift`, { cents: 1000 })).status).toBe(200);
    await F.mama.post('/api/adjustments/money', { userId: F.ids.lucia, deltaCents: -800, note: 'Multa' });
    expect(await bal(F.ids.lucia, 'savings')).toBe(500);
    expect(await bal(F.ids.lucia, 'available')).toBe(0);
    // Lo suyo sale primero; después, el aporte (que queda anotado como aporte, no como suyo).
    const kinds = await getPool().query(`SELECT kind, delta_cents FROM money_ledger WHERE goal_id = $1 AND delta_cents < 0 ORDER BY delta_cents`, [g.id]);
    expect(kinds.rows).toEqual(expect.arrayContaining([{ kind: 'transfer', delta_cents: -300 }, { kind: 'goal_reversal', delta_cents: -500 }]));
  });

  it('los puntos guardados por el tope cubren la deuda primero, aunque pase el tope', async () => {
    const L = F.ids.lucia;
    await F.mama.patch('/api/family', { capCents: 100 });
    const g = await withSavings(500);
    // 400 puntos (20 €) con el tope casi gastado: quedan guardados.
    await F.mama.post('/api/adjustments/points', { userId: L, delta: 400, note: 'Extra' });
    const before = (await one<{ p: number }>(getPool(), 'SELECT COALESCE(SUM(delta),0)::int AS p FROM points_ledger WHERE user_id = $1', [L]))!.p;
    expect(before).toBeGreaterThan(0);
    await F.mama.post('/api/adjustments/money', { userId: L, deltaCents: -300, note: 'Multa' });
    expect(await bal(L, 'available')).toBe(0);
    expect(await bal(L, 'savings')).toBe(500);
    const after = (await one<{ p: number }>(getPool(), 'SELECT COALESCE(SUM(delta),0)::int AS p FROM points_ledger WHERE user_id = $1', [L]))!.p;
    expect(after).toBeLessThan(before);
    void g;
  });

  it('el barrido arregla las deudas que ya existían', async () => {
    const L = F.ids.lucia;
    await withSavings(2000);
    // Deuda antigua, de antes de esta regla.
    await getPool().query(`INSERT INTO money_ledger(family_id, user_id, account, delta_cents, kind, note) VALUES ($1,$2,'available',-1500,'adjustment','Antigua')`, [F.ids.family, L]);
    expect(await coverAllDebts()).toBe(1);
    expect(await bal(L, 'available')).toBe(0);
    expect(await bal(L, 'savings')).toBe(500);
    expect(await coverAllDebts()).toBe(0);
  });

  it('el barrido también usa los puntos guardados', async () => {
    const L = F.ids.lucia;
    await F.mama.patch('/api/family', { capCents: 100 });
    await F.mama.post('/api/adjustments/points', { userId: L, delta: 400, note: 'Extra' });
    await getPool().query(`INSERT INTO money_ledger(family_id, user_id, account, delta_cents, kind, note) VALUES ($1,$2,'available',-1500,'adjustment','Antigua')`, [F.ids.family, L]);
    expect(await coverAllDebts()).toBe(1);
    expect(await bal(L, 'available')).toBe(0);
  });
});
