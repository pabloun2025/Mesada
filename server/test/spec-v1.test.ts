import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many, one } from '../src/lib/db.js';
import { addDays, todayIn } from '../src/lib/dates.js';
import { runFixedAllowances } from '../src/lib/fixed-allowance.js';
import { ensureInstances } from '../src/lib/instances.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// F · Lo que faltaba de la especificación v1.0 y encaja con un solo saldo: categorías, reasignar y mesada fija o mixta.
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const today = () => todayIn('Europe/Madrid');
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const money = async (userId: string) => (await one<{ c: number }>(getPool(), `SELECT COALESCE(SUM(delta_cents),0)::int AS c FROM money_ledger WHERE user_id = $1 AND account = 'available'`, [userId]))!.c;
/** Mediodía en Madrid de un día dado (YYYY-MM-DD). */
const noon = (d: string) => new Date(`${d}T11:00:00Z`);
const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));

describe('Categorías de tareas', () => {
  it('guarda la categoría elegida y rechaza las que no existen', async () => {
    const r = await F.mama.post('/api/tasks', { title: 'Fregar', points: 10, recurrence: 'daily', startDate: today(), assignees: [F.ids.lucia], category: 'cocina' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.task.category).toBe('cocina');
    const list = (await F.mama.get('/api/tasks')).body.tasks;
    expect(list.find((t: any) => t.id === r.body.task.id).category).toBe('cocina');
    expect((await F.mama.post('/api/tasks', { title: 'X', points: 10, recurrence: 'daily', startDate: today(), assignees: [F.ids.lucia], category: 'nada' })).status).toBe(400);
    // Sin categoría sigue valiendo.
    const sin = await F.mama.post('/api/tasks', { title: 'Y', points: 10, recurrence: 'daily', startDate: today(), assignees: [F.ids.lucia] });
    expect(sin.body.task.category).toBeNull();
  });
});

describe('Reasignar una tarea de un día', () => {
  async function todayInstance() {
    const t = (await F.mama.post('/api/tasks', { title: 'Poner la mesa', points: 10, recurrence: 'daily', startDate: today(), assignees: [F.ids.lucia] })).body.task;
    const i = (await F.mama.get(`/api/instances?from=${today()}&to=${today()}`)).body.instances.find((x: any) => x.task_id === t.id);
    return { task: t, inst: i };
  }

  it('el adulto pasa la de hoy de Lucía a Hugo, y a Hugo le llega el aviso', async () => {
    const { inst } = await todayInstance();
    const r = await F.mama.post(`/api/instances/${inst.id}/assign`, { userId: F.ids.hugo });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await one(getPool(), 'SELECT assignee_id FROM task_instances WHERE id = $1', [inst.id])).assignee_id).toBe(F.ids.hugo);
    expect(await many(getPool(), `SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'task_assigned'`, [F.ids.hugo])).toHaveLength(1);
    expect((await F.hugoC.get('/api/instances')).body.instances.some((x: any) => x.id === inst.id)).toBe(true);
  });

  it('al regenerar las ocurrencias, la de Lucía no vuelve a aparecer', async () => {
    const { task, inst } = await todayInstance();
    await F.mama.post(`/api/instances/${inst.id}/assign`, { userId: F.ids.hugo });
    await ensureInstances(getPool(), F.ids.family);
    // Editar la tarea regenera las futuras: la reasignada se conserva.
    await F.mama.patch(`/api/tasks/${task.id}`, { points: 12 });
    const rows = await many(getPool(), 'SELECT assignee_id FROM task_instances WHERE task_id = $1 AND due_date = $2', [task.id, today()]);
    expect(rows.map((x: any) => x.assignee_id)).toEqual([F.ids.hugo]);
  });

  it('un hijo no puede, ni se pasa a un adulto, ni una ya hecha', async () => {
    const { inst } = await todayInstance();
    expect((await F.luciaC.post(`/api/instances/${inst.id}/assign`, { userId: F.ids.hugo })).status).toBe(403);
    expect((await F.mama.post(`/api/instances/${inst.id}/assign`, { userId: F.ids.papa })).status).toBe(400);
    await getPool().query(`UPDATE task_instances SET status = 'approved' WHERE id = $1`, [inst.id]);
    expect((await F.mama.post(`/api/instances/${inst.id}/assign`, { userId: F.ids.hugo })).status).toBe(409);
  });

  it('si el otro ya tiene esa tarea ese día, avisa en vez de duplicar', async () => {
    const t = (await F.mama.post('/api/tasks', { title: 'Recoger', points: 10, recurrence: 'daily', startDate: today(), assignees: [F.ids.lucia, F.ids.hugo] })).body.task;
    const mine = (await F.mama.get(`/api/instances?from=${today()}&to=${today()}`)).body.instances.filter((x: any) => x.task_id === t.id);
    const lucia = mine.find((x: any) => x.assignee_id === F.ids.lucia);
    const r = await F.mama.post(`/api/instances/${lucia.id}/assign`, { userId: F.ids.hugo });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('already_assigned');
  });
});

