import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many } from '../src/lib/db.js';
import { getFamily } from '../src/lib/family.js';
import { runAutoSettle } from '../src/lib/money.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;

beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

// Semana del lunes 23 al domingo 29 de noviembre de 2026; el lunes siguiente es el 30.
const madrid = (local: string) => new Date(`${local}+01:00`);
const give = (userId: string, delta: number) => F.mama.post('/api/adjustments/points', { userId, delta, note: 'Prueba', bonus: true });
const since = (d: string) => getPool().query('UPDATE families SET auto_settle_since = $2 WHERE id = $1', [F.ids.family, d]);
const closes = () => many(getPool(), 'SELECT user_id, period_start::text AS s, period_end::text AS e, cents, created_by FROM settlements WHERE family_id = $1 ORDER BY cents DESC', [F.ids.family]);

describe('Cierre automático del periodo', () => {
  it('viene encendido y programado para el lunes', async () => {
    const fam = await getFamily(getPool(), F.ids.family);
    expect(fam.auto_settle_enabled).toBe(true);
    expect(fam.auto_settle_weekday).toBe(1);
  });

  it('el lunes a partir de las 8:00 cierra la semana anterior de cada hijo y avisa a los padres una vez', async () => {
    await since('2026-11-20');
    await give(F.ids.lucia, 120);
    await give(F.ids.hugo, 40);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-11-30T07:30:00'))).toBe(0);
    expect(await closes()).toHaveLength(0);

    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-11-30T08:05:00'))).toBe(2);
    const rows = await closes();
    expect(rows).toEqual([
      expect.objectContaining({ user_id: F.ids.lucia, s: '2026-11-23', e: '2026-11-29', cents: 600, created_by: null }),
      expect.objectContaining({ user_id: F.ids.hugo, s: '2026-11-23', e: '2026-11-29', cents: 200, created_by: null }),
    ]);
    // Se repite sin riesgo: no duplica cierres ni avisos.
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-11-30T09:00:00'))).toBe(0);
    const n = await many(getPool(), `SELECT body FROM notifications WHERE user_id = $1 AND title LIKE '%Cierre automático%'`, [F.ids.mama]);
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain('Lucía');
    expect(n[0].body).toContain('6,00');
    expect((await F.luciaC.get(`/api/wallet/${F.ids.lucia}`)).body.wallet).toMatchObject({ points_available: 0 });
  });

  it('si el servidor no estaba en marcha el lunes, cierra en cuanto puede durante esa semana', async () => {
    await since('2026-11-20');
    await give(F.ids.lucia, 20);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-12-02T10:00:00'))).toBe(2);
  });

  it('no toca semanas anteriores a cuando se encendió', async () => {
    await since('2026-12-01');
    await give(F.ids.lucia, 20);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-11-30T10:00:00'))).toBe(0);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-12-03T10:00:00'))).toBe(0);
    expect(await closes()).toHaveLength(0);
  });

  it('respeta el día elegido', async () => {
    await since('2026-11-20');
    await getPool().query('UPDATE families SET auto_settle_weekday = 3 WHERE id = $1', [F.ids.family]);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-11-30T10:00:00'))).toBe(0);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-12-01T23:00:00'))).toBe(0);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-12-02T08:00:00'))).toBe(2);
  });

  it('apagado no cierra nada', async () => {
    await since('2026-11-20');
    await getPool().query('UPDATE families SET auto_settle_enabled = false WHERE id = $1', [F.ids.family]);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-11-30T10:00:00'))).toBe(0);
  });

  it('salta al hijo que ya se cerró a mano', async () => {
    await since('2026-11-20');
    await give(F.ids.lucia, 20);
    await getPool().query(
      `INSERT INTO settlements(family_id, user_id, period_start, period_end, points_converted, cents) VALUES ($1,$2,'2026-11-23','2026-11-29',0,0)`,
      [F.ids.family, F.ids.lucia],
    );
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-11-30T10:00:00'))).toBe(1);
  });

  it('con cierre mensual, cierra el mes anterior el día 1', async () => {
    await since('2026-11-01');
    await getPool().query(`UPDATE families SET settlement_period = 'month' WHERE id = $1`, [F.ids.family]);
    await give(F.ids.lucia, 20);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-11-30T10:00:00'))).toBe(0);
    expect(await runAutoSettle(getPool(), F.ids.family, madrid('2026-12-01T08:10:00'))).toBe(2);
    expect((await closes())[0]).toMatchObject({ s: '2026-11-01', e: '2026-11-30' });
  });

  it('los padres lo cambian en Ajustes; al volver a encenderlo no cierra semanas pasadas', async () => {
    const off = await F.mama.patch('/api/family', { autoSettleEnabled: false, autoSettleWeekday: 5 });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.family).toMatchObject({ auto_settle_enabled: false, auto_settle_weekday: 5 });
    await since('2020-01-01');
    const on = await F.mama.patch('/api/family', { autoSettleEnabled: true });
    expect(on.body.family.auto_settle_enabled).toBe(true);
    expect(on.body.family.auto_settle_since).not.toBe('2020-01-01');
    expect((await F.mama.patch('/api/family', { autoSettleWeekday: 8 })).status).toBe(400);
    expect((await F.luciaC.patch('/api/family', { autoSettleEnabled: false })).status).toBe(403);
  });
});
