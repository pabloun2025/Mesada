import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many, tx } from '../src/lib/db.js';
import { addDays, isoWeekday, todayIn } from '../src/lib/dates.js';
import { addScreen, earnedExpiryDay, midnightAt, planExpiryDay, runScreenExpiry, runScreenPlans, screenBalance } from '../src/lib/screen.js';
import { screenState } from '../src/lib/screen-sessions.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// D98 · La pantalla no se acumula: cada día permitido el hijo recibe sus minutos del día, y lo que no usa
// (también lo ganado ese día como extra) se pierde a medianoche.
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const TZ = 'Europe/Madrid';
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const L = () => F.ids.lucia;
const today = () => todayIn(TZ);
const dow = () => isoWeekday(today());
const bal = () => screenBalance(getPool(), L());
const plan = (minutesPerDay: number, enabled = true) => F.mama.put(`/api/screen/plans/${L()}`, { minutesPerDay, enabled });
const rules = (allowedDays: number[], dayMax: Record<string, number> = {}) => F.mama.put(`/api/screen/rules/${L()}`, { allowedDays, dayMax, requireApproval: false });
const give = (m: number, now?: Date) => tx((db) => addScreen(db, { familyId: F.ids.family, userId: L(), delta: m, kind: 'bonus', note: 'test', now }));
const child = () => ({ id: L(), familyId: F.ids.family, role: 'child' as const, displayName: 'Lucía', username: 'lucia' });

describe('Pantalla por día (D98)', () => {
  it('lo ganado y el plan caducan a la medianoche del mismo día', () => {
    expect(earnedExpiryDay('2026-12-13')).toBe('2026-12-14');
    expect(planExpiryDay('2026-12-13')).toBe('2026-12-14');
  });

  it('cada día permitido recibe sus minutos del día una sola vez', async () => {
    expect((await plan(120)).status).toBe(200);
    expect(await bal()).toBe(120);
    await runScreenPlans(getPool(), F.ids.family);
    await runScreenPlans(getPool(), F.ids.family);
    expect(await bal()).toBe(120);
    const lots = await many<{ expires_at: Date }>(getPool(), `SELECT expires_at FROM screen_lots WHERE user_id = $1 AND source = 'plan'`, [L()]);
    expect(lots).toHaveLength(1);
    expect(lots[0].expires_at.toISOString()).toBe(midnightAt(addDays(today(), 1), TZ).toISOString());
  });

  it('si ese día tiene minutos propios, recibe esos', async () => {
    await rules([1, 2, 3, 4, 5, 6, 7], { [String(dow())]: 45 });
    await plan(120);
    expect(await bal()).toBe(45);
  });

  it('un día sin pantalla no recibe nada', async () => {
    await rules([dow() === 1 ? 2 : 1]);
    await plan(120);
    expect(await bal()).toBe(0);
  });

  it('a medianoche se pierde lo que no usó, también lo ganado', async () => {
    await plan(120);
    await give(30);
    expect(await bal()).toBe(150);
    const tomorrow = new Date(midnightAt(addDays(today(), 1), TZ).getTime() + 60_000);
    await runScreenExpiry(getPool(), F.ids.family, tomorrow);
    expect(await bal()).toBe(0);
  });

  it('lo ganado ese día se puede usar por encima del máximo del día', async () => {
    await rules([1, 2, 3, 4, 5, 6, 7], { [String(dow())]: 60 });
    await plan(60);
    await give(30);
    const s = await screenState(child(), L());
    expect(s.balance).toBe(90);
    expect(s.can_start).toBe(true);
    expect(s.max_minutes).toBe(90);
  });

  it('«Pantalla hoy» es todo lo que tiene hoy', async () => {
    await rules([1, 2, 3, 4, 5, 6, 7], { [String(dow())]: 60 });
    await plan(60);
    await give(30);
    expect((await F.mama.get(`/api/wallet/${L()}`)).body.wallet.screen_today).toBe(90);
  });
});
