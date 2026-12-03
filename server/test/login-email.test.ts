import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool } from '../src/lib/db.js';
import { resetLoginFailures } from '../src/routes/auth.js';
import { Client, createFamily, resetDb } from './helpers.js';

// Los adultos escriben su correo en «Usuario» (lo usan también para recuperar la contraseña).
let app: FastifyInstance;
beforeAll(async () => { app = await buildApp({ logger: false }); });
afterAll(async () => { await app.close(); await closePool(); });
beforeEach(async () => { resetLoginFailures(); await resetDb(); await createFamily(app); });

const login = (username: string, password: string) => new Client(app).post('/api/auth/login', { username, password });

describe('Entrar con el correo', () => {
  it('un adulto entra con su correo, sin importar mayúsculas', async () => {
    const r = await login('FMama@Example.com', 'contrasena-segura');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.user.username).toBe('fmama');
  });

  it('con el correo y la contraseña mal sigue diciendo «incorrectos»', async () => {
    expect((await login('fmama@example.com', 'mala')).status).toBe(401);
  });

  it('el usuario de siempre sigue funcionando', async () => {
    expect((await login('fmama', 'contrasena-segura')).status).toBe(200);
    expect((await login('nadie@example.com', 'contrasena-segura')).status).toBe(401);
  });
});
