import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, one } from '../src/lib/db.js';
import { addDays, todayIn } from '../src/lib/dates.js';
import { computeStreak } from '../src/lib/gamification.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const today = () => todayIn('Europe/Madrid');

beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

async function mk(over: Record<string, unknown> = {}) {
  const r = await F.mama.post('/api/tasks', { title: 'Salir a tiempo', points: 20, recurrence: 'daily', startDate: today(), assignees: [F.ids.lucia], ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.task;
}
const instOf = async (taskId: string, date = today()) => (await one<any>(getPool(), 'SELECT * FROM task_instances WHERE task_id = $1 AND due_date = $2', [taskId, date]))!;
const pts = async (u: string) => (await one<{ b: number }>(getPool(), 'SELECT COALESCE(SUM(delta),0)::int AS b FROM points_ledger WHERE user_id=$1', [u]))!.b;
const screen = async (u: string) => (await F.mama.get(`/api/screen/${u}`)).body.balance as number;

describe('«No aplica»', () => {
  it('en una de comprobación: no suma ni resta, y deshace lo anterior', async () => {
    const t = await mk({ checkMode: true, penaltyMinutes: 15, successMinutes: 15, points: 20 });
    const inst = await instOf(t.id);
    await F.mama.post('/api/screen/adjust', { userId: F.ids.lucia, delta: 40, note: 'Base' });
    const r = await F.mama.post(`/api/instances/${inst.id}/check`, { notApplicable: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'skipped', na: true, duplicate: false });
    expect(await screen(F.ids.lucia)).toBe(40);
    expect(await pts(F.ids.lucia)).toBe(0);
    expect((await F.mama.post(`/api/instances/${inst.id}/check`, { notApplicable: true })).body.duplicate).toBe(true);
    // Cumplida y luego «No aplica»: se devuelven puntos y minutos.
    await F.mama.post(`/api/instances/${inst.id}/check`, { met: true });
    expect(await pts(F.ids.lucia)).toBe(20);
    expect(await screen(F.ids.lucia)).toBe(55);
    await F.mama.post(`/api/instances/${inst.id}/check`, { notApplicable: true });
    expect(await pts(F.ids.lucia)).toBe(0);
    expect(await screen(F.ids.lucia)).toBe(40);
    // No cumplida y luego «No aplica»: se devuelve la penalización.
    await F.mama.post(`/api/instances/${inst.id}/check`, { met: false });
    expect(await screen(F.ids.lucia)).toBe(25);
    await F.mama.post(`/api/instances/${inst.id}/check`, { notApplicable: true });
    expect(await screen(F.ids.lucia)).toBe(40);
    const row = await instOf(t.id);
    expect(row).toMatchObject({ status: 'skipped', check_met: null, review_note: 'No aplica' });
  });

  it('en una tarea normal: se marca y se deshace; el hijo no puede', async () => {
    const t = await mk();
    const inst = await instOf(t.id);
    expect((await F.luciaC.post(`/api/instances/${inst.id}/skip`, { skip: true })).status).toBe(403);
    const r = await F.mama.post(`/api/instances/${inst.id}/skip`, { skip: true });
    expect(r.body).toMatchObject({ status: 'skipped', duplicate: false });
    // El hijo no la puede completar mientras no aplica.
    expect((await F.luciaC.post(`/api/instances/${inst.id}/complete`, {})).status).toBe(409);
    const back = await F.mama.post(`/api/instances/${inst.id}/skip`, { skip: false });
    expect(back.body).toMatchObject({ status: 'pending' });
    // Lo hecho no se puede marcar como «No aplica».
    await F.luciaC.post(`/api/instances/${inst.id}/complete`, {});
    expect((await F.mama.post(`/api/instances/${inst.id}/skip`, { skip: true })).status).toBe(409);
  });

  it('no cuenta para el día ni rompe la racha', async () => {
    const t = await mk();
    // Ayer hecha, hoy «No aplica»: el panel no la cuenta y la racha sigue.
    const y = addDays(today(), -1);
    await getPool().query(
      `INSERT INTO task_instances (family_id, task_id, assignee_id, due_date, status, points, completed_by, completed_at)
       VALUES ($1, $2, $3, $4, 'approved', 20, $3, now() - interval '1 day')`,
      [F.ids.family, t.id, F.ids.lucia, y],
    );
    await F.mama.post(`/api/instances/${(await instOf(t.id)).id}/skip`, { skip: true });
    const dash = (await F.mama.get('/api/dashboard')).body.kids.find((k: any) => k.id === F.ids.lucia);
    expect(dash.today.total).toBe(0);
    expect(await computeStreak(getPool(), F.ids.lucia, today())).toBe(1);
    // Anteayer sin hacer rompe; si se marca «No aplica», deja de romper.
    const d2 = addDays(today(), -2);
    const old = await one<{ id: string }>(getPool(),
      `INSERT INTO task_instances (family_id, task_id, assignee_id, due_date, status, points) VALUES ($1, $2, $3, $4, 'expired', 20) RETURNING id`,
      [F.ids.family, t.id, F.ids.lucia, d2]);
    const d3 = addDays(today(), -3);
    await getPool().query(
      `INSERT INTO task_instances (family_id, task_id, assignee_id, due_date, status, points, completed_by, completed_at)
       VALUES ($1, $2, $3, $4, 'approved', 20, $3, now() - interval '3 days')`,
      [F.ids.family, t.id, F.ids.lucia, d3],
    );
    expect(await computeStreak(getPool(), F.ids.lucia, today())).toBe(1);
    await F.mama.post(`/api/instances/${old!.id}/skip`, { skip: true });
    expect(await computeStreak(getPool(), F.ids.lucia, today())).toBe(2);
    // Deshacer una pasada vuelve a «vencida».
    expect((await F.mama.post(`/api/instances/${old!.id}/skip`, { skip: false })).body.status).toBe('expired');
  });
});
