import { getPool, many, tx } from './db.js';
import { addMoney, lockUser } from './ledger.js';
import { applyAutoSave } from './savings.js';
import { notify } from './notify/dispatch.js';
import { audit } from './audit.js';
import { familyToday } from './family.js';
import { startOfWeek } from './dates.js';
import { fmtMoney } from './currency.js';

/**
 * Mesada fija (o mixta = fija + puntos): cada semana entra la cantidad fija en la cuenta del hijo.
 * Se paga una vez por semana ISO (lunes, hora de la familia); la clave de idempotencia evita duplicar.
 * Devuelve cuántos ingresos nuevos hizo.
 */
export async function runFixedAllowances(now = new Date()): Promise<number> {
  const kids = await many<{ id: string; family_id: string; cents: number; since: string | null; timezone: string; currency: string }>(
    getPool(),
    `SELECT u.id, u.family_id, u.fixed_weekly_cents AS cents, u.fixed_weekly_since::text AS since, f.timezone, f.currency
       FROM users u JOIN families f ON f.id = u.family_id
      WHERE u.role = 'child' AND u.active AND u.fixed_weekly_cents > 0`,
  );
  let paid = 0;
  for (const k of kids) {
    const monday = startOfWeek(familyToday({ timezone: k.timezone }, now));
    if (k.since && k.since > monday) continue;
    const done = await tx(async (db) => {
      await lockUser(db, k.id);
      const r = await addMoney(db, {
        familyId: k.family_id, userId: k.id, deltaCents: k.cents, kind: 'allowance',
        note: 'Mesada fija de la semana', idempotencyKey: `fixed:${k.id}:${monday}`,
      });
      if (r.duplicate) return false;
      await audit(db, k.family_id, null, 'allowance.fixed', 'user', k.id, { cents: k.cents, week: monday });
      await applyAutoSave(db, k.family_id, k.id, r.id!, k.cents, k.currency, null, true);
      await notify(db, { userId: k.id, event: 'payment', title: `Tu mesada de la semana: ${fmtMoney(k.cents, k.currency)}`, body: 'Ya está en tu cuenta.', link: '/mesada', dedupeKey: `fixed:${k.id}:${monday}` });
      return true;
    });
    if (done) paid++;
  }
  return paid;
}
