import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many, one, tx } from '../src/lib/db.js';
import { todayIn } from '../src/lib/dates.js';
import { addScreen } from '../src/lib/screen.js';
import { EXPORTED_TABLES } from '../src/lib/privacy.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// «Primero las tareas» (D77): un descanso que dura hasta que el hijo hace unas tareas.
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const TZ = 'Europe/Madrid';
const pool = () => getPool();
const today = () => todayIn(TZ);

beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const L = () => F.ids.lucia;
const give = (minutes: number) => tx((db) => addScreen(db, { familyId: F.ids.family, userId: L(), delta: minutes, kind: 'bonus', note: 'test' }));
const titles = async (u: string) => (await many(pool(), 'SELECT title, body FROM notifications WHERE user_id = $1', [u])).map((r) => `${r.title} ${r.body}`);
const state = async () => (await F.luciaC.get(`/api/screen/${L()}/state`)).body;
const mkTask = async (title: string, requiresApproval = true) => {
  const r = await F.mama.post('/api/tasks', { title, points: 10, recurrence: 'once', startDate: today(), assignees: [L()], requiresApproval });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.task.id as string;
};
const instOf = async (taskId: string) => (await one<{ id: string }>(pool(), 'SELECT id FROM task_instances WHERE task_id = $1 AND assignee_id = $2', [taskId, L()]))!.id;
const lock = (body: Record<string, unknown>) => F.mama.post('/api/screen/blocks', { userId: L(), kind: 'tasks', ...body });
const blockRow = (id: string) => one<{ status: string; lifted_by: string | null }>(pool(), 'SELECT status, lifted_by FROM screen_blocks WHERE id = $1', [id]);

