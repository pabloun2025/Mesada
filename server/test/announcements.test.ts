import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, getPool, many } from '../src/lib/db.js';
import { EXPORTED_TABLES } from '../src/lib/privacy.js';
import { runCleanup } from '../src/lib/cleanup.js';
import { setSetting } from '../src/lib/settings.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;

beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const base = { emoji: '🎬', title: 'Si leéis 4 libros este mes, vamos al cine', body: 'Apuntadlos en la nevera', recipients: 'all', days: 7 };
const create = (over: Record<string, unknown> = {}) => F.mama.post('/api/announcements', { ...base, ...over });

describe('Anuncios especiales de premios (D78)', () => {
  it('el adulto crea un anuncio para todos: cada hijo lo ve en Hoy y recibe el aviso', async () => {
    const r = await create();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    for (const c of [F.luciaC, F.hugoC]) {
      const list = (await c.get('/api/announcements')).body.announcements;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ emoji: '🎬', title: base.title, body: base.body });
      expect(list[0].until).toBeTruthy();
    }
    const n = await many(getPool(), `SELECT title FROM notifications WHERE user_id = $1 AND kind = 'promo'`, [F.ids.lucia]);
    expect(n.map((x) => x.title)).toEqual([`🎬 ${base.title}`]);
  });

  it('solo lo ven los hijos elegidos', async () => {
    await create({ recipients: [F.ids.lucia] });
    expect((await F.luciaC.get('/api/announcements')).body.announcements).toHaveLength(1);
    expect((await F.hugoC.get('/api/announcements')).body.announcements).toHaveLength(0);
  });

  it('rechaza destinatarios que no son hijos de la familia', async () => {
    expect((await create({ recipients: [F.ids.papa] })).status).toBe(400);
    await setSetting('registration_open', true, F.ids.mama);
    const other = await createFamily(app, 'g');
    expect((await create({ recipients: [other.ids.lucia] })).status).toBe(400);
    expect((await create({ recipients: [] })).status).toBe(400);
  });

  it('el hijo lo descarta con «Entendido» y el adulto lo ve como visto', async () => {
    const id = (await create()).body.announcement.id;
    expect((await F.luciaC.post(`/api/announcements/${id}/dismiss`, {})).status).toBe(200);
    expect((await F.luciaC.get('/api/announcements')).body.announcements).toHaveLength(0);
    expect((await F.hugoC.get('/api/announcements')).body.announcements).toHaveLength(1);
    const adult = (await F.mama.get('/api/announcements')).body.announcements;
    expect(adult[0].recipients).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: F.ids.lucia, name: 'Lucía', seen: true }),
      expect.objectContaining({ id: F.ids.hugo, name: 'Hugo', seen: false }),
    ]));
    // Un hijo que no es destinatario no puede descartarlo.
    const solo = (await create({ recipients: [F.ids.lucia] })).body.announcement.id;
    expect((await F.hugoC.post(`/api/announcements/${solo}/dismiss`, {})).status).toBe(404);
  });

  it('retirado o caducado deja de verse', async () => {
    const a = (await create()).body.announcement.id;
    const b = (await create({ title: 'Pizza el viernes' })).body.announcement.id;
    expect((await F.mama.del(`/api/announcements/${a}`)).status).toBe(200);
    await getPool().query(`UPDATE announcements SET until = now() - interval '1 minute' WHERE id = $1`, [b]);
    expect((await F.luciaC.get('/api/announcements')).body.announcements).toHaveLength(0);
    expect((await F.mama.get('/api/announcements')).body.announcements).toHaveLength(0);
  });

  it('los hijos no crean ni retiran anuncios; otra familia no los ve ni los retira', async () => {
    expect((await F.luciaC.post('/api/announcements', base)).status).toBe(403);
    const id = (await create()).body.announcement.id;
    expect((await F.luciaC.del(`/api/announcements/${id}`)).status).toBe(403);
    await setSetting('registration_open', true, F.ids.mama);
    const other = await createFamily(app, 'h');
    expect((await other.mama.get('/api/announcements')).body.announcements).toHaveLength(0);
    expect((await other.luciaC.get('/api/announcements')).body.announcements).toHaveLength(0);
    expect((await other.mama.del(`/api/announcements/${id}`)).status).toBe(404);
  });

  it('valida título, días y emoji', async () => {
    expect((await create({ title: '' })).status).toBe(400);
    expect((await create({ title: 'x'.repeat(81) })).status).toBe(400);
    expect((await create({ days: 0 })).status).toBe(400);
    expect((await create({ days: 31 })).status).toBe(400);
    expect((await create({ emoji: 'hola' })).status).toBe(400);
  });

  it('como mucho 20 anuncios vivos por familia', async () => {
    for (let i = 0; i < 20; i++) expect((await create({ title: `Premio ${i}` })).status).toBe(200);
    const r = await create({ title: 'Uno más' });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('announcement_cap');
  });

  it('se descarga con los datos de la familia y la limpieza borra los viejos', async () => {
    expect(EXPORTED_TABLES).toEqual(expect.arrayContaining(['announcements', 'announcement_recipients']));
    const id = (await create()).body.announcement.id;
    await getPool().query(`UPDATE announcements SET until = now() - interval '91 days' WHERE id = $1`, [id]);
    await runCleanup();
    expect(await many(getPool(), 'SELECT 1 FROM announcements WHERE id = $1', [id])).toHaveLength(0);
  });
});
