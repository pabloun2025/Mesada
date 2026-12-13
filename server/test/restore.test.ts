import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, one } from '../src/lib/db.js';
import { todayIn } from '../src/lib/dates.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// «Deshacer» tras archivar (P3): lo archivado vuelve tal como estaba.
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

describe('Deshacer al archivar', () => {
  it('tarea: vuelve activa y con sus apariciones de hoy', async () => {
    const t = (await F.mama.post('/api/tasks', { title: 'Poner la mesa', points: 10, recurrence: 'daily', startDate: todayIn('Europe/Madrid'), assignees: [F.ids.lucia] })).body.task;
    expect((await F.mama.del(`/api/tasks/${t.id}`)).status).toBe(200);
    expect((await F.luciaC.get('/api/instances')).body.instances.some((i: any) => i.task_id === t.id)).toBe(false);
    expect((await F.luciaC.post(`/api/tasks/${t.id}/restore`)).status).toBe(403);
    expect((await F.mama.post(`/api/tasks/${t.id}/restore`)).status).toBe(200);
    expect((await one(getPool(), 'SELECT active FROM tasks WHERE id = $1', [t.id]))!.active).toBe(true);
    expect((await F.luciaC.get('/api/instances')).body.instances.some((i: any) => i.task_id === t.id)).toBe(true);
    expect((await one(getPool(), `SELECT 1 AS x FROM audit_log WHERE action = 'task.restore' AND entity_id = $1`, [t.id]))).toBeTruthy();
  });

  it('premio, chapa, anuncio y trabajo extra vuelven a verse', async () => {
    const r = (await F.mama.post('/api/rewards', { title: 'Helado', costPoints: 60 })).body.reward;
    await F.mama.del(`/api/rewards/${r.id}`);
    expect((await F.mama.post(`/api/rewards/${r.id}/restore`)).status).toBe(200);
    expect((await F.mama.get('/api/rewards')).body.rewards.some((x: any) => x.id === r.id)).toBe(true);

    const t = (await F.mama.post('/api/tasks', { title: 'Leer', points: 10, recurrence: 'daily', startDate: todayIn('Europe/Madrid'), assignees: [F.ids.lucia], dueTime: '08:00', dueTimeWeekend: '08:00' })).body.task;
    const b = (await F.mama.post('/api/custom-badges', { title: 'Lectora', taskId: t.id, rule: 'streak_ok', goal: 5, prize: null })).body;
    expect(b.id, JSON.stringify(b)).toBeTruthy();
    const badgeId = b.id as string;
    await F.mama.del(`/api/custom-badges/${badgeId}`);
    const back = await F.mama.post(`/api/custom-badges/${badgeId}/restore`);
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.badges.some((x: any) => x.id === badgeId)).toBe(true);

    const a = (await F.mama.post('/api/announcements', { emoji: '🎬', title: 'Si leéis 4 libros, vamos al cine', body: 'Apuntadlos en la nevera', recipients: 'all', days: 7 })).body.announcement;
    await F.mama.del(`/api/announcements/${a.id}`);
    expect((await F.mama.post(`/api/announcements/${a.id}/restore`)).status).toBe(200);
    expect((await F.mama.get('/api/announcements')).body.announcements.some((x: any) => x.id === a.id)).toBe(true);

    const e = (await F.mama.post('/api/extras', { title: 'Quitar hierbajos', points: 30 })).body;
    const extraId = e.id as string;
    await F.mama.del(`/api/extras/${extraId}`);
    expect((await F.mama.post(`/api/extras/${extraId}/restore`)).status).toBe(200);
    expect((await one(getPool(), 'SELECT active FROM tasks WHERE id = $1', [extraId]))!.active).toBe(true);
  });

  it('no se puede recuperar lo de otra familia', async () => {
    const { config } = await import('../src/lib/config.js');
    config.allowRegistration = true;
    const G = await createFamily(app, 'g');
    config.allowRegistration = false;
    const r = (await G.mama.post('/api/rewards', { title: 'Peli', costPoints: 10 })).body.reward;
    await G.mama.del(`/api/rewards/${r.id}`);
    expect((await F.mama.post(`/api/rewards/${r.id}/restore`)).status).toBe(404);
  });
});
