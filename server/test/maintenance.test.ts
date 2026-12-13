import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { config } from '../src/lib/config.js';
import { closePool, getPool, many, one } from '../src/lib/db.js';
import { LEGAL_VERSION } from '../src/lib/legal.js';
import { runBackupAlert, runInactiveFamilies } from '../src/lib/maintenance.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// G · Mantenimiento: aviso de copias atrasadas, borrado de familias inactivas con aviso previo y textos legales nuevos.
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const outbox = (event: string) => many<{ to_address: string; subject: string; body: string; family_id: string }>(getPool(),
  `SELECT to_address, subject, body, family_id FROM notification_outbox WHERE event = $1 ORDER BY created_at`, [event]);
const DAY = 86_400_000;

describe('Aviso de copias atrasadas', () => {
  let dir: string;
  const prev = process.env.BACKUP_DIR;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copias-')); process.env.BACKUP_DIR = dir; });
  afterAll(() => { if (prev === undefined) delete process.env.BACKUP_DIR; else process.env.BACKUP_DIR = prev; });

  const backup = (hoursAgo: number) => {
    const f = path.join(dir, 'mesada-prueba.dump');
    fs.writeFileSync(f, 'x');
    const t = new Date(Date.now() - hoursAgo * 3_600_000);
    fs.utimesSync(f, t, t);
  };

  it('con una copia de hace 30 horas, escribe una vez al día a la administración', async () => {
    backup(30);
    expect(await runBackupAlert()).toBe(true);
    expect(await runBackupAlert()).toBe(true);
    const sent = await outbox('backup_stale');
    expect(sent).toHaveLength(1);
    expect(sent[0].to_address).toBe('fmama@example.com');
    expect(sent[0].subject).toMatch(/copia/i);
  });

  it('con una copia reciente no escribe', async () => {
    backup(2);
    expect(await runBackupAlert()).toBe(false);
    expect(await outbox('backup_stale')).toHaveLength(0);
  });
});

describe('Familias inactivas', () => {
  let G: Awaited<ReturnType<typeof createFamily>>;
  beforeEach(async () => {
    config.allowRegistration = true;
    try { G = await createFamily(app, 'g'); } finally { config.allowRegistration = false; }
  });
  const months = (n: number) => new Date(Date.now() + n * 31 * DAY);
  const exists = async (id: string) => !!(await one(getPool(), 'SELECT 1 AS x FROM families WHERE id = $1', [id]));

  it('avisa por correo a los adultos y borra la familia 30 días después si nadie entra', async () => {
    const t0 = months(config.retention.inactiveFamilyMonths);
    expect(await runInactiveFamilies(t0)).toEqual({ noticed: 1, erased: 0 });
    const sent = await outbox('inactive_notice');
    expect(sent.map((s) => s.to_address).sort()).toEqual(['gmama@example.com']);
    expect(sent[0].body).toMatch(/se borrará/);
    // Repetir el mismo día no vuelve a avisar ni borra.
    expect(await runInactiveFamilies(new Date(t0.getTime() + DAY))).toEqual({ noticed: 0, erased: 0 });
    expect(await exists(G.ids.family)).toBe(true);
    // A los 30 días, sigue sin entrar nadie: se borra. La familia de la administración nunca.
    expect(await runInactiveFamilies(new Date(t0.getTime() + 31 * DAY))).toEqual({ noticed: 0, erased: 1 });
    expect(await exists(G.ids.family)).toBe(false);
    expect(await exists(F.ids.family)).toBe(true);
    expect(await one(getPool(), `SELECT 1 AS x FROM admin_audit WHERE action = 'family.erase_inactive_auto'`)).toBeTruthy();
  });

  it('si alguien entra después del aviso, no se borra', async () => {
    const t0 = months(config.retention.inactiveFamilyMonths);
    await runInactiveFamilies(t0);
    await getPool().query('UPDATE users SET last_login_at = $2 WHERE family_id = $1', [G.ids.family, new Date(t0.getTime() + 2 * DAY)]);
    expect(await runInactiveFamilies(new Date(t0.getTime() + 31 * DAY))).toEqual({ noticed: 0, erased: 0 });
    expect(await exists(G.ids.family)).toBe(true);
  });

  it('se puede apagar con INACTIVE_FAMILY_AUTO_ERASE=off', async () => {
    const prev = config.retention.inactiveAutoErase;
    config.retention.inactiveAutoErase = false;
    try { expect(await runInactiveFamilies(months(12))).toEqual({ noticed: 0, erased: 0 }); } finally { config.retention.inactiveAutoErase = prev; }
  });
});

describe('Textos legales nuevos', () => {
  it('un adulto con una versión antigua tiene que aceptarlos de nuevo', async () => {
    await getPool().query(`UPDATE users SET terms_version = '2020-01-01' WHERE id = $1`, [F.ids.papa]);
    expect((await F.papaC.get('/api/me')).body.termsOutdated).toBe(true);
    expect((await F.mama.get('/api/me')).body.termsOutdated).toBe(false);
    // Los hijos no aceptan los textos: lo hacen sus padres.
    expect((await F.luciaC.get('/api/me')).body.termsOutdated).toBe(false);
    expect((await F.papaC.post('/api/me/terms', { termsVersion: '2020-01-01' })).status).toBe(409);
    expect((await F.papaC.post('/api/me/terms', { termsVersion: LEGAL_VERSION })).status).toBe(200);
    expect((await F.papaC.get('/api/me')).body.termsOutdated).toBe(false);
    expect((await F.luciaC.post('/api/me/terms', { termsVersion: LEGAL_VERSION })).status).toBe(403);
  });
});
