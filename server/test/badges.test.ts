import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many, one } from '../src/lib/db.js';
import { addDays, startOfWeek, todayIn } from '../src/lib/dates.js';
import { zonedToUtc } from '../src/lib/notify/time.js';
import { badgeStats, evaluateBadges } from '../src/lib/gamification.js';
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

async function mkTask(over: Record<string, unknown> = {}) {
  const r = await F.mama.post('/api/tasks', { title: 'Salir de casa a tiempo', points: 10, recurrence: 'daily', startDate: today(), assignees: [F.ids.lucia], dueTime: '08:00', dueTimeWeekend: '08:00', ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.task.id as string;
}

/** Una instancia ya aprobada de hace `daysAgo` días (como si se hubiera hecho ese día). */
async function doneOn(taskId: string, daysAgo: number, o: { onTime?: boolean | null; returned?: boolean } = {}) {
  const d = addDays(today(), -daysAgo);
  const at = zonedToUtc(d, o.onTime === false ? '09:00' : '07:30', TZ);
  await pool().query(
    `INSERT INTO task_instances(task_id, family_id, assignee_id, due_date, points, status, completed_by, completed_at, on_time, returned_at, review_outcome)
     VALUES ($1, $2, $3, $4, 10, 'approved', $3, $5, $6, $7, 'approved')`,
    [taskId, F.ids.family, F.ids.lucia, d, at, o.onTime === undefined ? true : o.onTime, o.returned ? at : null],
  );
}

const badges = async (u: string) => (await many(pool(), 'SELECT badge FROM user_badges WHERE user_id = $1', [u])).map((r) => r.badge as string);
const evalLucia = () => evaluateBadges(pool(), F.ids.lucia, today(), TZ, 0);
const stats = () => badgeStats(pool(), F.ids.lucia, today(), TZ, 0);

describe('Chapas con grados (D76)', () => {
  it('5 tareas a tiempo seguidas dan la chapa de bronce en Puntualidad y una tarde reinicia la cuenta', async () => {
    const t = await mkTask();
    for (let d = 10; d >= 6; d--) await doneOn(t, d);
    await evalLucia();
    expect(await badges(F.ids.lucia)).toContain('ontime_5');
    expect((await stats()).ontimeRun).toBe(5);
    const n = await many(pool(), `SELECT title FROM notifications WHERE user_id = $1 AND title LIKE '🏅%'`, [F.ids.lucia]);
    expect(n.map((x) => x.title)).toContain('🏅 Chapa de bronce en Puntualidad.');
    await doneOn(t, 5, { onTime: false });
    expect((await stats()).ontimeRun).toBe(0);
    await evalLucia();
    expect(await badges(F.ids.lucia)).toContain('ontime_5'); // ganada no se pierde (salvo D55)
    // Las de comprobar (on_time nulo) ni suman ni reinician.
    await doneOn(t, 4);
    await doneOn(t, 3, { onTime: null });
    expect((await stats()).ontimeRun).toBe(1);
  });

  it('aprobada tras devolverla no cuenta para A la primera', async () => {
    const t = await mkTask();
    await doneOn(t, 2);
    expect((await stats()).firstTry).toBe(1);
    await doneOn(t, 1, { returned: true });
    expect((await stats()).firstTry).toBe(1);
  });

  it('semana perfecta: solo las semanas cerradas con todo aprobado', async () => {
    const t = await mkTask({ dueTime: undefined, dueTimeWeekend: undefined });
    // Semana cerrada de hace 14–20 días con todo hecho.
    const w2 = startOfWeek(addDays(today(), -14));
    const daysAgo = (d: string) => Math.round((Date.parse(`${today()}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 864e5);
    for (let i = 0; i < 7; i++) await doneOn(t, daysAgo(addDays(w2, i)), { onTime: null });
    expect((await stats()).perfectWeeks).toBe(1);
    // Una tarea vencida esa semana la rompe.
    await pool().query(`INSERT INTO task_instances(task_id, family_id, assignee_id, due_date, points, status, repeat_no) VALUES ($1,$2,$3,$4,5,'expired',2)`, [t, F.ids.family, F.ids.lucia, w2]);
    expect((await stats()).perfectWeeks).toBe(1); // las repeticiones no cuentan
    const t2 = await mkTask({ title: 'Otra', dueTime: undefined, dueTimeWeekend: undefined });
    await pool().query(`INSERT INTO task_instances(task_id, family_id, assignee_id, due_date, points, status) VALUES ($1,$2,$3,$4,5,'expired')`, [t2, F.ids.family, F.ids.lucia, w2]);
    expect((await stats()).perfectWeeks).toBe(0);
    // «No aplica» es neutro.
    await pool().query(`UPDATE task_instances SET status = 'skipped' WHERE task_id = $1 AND due_date = $2`, [t2, w2]);
    expect((await stats()).perfectWeeks).toBe(1);
  });

  it('progreso: cada chapa trae familia, grado, umbral y valor', async () => {
    const t = await mkTask();
    await doneOn(t, 1);
    const b = (await F.luciaC.get(`/api/progress/${F.ids.lucia}`)).body.badges as any[];
    expect(b.find((x) => x.key === 'ontime_15')).toMatchObject({ family: 'puntualidad', tier: 'plata', threshold: 15, unit: 'tareas a tiempo', value: 1, prize: null });
    expect(new Set(b.map((x) => x.key)).size).toBe(b.length);
    expect(b.find((x) => x.key === 'first_task')).toMatchObject({ tier: null, threshold: 1 });
  });

  it('las claves antiguas siguen valiendo', async () => {
    await pool().query(`INSERT INTO user_badges(user_id, badge) VALUES ($1, 'weekly_goal')`, [F.ids.lucia]);
    const b = (await F.luciaC.get(`/api/progress/${F.ids.lucia}`)).body.badges as any[];
    const wg = b.find((x) => x.key === 'weekly_goal');
    expect(wg.awardedAt).not.toBeNull();
    expect(wg).toMatchObject({ family: 'objetivo', tier: 'bronce' });
  });
});

describe('Premios de las chapas (D76)', () => {
  const pts = async () => (await one(pool(), 'SELECT COALESCE(SUM(delta),0)::int AS b FROM points_ledger WHERE user_id=$1', [F.ids.lucia]))!.b as number;
  const mins = async () => (await one(pool(), 'SELECT COALESCE(SUM(delta),0)::int AS b FROM screen_ledger WHERE user_id=$1', [F.ids.lucia]))!.b as number;
  const titles = async (u: string) => (await many(pool(), 'SELECT title FROM notifications WHERE user_id = $1', [u])).map((r) => r.title as string);
  const instOf = async (taskId: string) => (await F.luciaC.get('/api/instances')).body.instances.find((i: any) => i.task_id === taskId).id as string;

  it('premio de puntos en la chapa: se abona al ganarla y el aviso lo dice', async () => {
    expect((await F.mama.put('/api/badge-prizes/first_task', { kind: 'points', points: 15 })).status).toBe(200);
    const t = await mkTask({ requiresApproval: false, dueTime: undefined, dueTimeWeekend: undefined });
    expect((await F.luciaC.post(`/api/instances/${await instOf(t)}/complete`)).status).toBe(200);
    expect(await pts()).toBe(25);
    expect(await titles(F.ids.lucia)).toContain('🏅 Chapa Primera tarea. Premio: +15 puntos extra.');
    const prog = (await F.luciaC.get(`/api/progress/${F.ids.lucia}`)).body.badges as any[];
    expect(prog.find((b) => b.key === 'first_task').prize).toEqual({ kind: 'points', label: '+15 puntos extra' });
    const cat = (await F.mama.get('/api/badge-prizes')).body.catalog as any[];
    expect(cat.find((b) => b.key === 'tasks_50')).toMatchObject({ family: 'constancia', tier: 'plata', name: 'Chapa de plata en Constancia', prize: null });
    expect(cat.find((b) => b.key === 'first_task').prize).toMatchObject({ kind: 'points', points: 15 });
  });

  it('premio de texto: sale en Validar como por cumplir', async () => {
    await F.mama.put('/api/badge-prizes/tasks_10', { kind: 'text', text: 'Cine el sábado' });
    const t = await mkTask();
    for (let d = 10; d >= 1; d--) await doneOn(t, d);
    await evalLucia();
    const g = (await F.mama.get('/api/bonus-grants')).body.grants as any[];
    expect(g).toEqual(expect.arrayContaining([expect.objectContaining({ task_title: 'Chapa de bronce en Constancia', kind: 'text', source: 'badge', label: 'Cine el sábado' })]));
    expect(await titles(F.ids.mama)).toContain('🏅 Lucía ha ganado la chapa de bronce en Constancia. Premio por cumplir: Cine el sábado.');
    expect(await titles(F.ids.lucia)).toContain('🏅 Chapa de bronce en Constancia. Premio: Cine el sábado.');
  });

  it('retirar chapa con premio', async () => {
    await F.mama.put('/api/badge-prizes/first_task', { kind: 'screen', minutes: 20 });
    const t = await mkTask({ requiresApproval: false, dueTime: undefined, dueTimeWeekend: undefined });
    const id = await instOf(t);
    await F.luciaC.post(`/api/instances/${id}/complete`);
    expect(await mins()).toBe(20);
    expect((await F.luciaC.post(`/api/instances/${id}/unmark`)).status).toBe(200);
    expect(await mins()).toBe(0);
    const g = await one(pool(), `SELECT voided_at FROM bonus_grants WHERE user_id = $1 AND badge = 'first_task'`, [F.ids.lucia]);
    expect(g!.voided_at).not.toBeNull();
    expect(await titles(F.ids.lucia)).toContain('↩️ Se ha retirado la chapa Primera tarea porque se desmarcó la tarea «Salir de casa a tiempo».');
    await F.luciaC.post(`/api/instances/${id}/complete`);
    expect(await mins()).toBe(20);
    expect((await many(pool(), `SELECT 1 FROM bonus_grants WHERE user_id = $1 AND badge = 'first_task' AND voided_at IS NULL`, [F.ids.lucia])).length).toBe(1);
  });

  it('cambiar premio no toca lo concedido', async () => {
    await F.mama.put('/api/badge-prizes/first_task', { kind: 'points', points: 15 });
    const t = await mkTask({ requiresApproval: false, dueTime: undefined, dueTimeWeekend: undefined });
    await F.luciaC.post(`/api/instances/${await instOf(t)}/complete`);
    await F.mama.put('/api/badge-prizes/first_task', { kind: 'points', points: 99 });
    const g = await one(pool(), `SELECT label, points FROM bonus_grants WHERE user_id = $1 AND badge = 'first_task'`, [F.ids.lucia]);
    expect(g).toEqual({ label: '+15 puntos extra', points: 15 });
    expect((await F.mama.get('/api/badge-prizes')).body.prizes.first_task).toMatchObject({ kind: 'points', points: 99 });
    expect((await F.mama.put('/api/badge-prizes/first_task', { kind: null })).body.prizes.first_task).toBeUndefined();
  });

  it('un hijo no puede poner premios', async () => {
    expect((await F.luciaC.put('/api/badge-prizes/first_task', { kind: 'points', points: 15 })).status).toBe(403);
    const r = await F.mama.put('/api/badge-prizes/no_existe', { kind: 'points', points: 15 });
    expect(r.status).toBe(400);
    expect(r.body.code ?? r.body.error).toBe('unknown_badge');
  });
});
