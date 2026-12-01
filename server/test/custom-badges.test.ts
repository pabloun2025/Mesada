import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many, one } from '../src/lib/db.js';
import { addDays, todayIn } from '../src/lib/dates.js';
import { zonedToUtc } from '../src/lib/notify/time.js';
import { evaluateBadges } from '../src/lib/gamification.js';
import { completeInstance } from '../src/lib/task-actions.js';
import { customBadgeValue } from '../src/lib/custom-badges.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const TZ = 'Europe/Madrid';
const today = () => todayIn(TZ);
const pool = () => getPool();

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

const lucia = () => ({ id: F.ids.lucia, familyId: F.ids.family, role: 'child' as const, displayName: 'Lucía', username: 'Lucía' });

async function mkTask(over: Record<string, unknown> = {}) {
  const r = await F.mama.post('/api/tasks', { title: 'Salir de casa a tiempo', points: 10, recurrence: 'daily', startDate: today(), assignees: [F.ids.lucia], dueTime: '08:00', dueTimeWeekend: '08:00', requiresApproval: false, ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.task.id as string;
}

async function doneOn(taskId: string, daysAgo: number, onTime = true) {
  const d = addDays(today(), -daysAgo);
  await pool().query(
    `INSERT INTO task_instances(task_id, family_id, assignee_id, due_date, points, status, completed_by, completed_at, on_time)
     VALUES ($1, $2, $3, $4, 10, 'approved', $3, $5, $6)`,
    [taskId, F.ids.family, F.ids.lucia, d, zonedToUtc(d, onTime ? '07:30' : '09:00', TZ), onTime],
  );
}

async function mkBadge(taskId: string, over: Record<string, unknown> = {}) {
  const r = await F.mama.post('/api/custom-badges', { title: 'Salir a tiempo', taskId, rule: 'streak_ok', goal: 10, prize: { kind: 'text', text: 'Juego F27' }, ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as string;
}

const badges = async () => (await many(pool(), 'SELECT badge FROM user_badges WHERE user_id = $1', [F.ids.lucia])).map((r) => r.badge as string);
const titles = async (u: string) => (await many(pool(), 'SELECT title FROM notifications WHERE user_id = $1', [u])).map((r) => r.title as string);
const evalLucia = () => evaluateBadges(pool(), F.ids.lucia, today(), TZ, 0);

describe('Chapas propias (D76)', () => {
  it('10 salidas a tiempo seguidas dan el juego', async () => {
    const t = await mkTask();
    const id = await mkBadge(t);
    for (let d = 20; d >= 12; d--) await doneOn(t, d);
    await doneOn(t, 11, false);
    await evalLucia();
    expect(await badges()).not.toContain(`custom:${id}`);
    expect(await customBadgeValue(pool(), F.ids.lucia, { task_id: t, rule: 'streak_ok' })).toBe(0);
    for (let d = 10; d >= 1; d--) await doneOn(t, d);
    await evalLucia();
    expect(await badges()).toContain(`custom:${id}`);
    const g = (await F.mama.get('/api/bonus-grants')).body.grants as any[];
    expect(g).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'text', label: 'Juego F27', task_title: 'Chapa Salir a tiempo', source: 'badge' })]));
    expect(await titles(F.ids.lucia)).toContain('🏅 Chapa Salir a tiempo. Premio: Juego F27.');
    expect(await titles(F.ids.mama)).toContain('🏅 Lucía ha ganado la chapa Salir a tiempo. Premio por cumplir: Juego F27.');
    // En Mi progreso sale con su meta y su valor.
    const prog = (await F.luciaC.get(`/api/progress/${F.ids.lucia}`)).body.badges as any[];
    expect(prog.find((b) => b.key === `custom:${id}`)).toMatchObject({ family: 'custom', title: 'Salir a tiempo', threshold: 10, value: 10, unit: 'seguidas', prize: { kind: 'text', label: 'Juego F27' } });
  });

  it('una vencida rompe la cuenta y «No aplica» no', async () => {
    const t = await mkTask();
    for (let d = 6; d >= 4; d--) await doneOn(t, d);
    await pool().query(`INSERT INTO task_instances(task_id, family_id, assignee_id, due_date, points, status) VALUES ($1,$2,$3,$4,10,'skipped')`, [t, F.ids.family, F.ids.lucia, addDays(today(), -3)]);
    await doneOn(t, 2);
    expect(await customBadgeValue(pool(), F.ids.lucia, { task_id: t, rule: 'streak_ok' })).toBe(4);
    await pool().query(`INSERT INTO task_instances(task_id, family_id, assignee_id, due_date, points, status) VALUES ($1,$2,$3,$4,10,'expired')`, [t, F.ids.family, F.ids.lucia, addDays(today(), -1)]);
    expect(await customBadgeValue(pool(), F.ids.lucia, { task_id: t, rule: 'streak_ok' })).toBe(0);
    expect(await customBadgeValue(pool(), F.ids.lucia, { task_id: t, rule: 'done_count' })).toBe(4);
  });

  it('una chapa a tiempo pide tarea con hora límite (o de comprobar)', async () => {
    const t = await mkTask({ title: 'Leer', dueTime: undefined, dueTimeWeekend: undefined });
    const r = await F.mama.post('/api/custom-badges', { title: 'Lectora', taskId: t, rule: 'streak_ok', goal: 5, prize: null });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('task_without_due_time');
    expect((await F.mama.post('/api/custom-badges', { title: 'Lectora', taskId: t, rule: 'done_count', goal: 5 })).status).toBe(200);
    const c = await mkTask({ title: 'Cama hecha', dueTime: undefined, dueTimeWeekend: undefined, checkMode: true, requiresApproval: true });
    expect((await F.mama.post('/api/custom-badges', { title: 'Cama', taskId: c, rule: 'streak_ok', goal: 5 })).status).toBe(200);
  });

  it('archivar no quita lo ganado', async () => {
    const t = await mkTask();
    const id = await mkBadge(t, { goal: 2 });
    await doneOn(t, 2);
    await doneOn(t, 1);
    await evalLucia();
    expect((await F.mama.req('DELETE', `/api/custom-badges/${id}`)).status).toBe(200);
    expect(await badges()).toContain(`custom:${id}`);
    expect((await one(pool(), `SELECT voided_at FROM bonus_grants WHERE badge = $1`, [`custom:${id}`]))!.voided_at).toBeNull();
    expect((await F.mama.get('/api/custom-badges')).body.badges).toEqual([]);
    const prog = (await F.luciaC.get(`/api/progress/${F.ids.lucia}`)).body.badges as any[];
    expect(prog.find((b) => b.key === `custom:${id}`).awardedAt).not.toBeNull();
  });

  it('desmarcar la décima retira la chapa y el premio', async () => {
    const t = await mkTask();
    const id = await mkBadge(t);
    for (let d = 9; d >= 1; d--) await doneOn(t, d);
    const inst = (await F.luciaC.get('/api/instances')).body.instances.find((i: any) => i.task_id === t);
    expect(await completeInstance(lucia(), inst.id, { now: zonedToUtc(today(), '07:30', TZ) })).toMatchObject({ onTime: true });
    expect(await badges()).toContain(`custom:${id}`);
    expect((await F.luciaC.post(`/api/instances/${inst.id}/unmark`)).status).toBe(200);
    expect(await badges()).not.toContain(`custom:${id}`);
    expect((await one(pool(), `SELECT voided_at FROM bonus_grants WHERE badge = $1`, [`custom:${id}`]))!.voided_at).not.toBeNull();
    expect(await titles(F.ids.lucia)).toContain('↩️ Se ha retirado la chapa Salir a tiempo porque se desmarcó la tarea «Salir de casa a tiempo».');
  });

  it('un hijo no puede crear chapas', async () => {
    const t = await mkTask();
    expect((await F.luciaC.post('/api/custom-badges', { title: 'X', taskId: t, rule: 'done_count', goal: 3 })).status).toBe(403);
    expect((await F.luciaC.get('/api/custom-badges')).status).toBe(403);
  });
});
