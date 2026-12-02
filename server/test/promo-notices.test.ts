import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many } from '../src/lib/db.js';
import { addDays, todayIn } from '../src/lib/dates.js';
import { EVENTS } from '../src/lib/notify/events.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
const today = () => todayIn('Europe/Madrid');

beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const promos = async (u: string) =>
  (await many(getPool(), `SELECT title, link FROM notifications WHERE user_id = $1 AND kind = 'promo' ORDER BY created_at`, [u])).map((r) => r.title as string);

describe('Avisos de premios y promociones a los hijos (D78)', () => {
  it('el evento promo existe, es para hijos y va por WhatsApp por defecto', () => {
    expect(EVENTS.promo).toMatchObject({ audience: 'child', emoji: '📣', defaults: ['whatsapp'] });
  });

  it('poner premio a una chapa avisa a cada hijo una vez; repetirlo o quitarlo no avisa', async () => {
    expect((await F.mama.put('/api/badge-prizes/tasks_10', { kind: 'text', text: 'Cine el sábado' })).status).toBe(200);
    const l = await promos(F.ids.lucia);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatch(/Nuevo premio/);
    expect(l[0]).toMatch(/Cine el sábado/);
    expect(await promos(F.ids.hugo)).toHaveLength(1);
    await F.mama.put('/api/badge-prizes/tasks_10', { kind: 'text', text: 'Cine el sábado' });
    await F.mama.put('/api/badge-prizes/tasks_10', { kind: null });
    expect(await promos(F.ids.lucia)).toHaveLength(1);
    // Cambiarlo por otro sí avisa.
    await F.mama.put('/api/badge-prizes/tasks_10', { kind: 'points', points: 20 });
    expect((await promos(F.ids.lucia)).at(-1)).toMatch(/\+20 puntos extra/);
  });

  it('crear una chapa propia con premio avisa con su nombre', async () => {
    const t = (await F.mama.post('/api/tasks', { title: 'Salir al coche', recurrence: 'daily', points: 5, startDate: today(), dueTime: '08:00', assignees: [F.ids.lucia] })).body.task.id;
    const r = await F.mama.post('/api/custom-badges', { title: 'Salir a tiempo', taskId: t, rule: 'streak_ok', goal: 10, prize: { kind: 'text', text: 'Videojuego' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const l = await promos(F.ids.lucia);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatch(/Salir a tiempo/);
    expect(l[0]).toMatch(/Videojuego/);
    // Sin premio no avisa.
    await F.mama.post('/api/custom-badges', { title: 'Otra', taskId: t, rule: 'done_count', goal: 5 });
    expect(await promos(F.ids.lucia)).toHaveLength(1);
  });

  it('el reto de esta semana avisa una vez; el de la semana que viene no', async () => {
    await F.mama.put('/api/challenge', { week: 'next', kind: 'streak', goal: 3, prize: null });
    expect(await promos(F.ids.lucia)).toHaveLength(0);
    await F.mama.put('/api/challenge', { week: 'current', kind: 'first_try', goal: 3, prize: { kind: 'text', text: 'Pizza' } });
    await F.mama.put('/api/challenge', { week: 'current', kind: 'first_try', goal: 4, prize: { kind: 'text', text: 'Pizza' } });
    const l = await promos(F.ids.hugo);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatch(/Reto de la semana/);
    expect(l[0]).toMatch(/Pizza/);
  });

  it('la promoción de una tarea avisa solo a los hijos asignados', async () => {
    const r = await F.mama.post('/api/tasks', { title: 'Regar las plantas', recurrence: 'as_needed', points: 10, startDate: addDays(today(), -7), assignees: [F.ids.lucia] });
    const id = r.body.task.id;
    expect((await F.mama.post(`/api/tasks/${id}/promotion`, { percentage: 30 })).status).toBe(200);
    const l = await promos(F.ids.lucia);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatch(/Solo hoy/);
    expect(l[0]).toMatch(/Regar las plantas/);
    expect(l[0]).toMatch(/13 puntos/);
    expect(await promos(F.ids.hugo)).toHaveLength(0);
  });
});
