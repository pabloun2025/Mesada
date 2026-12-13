import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many } from '../src/lib/db.js';
import { addDays, todayIn } from '../src/lib/dates.js';
import { ensureInstances } from '../src/lib/instances.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// P4 · Turnos «a quien hace más que no la hace»: el turno se decide cada día según quién la hizo antes.
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const today = () => todayIn('Europe/Madrid');
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const rows = (taskId: string) => many<{ assignee_id: string; due_date: string; status: string }>(getPool(),
  `SELECT assignee_id, to_char(due_date, 'YYYY-MM-DD') AS due_date, status FROM task_instances WHERE task_id = $1 ORDER BY due_date, created_at`, [taskId]);

/** Simula que alguien la hizo (aprobada) un día pasado. */
const doneOn = (taskId: string, userId: string, day: string) => getPool().query(
  `INSERT INTO task_instances(task_id, family_id, assignee_id, due_date, points, status, completed_by, completed_at)
   VALUES ($1, $2, $3, $4, 10, 'approved', $3, ($4::date + time '18:00') AT TIME ZONE 'Europe/Madrid')`, [taskId, F.ids.family, userId, day]);

async function fairTask() {
  const r = await F.mama.post('/api/tasks', { title: 'Sacar la basura', points: 10, recurrence: 'daily', startDate: today(), assignmentMode: 'rotation', rotationFair: true, assignees: [F.ids.lucia, F.ids.hugo] });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.task.rotation_fair).toBe(true);
  return r.body.task as { id: string };
}

describe('Turnos según quién la hizo la última vez', () => {
  it('solo crea la de hoy y, si nadie la ha hecho, empieza por el primero', async () => {
    const t = await fairTask();
    expect(await rows(t.id)).toEqual([{ assignee_id: F.ids.lucia, due_date: today(), status: 'pending' }]);
  });

  it('le toca a quien hace más tiempo que no la hace', async () => {
    const t = await fairTask();
    await getPool().query('DELETE FROM task_instances WHERE task_id = $1', [t.id]);
    await doneOn(t.id, F.ids.hugo, addDays(today(), -2));
    await doneOn(t.id, F.ids.lucia, addDays(today(), -1));
    await ensureInstances(getPool(), F.ids.family);
    const mine = (await rows(t.id)).filter((r) => r.due_date === today());
    expect(mine).toEqual([{ assignee_id: F.ids.hugo, due_date: today(), status: 'pending' }]);
  });

  it('quien nunca la ha hecho va antes que quien ya la hizo', async () => {
    const t = await fairTask();
    await getPool().query('DELETE FROM task_instances WHERE task_id = $1', [t.id]);
    await doneOn(t.id, F.ids.lucia, addDays(today(), -5));
    await ensureInstances(getPool(), F.ids.family);
    expect((await rows(t.id)).find((r) => r.due_date === today())?.assignee_id).toBe(F.ids.hugo);
  });

  it('el turno de hoy no cambia aunque alguien la haga durante el día', async () => {
    const t = await fairTask();
    const inst = (await F.luciaC.get('/api/instances')).body.instances.find((i: any) => i.task_id === t.id);
    expect((await F.luciaC.post(`/api/instances/${inst.id}/complete`, {})).status).toBe(200);
    await ensureInstances(getPool(), F.ids.family);
    expect((await rows(t.id)).filter((r) => r.due_date === today())).toHaveLength(1);
  });

  it('sin la opción, la rotación sigue siendo por orden y crea los días siguientes', async () => {
    const r = await F.mama.post('/api/tasks', { title: 'Poner la mesa', points: 10, recurrence: 'daily', startDate: today(), assignmentMode: 'rotation', assignees: [F.ids.lucia, F.ids.hugo] });
    expect(r.body.task.rotation_fair).toBe(false);
    expect((await rows(r.body.task.id)).length).toBeGreaterThan(5);
  });
});
