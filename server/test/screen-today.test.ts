import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool, tx } from '../src/lib/db.js';
import { isoWeekday, todayIn } from '../src/lib/dates.js';
import { addScreen } from '../src/lib/screen.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// La ficha del hijo enseña la pantalla que puede usar hoy (D98: los minutos ya no se acumulan).
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const L = () => F.ids.lucia;
const dow = () => isoWeekday(todayIn('Europe/Madrid'));
const give = (m: number) => tx((db) => addScreen(db, { familyId: F.ids.family, userId: L(), delta: m, kind: 'bonus', note: 'test' }));
const wallet = async () => (await F.mama.get(`/api/wallet/${L()}`)).body.wallet;
const rules = (allowedDays: number[], dayMax: Record<string, number> = {}) => F.mama.put(`/api/screen/rules/${L()}`, { allowedDays, dayMax, requireApproval: false });

describe('Pantalla de hoy', () => {
  it('D98: lo que tiene ya es solo de hoy, así que hoy es todo lo que tiene (también lo extra)', async () => {
    await give(90);
    expect((await rules([1, 2, 3, 4, 5, 6, 7], { [String(dow())]: 60 })).status).toBe(200);
    const w = await wallet();
    expect(w.screen_minutes).toBe(90);
    expect(w.screen_today).toBe(90);
  });

  it('si hoy no es día de pantalla, hoy son 0', async () => {
    await give(675);
    await rules([dow() === 1 ? 2 : 1]);
    expect((await wallet()).screen_today).toBe(0);
  });

  it('sin máximo diario, hoy puede usar todo lo que tiene', async () => {
    await give(90);
    expect((await wallet()).screen_today).toBe(90);
  });
});
