import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many } from '../src/lib/db.js';
import { addDays, startOfWeek, todayIn } from '../src/lib/dates.js';
import { zonedToUtc } from '../src/lib/notify/time.js';
import { closeChallenges } from '../src/lib/challenges.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const TZ = 'Europe/Madrid';
const today = () => todayIn(TZ);
const pool = () => getPool();
const lastWeek = () => addDays(startOfWeek(today()), -7);

beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(async () => {
  await app.close();
  await closePool();
});
beforeEach(async () => {
  resetLoginFailures();
  await resetDb();
  F = await createFamily(app);
});

async function mkTask(kid: string, over: Record<string, unknown> = {}) {
  const r = await F.mama.post('/api/tasks', { title: 'Tarea', points: 10, recurrence: 'daily', startDate: addDays(today(), 30), assignees: [kid], dueTime: '08:00', dueTimeWeekend: '08:00', ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.task.id as string;
}

async function doneOn(kid: string, taskId: string, day: string, onTime: boolean | null = true) {
  await pool().query(
    `INSERT INTO task_instances(task_id, family_id, assignee_id, due_date, points, status, completed_by, completed_at, on_time)
     VALUES ($1, $2, $3, $4, 10, 'approved', $3, $5, $6)`,
    [taskId, F.ids.family, kid, day, zonedToUtc(day, onTime === false ? '09:00' : '07:30', TZ), onTime],
  );
}

async function mkLastWeek(over: { kind?: string; goal?: number; repeat?: boolean; prize?: boolean } = {}) {
  const r = await pool().query(
    `INSERT INTO challenges(family_id, week_start, kind, goal, prize_kind, prize_points, repeat) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [F.ids.family, lastWeek(), over.kind ?? 'ontime_days', over.goal ?? 2, over.prize === false ? null : 'points', over.prize === false ? 0 : 10, over.repeat ?? false],
  );
  return r.rows[0].id as string;
}

const results = (id: string) => many(pool(), 'SELECT user_id, value, goal, counted, won FROM challenge_results WHERE challenge_id = $1', [id]);
const grants = (id: string) => many(pool(), 'SELECT user_id, task_title, points FROM bonus_grants WHERE challenge_id = $1', [id]);
const titles = async (u: string) => (await many(pool(), 'SELECT title FROM notifications WHERE user_id = $1', [u])).map((r) => r.title as string);

describe('Reto de la semana (D76)', () => {
  it('ganan los dos: cada uno con lo suyo', async () => {
    const tl = await mkTask(F.ids.lucia);
    const th1 = await mkTask(F.ids.hugo, { title: 'A' });
    const th2 = await mkTask(F.ids.hugo, { title: 'B' });
    const ws = lastWeek();
    await doneOn(F.ids.lucia, tl, ws);
    await doneOn(F.ids.lucia, tl, addDays(ws, 1));
    for (const d of [2, 3]) {
      await doneOn(F.ids.hugo, th1, addDays(ws, d));
      await doneOn(F.ids.hugo, th2, addDays(ws, d));
    }
    const id = await mkLastWeek();
    expect(await closeChallenges(pool(), F.ids.family)).toBe(1);
    const r = await results(id);
    expect(r.filter((x) => x.won).length).toBe(2);
    const g = await grants(id);
    expect(g.length).toBe(2);
    expect(g[0]).toMatchObject({ task_title: 'Reto de la semana: Todas tus tareas a tiempo 2 días', points: 10 });
    expect(await titles(F.ids.lucia)).toContain('🏆 Has ganado el reto de la semana: Todas tus tareas a tiempo 2 días. Premio: +10 puntos extra.');
  });

  it('reto sin tareas con plazo no cuenta', async () => {
    const tl = await mkTask(F.ids.lucia);
    const th = await mkTask(F.ids.hugo, { dueTime: undefined, dueTimeWeekend: undefined });
    const ws = lastWeek();
    await doneOn(F.ids.lucia, tl, ws);
    await doneOn(F.ids.lucia, tl, addDays(ws, 1));
    await doneOn(F.ids.hugo, th, ws, null);
    const id = await mkLastWeek();
    await closeChallenges(pool(), F.ids.family);
    expect((await results(id)).find((x) => x.user_id === F.ids.hugo)).toMatchObject({ counted: false, won: false });
    expect((await titles(F.ids.hugo)).filter((t) => /reto|Esta semana/.test(t))).toEqual([]);
  });

  it('cerrar es idempotente', async () => {
    const tl = await mkTask(F.ids.lucia);
    const th = await mkTask(F.ids.hugo);
    const ws = lastWeek();
    for (const d of [0, 1]) {
      await doneOn(F.ids.lucia, tl, addDays(ws, d));
      await doneOn(F.ids.hugo, th, addDays(ws, d));
    }
    const id = await mkLastWeek();
    expect(await closeChallenges(pool(), F.ids.family)).toBe(1);
    expect(await closeChallenges(pool(), F.ids.family)).toBe(0);
    expect((await results(id)).length).toBe(2);
    expect((await grants(id)).length).toBe(2);
    expect((await many(pool(), `SELECT 1 FROM points_ledger WHERE user_id = $1 AND kind = 'bonus'`, [F.ids.lucia])).length).toBe(1);
  });

  it('aviso al no conseguirlo, sin nombrar al hermano', async () => {
    const tl = await mkTask(F.ids.lucia);
    const ws = lastWeek();
    await doneOn(F.ids.lucia, tl, ws);
    await doneOn(F.ids.lucia, tl, addDays(ws, 1), false);
    await mkLastWeek();
    await closeChallenges(pool(), F.ids.family);
    expect(await titles(F.ids.lucia)).toContain('💪 Esta semana llegaste a 1 de 2 días. El lunes empieza un reto nuevo.');
  });

  it('repetir crea el de la semana siguiente', async () => {
    await mkLastWeek({ kind: 'streak', goal: 5, repeat: true });
    await closeChallenges(pool(), F.ids.family);
    const next = await many(pool(), `SELECT kind, goal, repeat, closed_at FROM challenges WHERE family_id = $1 AND week_start = $2`, [F.ids.family, startOfWeek(today())]);
    expect(next).toEqual([{ kind: 'streak', goal: 5, repeat: true, closed_at: null }]);
  });

  it('GET /api/challenge enseña el progreso en vivo', async () => {
    const put = await F.mama.put('/api/challenge', { week: 'current', kind: 'first_try', goal: 3, prize: { kind: 'text', text: 'Pizza' }, repeat: false });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.challenge).toMatchObject({ title: '3 tareas a la primera', prize: { kind: 'text', label: 'Pizza' } });
    const tl = await mkTask(F.ids.lucia);
    await doneOn(F.ids.lucia, tl, today());
    const r = (await F.luciaC.get('/api/challenge')).body;
    expect(r.current).toMatchObject({ kind: 'first_try', goal: 3, unit: 'tareas' });
    expect(r.current.prizeInput).toBeUndefined();
    expect(r.kids.find((k: any) => k.id === F.ids.lucia)).toMatchObject({ value: 1, goal: 3, counts: true });
    // Sin clasificación, cada hijo solo ve lo suyo.
    await pool().query('UPDATE families SET leaderboard_enabled = false WHERE id = $1', [F.ids.family]);
    expect((await F.luciaC.get('/api/challenge')).body.kids.map((k: any) => k.id)).toEqual([F.ids.lucia]);
    expect((await F.mama.req('DELETE', '/api/challenge/current')).status).toBe(200);
    expect((await F.luciaC.get('/api/challenge')).body.current).toBeNull();
  });

  it('un hijo no puede crear retos', async () => {
    expect((await F.luciaC.put('/api/challenge', { week: 'current', kind: 'streak', goal: 3, prize: null })).status).toBe(403);
  });

  it('sin clasificación no hay vitrina', async () => {
    await pool().query(`INSERT INTO user_badges(user_id, badge) VALUES ($1,'tasks_100'), ($1,'tasks_10')`, [F.ids.hugo]);
    const on = (await F.luciaC.get('/api/badges/showcase')).body;
    expect(on.enabled).toBe(true);
    expect(on.siblings.find((s: any) => s.id === F.ids.hugo)).toMatchObject({ oro: 1, bronce: 1, plata: 0, wins: 0 });
    expect((await F.mama.get('/api/dashboard')).body.kids.find((k: any) => k.id === F.ids.hugo).badges).toEqual({ total: 2, oro: 1 });
    await pool().query('UPDATE families SET leaderboard_enabled = false WHERE id = $1', [F.ids.family]);
    expect((await F.luciaC.get('/api/badges/showcase')).body).toEqual({ enabled: false, siblings: [], myWins: 0 });
    await F.mama.put('/api/challenge', { week: 'current', kind: 'streak', goal: 3, prize: null });
    expect((await F.luciaC.get('/api/challenge')).body.kids.length).toBe(1);
  });
});
