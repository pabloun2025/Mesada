import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool } from '../src/lib/db.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { createFamily, resetDb } from './helpers.js';

// Exportación de movimientos y pagos para abrir en Excel (P8).
let app: FastifyInstance;
let F: Awaited<ReturnType<typeof createFamily>>;
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); F = await createFamily(app); });

const rows = (csv: string) => csv.replace(/^﻿/, '').trim().split('\r\n').map((l) => l.split(';'));

describe('Exportar movimientos (CSV)', () => {
  it('el adulto descarga los de toda la familia, con punto y coma, coma decimal y forma de pago', async () => {
    expect((await F.mama.post('/api/adjustments/money', { userId: F.ids.lucia, deltaCents: 1050, note: 'Cumpleaños' })).status).toBe(200);
    expect((await F.mama.post('/api/payments', { userId: F.ids.lucia, amountCents: 250, method: 'bizum', note: 'Cine' })).status).toBe(200);
    expect((await F.mama.post('/api/adjustments/money', { userId: F.ids.hugo, deltaCents: 300, note: '=HYPERLINK("x")' })).status).toBe(200);

    const r = await F.mama.get('/api/export/movements.csv');
    expect(r.status).toBe(200);
    expect(r.raw.headers['content-type']).toMatch(/text\/csv/);
    expect(r.raw.headers['content-disposition']).toMatch(/attachment; filename="junior-inc-movimientos-\d{4}-\d{2}-\d{2}\.csv"/);
    const csv = r.raw.body as string;
    expect(csv.startsWith('﻿')).toBe(true);
    const t = rows(csv);
    expect(t[0]).toEqual(['Fecha', 'Hora', 'Persona', 'Cuenta', 'Tipo', 'Concepto', 'Importe', 'Puntos', 'Forma de pago', 'Anotado por']);
    const bday = t.find((x) => x[5] === 'Cumpleaños')!;
    expect(bday).toMatchObject({ 2: 'Lucía', 3: 'Saldo', 6: '10,50' });
    const pay = t.find((x) => x[4] === 'Pago')!;
    expect(pay).toMatchObject({ 2: 'Lucía', 6: '-2,50', 8: 'Bizum' });
    // Un texto que empieza por = no se ejecuta como fórmula al abrirlo.
    expect(csv).toContain(`'=HYPERLINK`);
    expect(t.some((x) => x[2] === 'Hugo')).toBe(true);
  });

  it('el hijo solo descarga lo suyo; se puede pedir uno solo', async () => {
    await F.mama.post('/api/adjustments/money', { userId: F.ids.lucia, deltaCents: 100, note: 'Para Lucía' });
    await F.mama.post('/api/adjustments/money', { userId: F.ids.hugo, deltaCents: 100, note: 'Para Hugo' });
    const kid = rows((await F.luciaC.get('/api/export/movements.csv')).raw.body as string);
    expect(kid.some((x) => x[5] === 'Para Lucía')).toBe(true);
    expect(kid.some((x) => x[2] === 'Hugo')).toBe(false);
    expect((await F.luciaC.get(`/api/export/movements.csv?userId=${F.ids.hugo}`)).status).toBe(403);
    const one = rows((await F.mama.get(`/api/export/movements.csv?userId=${F.ids.hugo}`)).raw.body as string);
    expect(one.slice(1).every((x) => x[2] === 'Hugo')).toBe(true);
  });
});
