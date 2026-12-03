import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { closePool } from '../src/lib/db.js';
import { config } from '../src/lib/config.js';

// Cambio de dominio (D80): el dominio viejo manda a juniorinc.app sin romper la API ni las PWA instaladas.
let app: FastifyInstance;
const before = { base: config.appBaseUrl, legacy: config.legacyHosts };

beforeAll(async () => {
  config.appBaseUrl = 'https://juniorinc.app';
  config.legacyHosts = ['mesada.veryfacil.org', 'www.juniorinc.app'];
  app = await buildApp({ logger: false });
});
afterAll(async () => {
  config.appBaseUrl = before.base;
  config.legacyHosts = before.legacy;
  await app.close();
  await closePool();
});

const get = (host: string, url: string) => app.inject({ method: 'GET', url, headers: { host } });

describe('Dominio viejo', () => {
  it('redirige las páginas a juniorinc.app con la misma ruta', async () => {
    const r = await get('mesada.veryfacil.org', '/hijo/tareas?x=1');
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe('https://juniorinc.app/hijo/tareas?x=1');
    const w = await get('www.juniorinc.app', '/');
    expect(w.statusCode).toBe(301);
    expect(w.headers.location).toBe('https://juniorinc.app/');
  });

  it('la API sigue respondiendo en el dominio viejo', async () => {
    const r = await get('mesada.veryfacil.org', '/api/health');
    expect(r.statusCode).toBe(200);
  });

  it('en el dominio viejo, sw.js retira la app guardada para que la siguiente visita vaya al nuevo', async () => {
    const r = await get('mesada.veryfacil.org', '/sw.js');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('javascript');
    expect(r.headers['cache-control']).toContain('no-store');
    expect(r.body).toContain('unregister');
  });

  it('el dominio nuevo y los nombres internos no se redirigen', async () => {
    expect((await get('juniorinc.app', '/api/health')).statusCode).toBe(200);
    expect((await get('juniorinc.app', '/hijo')).statusCode).not.toBe(301);
    expect((await get('mesada-app:3000', '/hijo')).statusCode).not.toBe(301);
  });

  it('solo redirige lecturas', async () => {
    const r = await app.inject({ method: 'POST', url: '/algo', headers: { host: 'mesada.veryfacil.org' } });
    expect(r.statusCode).not.toBe(301);
  });
});