describe('Mesada fija o mixta', () => {
  it('ingresa la cantidad fija una vez por semana, desde la semana siguiente a ponerla', async () => {
    const r = await F.mama.patch(`/api/members/${F.ids.lucia}`, { fixedWeeklyCents: 500 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const fam = (await F.mama.get('/api/family')).body;
    expect(fam.members.find((m: any) => m.id === F.ids.lucia).fixed_weekly_cents).toBe(500);
    const before = await money(F.ids.lucia);
    const thisMonday = mondayOf(today());
    // La semana en que se pone no se paga (salvo que se ponga el lunes): empieza el lunes siguiente.
    await getPool().query('UPDATE users SET fixed_weekly_since = $2 WHERE id = $1', [F.ids.lucia, addDays(thisMonday, 1)]);
    await runFixedAllowances(noon(addDays(thisMonday, 2)));
    expect(await money(F.ids.lucia)).toBe(before);
    const next = addDays(thisMonday, 7);
    expect(await runFixedAllowances(noon(next))).toBe(1);
    expect(await money(F.ids.lucia)).toBe(before + 500);
    // Repetir en la misma semana no paga dos veces.
    expect(await runFixedAllowances(noon(addDays(next, 3)))).toBe(0);
    expect(await money(F.ids.lucia)).toBe(before + 500);
    expect(await runFixedAllowances(noon(addDays(next, 7)))).toBe(1);
    expect(await money(F.ids.lucia)).toBe(before + 1000);
    // Hugo no tiene mesada fija: nada.
    expect(await money(F.ids.hugo)).toBe(0);
    const row = await one(getPool(), `SELECT kind, note FROM money_ledger WHERE user_id = $1 AND kind = 'allowance' LIMIT 1`, [F.ids.lucia]);
    expect(row.note).toBe('Mesada fija de la semana');
  });

  it('solo para hijos, entre 0 y 1000 €, y en 0 deja de pagar', async () => {
    expect((await F.mama.patch(`/api/members/${F.ids.papa}`, { fixedWeeklyCents: 500 })).status).toBe(400);
    expect((await F.mama.patch(`/api/members/${F.ids.lucia}`, { fixedWeeklyCents: -1 })).status).toBe(400);
    expect((await F.mama.patch(`/api/members/${F.ids.lucia}`, { fixedWeeklyCents: 100_001 })).status).toBe(400);
    expect((await F.luciaC.patch(`/api/members/${F.ids.lucia}`, { fixedWeeklyCents: 900 })).status).toBe(403);
    await F.mama.patch(`/api/members/${F.ids.lucia}`, { fixedWeeklyCents: 500 });
    await F.mama.patch(`/api/members/${F.ids.lucia}`, { fixedWeeklyCents: 0 });
    expect(await runFixedAllowances(noon(addDays(mondayOf(today()), 14)))).toBe(0);
  });
});
