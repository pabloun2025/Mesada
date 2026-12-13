import { buildApp } from './app.js';
import { config } from './lib/config.js';
import { getPool, many, migrate } from './lib/db.js';
import { ensureInstances } from './lib/instances.js';
import { processOutbox } from './lib/notify/worker.js';
import { processPush } from './lib/notify/push.js';
import { runWeeklyBank } from './lib/savings.js';
import { runAutoSettle } from './lib/money.js';
import { closeChallenges } from './lib/challenges.js';
import { maybeNightlyCleanup } from './lib/cleanup.js';
import { maybeDailyMaintenance } from './lib/maintenance.js';
import { runFixedAllowances } from './lib/fixed-allowance.js';
import { coverAllDebts } from './lib/ledger.js';
import { runScreenExpiry, runScreenPlans } from './lib/screen.js';
import { runScreenDebts, runScreenSessions } from './lib/screen-sessions.js';

const app = await buildApp();
const applied = await migrate();
if (applied.length) app.log.info({ applied }, 'Migraciones aplicadas');

// Tarea periódica: genera ocurrencias, marca vencidas y crea recordatorios para todas las familias.
async function tick() {
  try {
    const fams = await many(getPool(), 'SELECT id FROM families');
    for (const f of fams) {
      await ensureInstances(getPool(), f.id);
      // Cierre automático del periodo (por defecto, el lunes a las 8:00). Idempotente por hijo y periodo.
      await runAutoSettle(getPool(), f.id);
      // Trabajo del lunes: interés del ahorro y cuotas de préstamos (idempotente, se repite sin riesgo).
      await runWeeklyBank(getPool(), f.id);
      // Cierre del reto de la semana pasada: resultados, premios y avisos (idempotente).
      await closeChallenges(getPool(), f.id);
      // Pantalla: primero caduca lo vencido y luego se carga el plan de la semana (idempotente por hijo y semana).
      await runScreenExpiry(getPool(), f.id);
      await runScreenPlans(getPool(), f.id);
      // Y lo que se pasó de tiempo la semana anterior se descuenta de la semana nueva.
      await runScreenDebts(getPool(), f.id);
    }
    // Mesada fija semanal (idempotente por hijo y semana).
    await runFixedAllowances();
    // Un hijo con ahorros no se queda «debiendo»: lo que falta se saca de sus metas.
    await coverAllDebts();
  } catch (e) {
    app.log.error(e, 'Fallo en la tarea periódica');
  }
  try {
    const rep = await maybeNightlyCleanup();
    if (rep) app.log.info({ cleanup: rep }, 'Limpieza nocturna');
  } catch (e) {
    app.log.error(e, 'Fallo en la limpieza nocturna');
  }
  try {
    // Una vez al día: aviso si las copias están atrasadas y familias inactivas (aviso y, a los 30 días, borrado).
    const rep = await maybeDailyMaintenance();
    if (rep) app.log.info({ maintenance: rep }, 'Mantenimiento diario');
  } catch (e) {
    app.log.error(e, 'Fallo en el mantenimiento diario');
  }
}
await tick();
// Recordatorios cada 5 minutos (la generación es idempotente) y cola de avisos cada 30 segundos.
const timer = setInterval(tick, 5 * 60 * 1000);
let sending = false;
const outboxTimer = setInterval(async () => {
  if (sending) return;
  sending = true;
  try {
    await processOutbox();
    await processPush();
  } catch (e) {
    app.log.error(e, 'Fallo al procesar la cola de avisos');
  } finally {
    sending = false;
  }
}, 30 * 1000);

// Sesiones de pantalla: cierra las vencidas y manda los avisos aunque nadie tenga la app abierta (cada 30 s).
let screenBusy = false;
const screenTimer = setInterval(async () => {
  if (screenBusy) return;
  screenBusy = true;
  try {
    await runScreenSessions(getPool());
  } catch (e) {
    app.log.error(e, 'Fallo al revisar las sesiones de pantalla');
  } finally {
    screenBusy = false;
  }
}, 30 * 1000);

await app.listen({ port: config.port, host: config.host });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    clearInterval(timer);
    clearInterval(outboxTimer);
    clearInterval(screenTimer);
    await app.close();
    await getPool().end();
    process.exit(0);
  });
}
