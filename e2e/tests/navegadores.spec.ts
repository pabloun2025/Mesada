import { execFileSync } from 'node:child_process';
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Prueba corta que corre en Chromium, Firefox y WebKit (Safari): alta, entrada y pantallas principales,
 * con una revisión de accesibilidad automática (axe) en cada una. Va por su cuenta: no depende de familia.spec.
 */
const E2E_DB = process.env.E2E_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5432/mesada_e2e';
const sql = (q: string) => execFileSync('psql', [E2E_DB, '-Atc', q]).toString().trim();

async function api(page: Page, method: 'get' | 'post', path: string, data?: unknown) {
  const r = await page.request[method](`/api${path}`, { data, headers: { 'X-Mesada': '1' } });
  return { status: r.status(), body: await r.json().catch(() => ({})) };
}

/** Falla si axe encuentra problemas graves o críticos; los leves quedan para revisarlos a mano. */
async function a11y(page: Page, name: string) {
  // Sin transiciones: si un botón acaba de habilitarse, axe lo mediría a media opacidad (pasó en WebKit).
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.waitForLoadState('networkidle');
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const resumen = bad.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(resumen, `axe en ${name}`).toEqual([]);
}

test.describe.configure({ mode: 'serial' });

test('alta, entrada y pantallas principales sin problemas graves de accesibilidad', async ({ page, browserName }) => {
  const tag = `${browserName.slice(0, 3)}${Date.now().toString(36).slice(-5)}`;
  const adult = { user: `nav${tag}`, pass: 'contrasena-navegador' };
  const kid = { user: `hij${tag}`, pin: '2468' };
  // Si ya hay familias (Chromium corre antes la prueba completa), se abre el registro para crear otra.
  sql(`INSERT INTO install_settings(key, value) VALUES ('registration_open', 'true'::jsonb) ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb`);

  await page.goto('/bienvenida');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await a11y(page, 'bienvenida');
  await page.goto('/entrar');
  await expect(page.getByLabel('Usuario')).toBeVisible();
  await a11y(page, 'entrar');

  const status = (await api(page, 'get', '/setup/status')).body;
  const setup = await api(page, 'post', '/setup', {
    familyName: `Familia ${browserName}`, displayName: 'Marta', username: adult.user, password: adult.pass,
    email: `${adult.user}@example.com`, acceptTerms: true, termsVersion: status.legalVersion,
  });
  expect(setup.status).toBe(200);
  const child = await api(page, 'post', '/members', { role: 'child', username: kid.user, password: kid.pin, displayName: 'Pablo' });
  expect(child.status).toBe(200);

  // El alta ya deja la sesión abierta en este navegador.
  for (const [path, name] of [['/', 'panel'], ['/tareas', 'tareas'], ['/mesada', 'mesada'], ['/premios', 'premios'], ['/familia', 'familia'], ['/ajustes', 'ajustes']] as const) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('heading').first()).toBeVisible();
    await a11y(page, name);
  }

  // Y el hijo entra con su PIN.
  await page.context().clearCookies();
  await page.goto('/entrar');
  await page.getByRole('radio', { name: 'Soy hijo/a' }).click();
  await page.getByLabel('Usuario').fill(kid.user);
  await page.getByLabel('PIN').fill(kid.pin);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('heading').first()).toBeVisible();
  await a11y(page, 'hoy del hijo');
  for (const [path, name] of [['/mesada', 'mesada del hijo'], ['/progreso', 'progreso del hijo']] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading').first()).toBeVisible();
    await a11y(page, name);
  }
});