describe('Primero las tareas (D77)', () => {
  it('con una tarea existente y otra nueva, el hijo no puede empezar (409 tasks)', async () => {
    await give(60);
    const cama = await mkTask('Hacer la cama');
    const r = await lock({ taskIds: [cama], newTasks: [{ title: 'Recoger los legos' }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.label).toBe('Primero las tareas');
    const nueva = await one<{ points: number; due_time: string | null; recurrence: string }>(pool(), `SELECT points, due_time, recurrence FROM tasks WHERE title = 'Recoger los legos'`);
    expect(nueva).toEqual({ points: 0, due_time: null, recurrence: 'once' });
    const s = await F.luciaC.post('/api/screen/sessions', { minutes: 15 });
    expect(s.status).toBe(409);
    expect(s.body.error).toBe('tasks');
    const st = await state();
    expect(st.reason_code).toBe('tasks');
    expect(st.reason).toContain('te faltan 2');
    expect(st.blocks[0]).toMatchObject({ kind: 'tasks', ends_on: null, blocked_now: true, missing: 2 });
    expect(st.blocks[0].tasks.map((t: any) => t.title)).toEqual(['Hacer la cama', 'Recoger los legos']);
    expect(await titles(L())).toEqual(expect.arrayContaining([expect.stringContaining('Primero las tareas')]));
  });

  it('marcar una tarea sin aprobación la cuenta; con aprobación queda en espera hasta aprobarla', async () => {
    const basura = await mkTask('Sacar la basura', false);
    const cama = await mkTask('Hacer la cama', true);
    const r = await lock({ taskIds: [basura, cama] });
    expect((await F.luciaC.post(`/api/instances/${await instOf(basura)}/complete`)).status).toBe(200);
    expect((await F.luciaC.post(`/api/instances/${await instOf(cama)}/complete`)).status).toBe(200);
    const st = await state();
    expect(st.blocks[0].tasks.map((t: any) => t.state)).toEqual(['done', 'waiting']);
    expect(st.blocks[0].missing).toBe(1);
    expect((await blockRow(r.body.id))!.status).toBe('active');
  });

  it('al cumplir todas se termina solo y avisa al hijo y a los adultos', async () => {
    await give(60);
    const cama = await mkTask('Hacer la cama');
    const r = await lock({ taskIds: [cama] });
    const id = await instOf(cama);
    await F.luciaC.post(`/api/instances/${id}/complete`);
    expect((await F.mama.post(`/api/instances/${id}/review`, { action: 'approve' })).status).toBe(200);
    expect(await blockRow(r.body.id)).toEqual({ status: 'lifted', lifted_by: null });
    expect(await titles(L())).toEqual(expect.arrayContaining([expect.stringContaining('Pantallas libres')]));
    expect(await titles(F.ids.mama)).toEqual(expect.arrayContaining([expect.stringContaining('Lucía')]));
    expect((await F.luciaC.post('/api/screen/sessions', { minutes: 10 })).status).toBe(200);
  });

  it('si la tarea no pide aprobación, se abre en el momento de marcarla', async () => {
    const basura = await mkTask('Sacar la basura', false);
    const r = await lock({ taskIds: [basura] });
    expect((await F.luciaC.post(`/api/instances/${await instOf(basura)}/complete`)).status).toBe(200);
    expect(await blockRow(r.body.id)).toEqual({ status: 'lifted', lifted_by: null });
  });

  it('rechazar antes del cierre: sigue cerrado', async () => {
    const cama = await mkTask('Hacer la cama');
    const r = await lock({ taskIds: [cama] });
    const id = await instOf(cama);
    await F.luciaC.post(`/api/instances/${id}/complete`);
    expect((await F.mama.post(`/api/instances/${id}/review`, { action: 'reject', note: 'Está sin hacer' })).status).toBe(200);
    expect((await blockRow(r.body.id))!.status).toBe('active');
    expect((await state()).blocks[0].tasks[0].state).toBe('todo');
  });

  it('«No aplica» cuenta como hecha', async () => {
    const cama = await mkTask('Hacer la cama');
    const r = await lock({ taskIds: [cama] });
    expect((await F.mama.post(`/api/instances/${await instOf(cama)}/skip`, { skip: true })).status).toBe(200);
    expect((await blockRow(r.body.id))!.status).toBe('lifted');
  });

  it('archivar la única tarea termina el descanso', async () => {
    const cama = await mkTask('Hacer la cama');
    const r = await lock({ taskIds: [cama] });
    expect((await F.mama.del(`/api/tasks/${cama}`)).status).toBe(200);
    await state();
    expect((await blockRow(r.body.id))!.status).toBe('lifted');
  });

  it('si está usando la pantalla, se para y se cobra lo usado', async () => {
    await give(60);
    const s = (await F.luciaC.post('/api/screen/sessions', { minutes: 30 })).body.session;
    await lock({ newTasks: [{ title: 'Recoger la habitación', points: 5 }] });
    expect(await one(pool(), 'SELECT status, end_reason FROM screen_sessions WHERE id = $1', [s.id])).toEqual({ status: 'finished', end_reason: 'blocked' });
    expect((await one<{ points: number }>(pool(), `SELECT points FROM tasks WHERE title = 'Recoger la habitación'`))!.points).toBe(5);
  });

  it('solo uno abierto por hijo, entre 1 y 8 tareas, y solo lo ponen los adultos', async () => {
    const cama = await mkTask('Hacer la cama');
    expect((await lock({ taskIds: [cama] })).status).toBe(200);
    const dup = await lock({ taskIds: [cama] });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('already_open');
    expect((await lock({ taskIds: [] })).status).toBe(400);
    expect((await lock({ newTasks: Array.from({ length: 9 }, (_, i) => ({ title: `T${i}` })) })).status).toBe(400);
    expect((await F.luciaC.post('/api/screen/blocks', { userId: L(), kind: 'tasks', taskIds: [cama] })).status).toBe(403);
  });

  it('una tarea de otro hijo no vale', async () => {
    const r = await F.mama.post('/api/tasks', { title: 'De Hugo', points: 10, recurrence: 'once', startDate: today(), assignees: [F.ids.hugo] });
    expect((await lock({ taskIds: [r.body.task.id] })).status).toBe(400);
  });

  it('«Repetir el anterior» devuelve las tareas activas del último', async () => {
    const cama = await mkTask('Hacer la cama');
    const basura = await mkTask('Sacar la basura');
    const r = await lock({ taskIds: [cama, basura] });
    await F.mama.post(`/api/screen/blocks/${r.body.id}/lift`);
    await F.mama.del(`/api/tasks/${basura}`);
    expect((await F.mama.get(`/api/screen/blocks/last-tasks/${L()}`)).body).toEqual({ taskIds: [cama] });
  });

  it('el panel del adulto resume cuántas lleva (1 de 2)', async () => {
    const cama = await mkTask('Hacer la cama', false);
    await lock({ taskIds: [cama], newTasks: [{ title: 'Recoger los legos' }] });
    await F.luciaC.post(`/api/instances/${await instOf(cama)}/complete`);
    const kid = (await F.mama.get('/api/dashboard')).body.kids.find((k: any) => k.id === L());
    expect(kid.taskBlock).toEqual({ done: 1, total: 2 });
    const hugo = (await F.mama.get('/api/dashboard')).body.kids.find((k: any) => k.id === F.ids.hugo);
    expect(hugo.taskBlock).toBeNull();
  });

  it('la descarga de datos incluye las tareas de los descansos', () => {
    expect(EXPORTED_TABLES).toContain('screen_block_tasks');
  });
});
