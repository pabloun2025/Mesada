import { many, one, tx, type Db } from './db.js';
import { lockUser } from './ledger.js';
import { badRequest } from './errors.js';
import { addDays, diffDays, isoWeekday, todayIn } from './dates.js';
import { zonedToUtc } from './notify/time.js';

export type ScreenKind = 'bonus' | 'penalty' | 'spend' | 'adjustment' | 'refund' | 'task' | 'usage' | 'plan' | 'expiry' | 'session';

/** Categorías de pantalla: comparten un único saldo de minutos, solo describen en qué se gastó. */
export const SCREEN_CATEGORIES = ['videojuegos', 'tele', 'tablet', 'movil', 'ordenador', 'otro'] as const;
export type ScreenCategory = (typeof SCREEN_CATEGORIES)[number];

/** «de videojuegos», «de tele»… para frases como «te ha dado 30 min de videojuegos». */
export const CATEGORY_PHRASE: Record<ScreenCategory, string> = {
  videojuegos: 'de videojuegos', tele: 'de tele', tablet: 'de tablet', movil: 'de móvil', ordenador: 'de ordenador', otro: 'de pantalla',
};

/** D98 · Nada se acumula: lo ganado caduca a la medianoche del día en que se gana. */
export function earnedExpiryDay(earnDay: string): string {
  return addDays(earnDay, 1);
}

/** Los minutos del plan de un día caducan a la medianoche de ese día. */
export function planExpiryDay(planDay: string): string {
  return addDays(planDay, 1);
}

/** Las 00:00 de ese día en la zona de la familia. */
export const midnightAt = (day: string, tz: string) => zonedToUtc(day, '00:00', tz);

/** «mañana», «el jueves» o «el 3 de diciembre», según lo lejos que esté `day` de `today`. */
export function phraseUntil(day: string, today: string): string {
  const n = diffDays(day, today);
  if (n <= 1) return 'mañana';
  const d = new Date(`${day}T12:00:00Z`);
  if (n < 7) return `el ${new Intl.DateTimeFormat('es-ES', { weekday: 'long', timeZone: 'UTC' }).format(d)}`;
  return `el ${new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d)}`;
}

export async function screenBalance(db: Db, userId: string): Promise<number> {
  const r = await one<{ b: number }>(db, 'SELECT COALESCE(SUM(delta),0)::int AS b FROM screen_ledger WHERE user_id = $1', [userId]);
  return r!.b;
}

async function familyTz(db: Db, familyId: string): Promise<string> {
  return (await one<{ timezone: string }>(db, 'SELECT timezone FROM families WHERE id = $1', [familyId]))!.timezone;
}

/** Pausa vigente de un hijo (no puede gastar ni pedir minutos), o null. */
export async function activePause(db: Db, userId: string, today: string) {
  return one<{ id: string; pause_starts_on: string; pause_ends_on: string; reason_title: string }>(
    db,
    `SELECT id, pause_starts_on, pause_ends_on, reason_title FROM screen_adjustments
      WHERE user_id = $1 AND effect = 'pause' AND status = 'active' AND pause_ends_on > $2`,
    [userId, today],
  );
}

/** Una pausa cuya fecha ya pasó deja de estar «activa» (libera el índice de una sola pausa vigente). */
export async function endLapsedPauses(db: Db, userId: string, today: string) {
  await db.query(`UPDATE screen_adjustments SET status = 'ended', ended_at = now() WHERE user_id = $1 AND effect = 'pause' AND status = 'active' AND pause_ends_on <= $2`, [userId, today]);
}

interface LedgerInsert {
  familyId: string; userId: string; delta: number; kind: ScreenKind; refId?: string | null; note?: string; createdBy?: string | null;
  idempotencyKey?: string | null; category?: ScreenCategory | null;
}

async function insertLedger(db: Db, e: LedgerInsert) {
  const ins = await db.query(
    `INSERT INTO screen_ledger(family_id, user_id, delta, kind, ref_id, note, created_by, idempotency_key, category)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [e.familyId, e.userId, e.delta, e.kind, e.refId ?? null, e.note ?? '', e.createdBy ?? null, e.idempotencyKey ?? null, e.category ?? null],
  );
  return ins.rows[0].id as string;
}

/** Caduca los lotes vencidos: cada uno deja un movimiento «Caducado» para que el saldo siga cuadrando con el libro. */
export async function expireLots(db: Db, familyId: string, userId: string, now = new Date()) {
  const due = await many<{ id: string; remaining: number; source: string }>(
    db, `SELECT id, remaining, source FROM screen_lots WHERE user_id = $1 AND remaining > 0 AND expires_at <= $2 ORDER BY expires_at, id FOR UPDATE`, [userId, now],
  );
  let expired = 0;
  for (const l of due) {
    await insertLedger(db, {
      familyId, userId, delta: -l.remaining, kind: 'expiry', refId: l.id,
      note: l.source === 'plan' ? 'Caducado · minutos del día' : 'Caducado · minutos extra', idempotencyKey: `expiry:${l.id}`,
    });
    await db.query('UPDATE screen_lots SET remaining = 0 WHERE id = $1', [l.id]);
    expired += l.remaining;
  }
  return expired;
}

/** Si por cualquier motivo el libro tiene más minutos que los lotes (datos anteriores), la diferencia pasa a un lote «ganado». */
async function reconcileLots(db: Db, familyId: string, userId: string, bal: number, today: string, tz: string) {
  const r = await one<{ s: number }>(db, 'SELECT COALESCE(SUM(remaining),0)::int AS s FROM screen_lots WHERE user_id = $1', [userId]);
  if (bal > r!.s) {
    await db.query(
      `INSERT INTO screen_lots(family_id, user_id, source, amount, remaining, expires_at) VALUES ($1,$2,'earned',$3,$3,$4)`,
      [familyId, userId, bal - r!.s, midnightAt(earnedExpiryDay(today), tz)],
    );
  }
}

/**
 * Movimiento de minutos de pantalla. Debe llamarse dentro de una transacción.
 * - Positivo: crea un lote (plan del día o extra) que caduca a medianoche.
 * - Negativo: se recorta al saldo (nunca queda por debajo de 0) y se descuenta de los lotes que caducan antes.
 * `applied` es lo que se movió de verdad. Bloquea la fila del hijo para serializar movimientos concurrentes
 * (el trigger de la base lo vuelve a garantizar).
 */
export async function addScreen(
  db: Db,
  e: LedgerInsert & { planDay?: string; now?: Date },
): Promise<{ id?: string; applied: number; requested: number; duplicate: boolean; balance: number }> {
  if (!Number.isInteger(e.delta)) throw badRequest('Los minutos deben ser un número entero');
  if (e.kind === 'expiry') throw badRequest('Los minutos caducados se registran con expireLots');
  await lockUser(db, e.userId);
  if (e.idempotencyKey) {
    const dup = await one<{ delta: number }>(db, 'SELECT delta FROM screen_ledger WHERE idempotency_key = $1', [e.idempotencyKey]);
    if (dup) return { applied: dup.delta, requested: e.delta, duplicate: true, balance: await screenBalance(db, e.userId) };
  }
  const now = e.now ?? new Date();
  const tz = await familyTz(db, e.familyId);
  const today = todayIn(tz, now);
  if (e.delta < 0) await expireLots(db, e.familyId, e.userId, now); // lo vencido no se puede gastar
  const bal = await screenBalance(db, e.userId);
  const applied = e.delta < 0 ? 0 - Math.min(-e.delta, bal) : e.delta; // «0 -» evita un -0
  const id = await insertLedger(db, { ...e, delta: applied });

  if (applied > 0) {
    const isPlan = e.kind === 'plan';
    if (isPlan && !e.planDay) throw badRequest('Falta el día del plan');
    const day = isPlan ? planExpiryDay(e.planDay!) : earnedExpiryDay(today);
    await db.query(
      `INSERT INTO screen_lots(family_id, user_id, source, amount, remaining, expires_at, plan_week, ledger_id)
       VALUES ($1,$2,$3,$4,$4,$5,$6,$7)`,
      [e.familyId, e.userId, isPlan ? 'plan' : e.kind === 'refund' ? 'refund' : 'earned', applied, midnightAt(day, tz), isPlan ? e.planDay : null, id],
    );
  } else if (applied < 0) {
    await reconcileLots(db, e.familyId, e.userId, bal, today, tz);
    let left = -applied;
    const lots = await many<{ id: string; remaining: number }>(
      db, `SELECT id, remaining FROM screen_lots WHERE user_id = $1 AND remaining > 0 ORDER BY expires_at, (source = 'plan') DESC, created_at, id FOR UPDATE`, [e.userId],
    );
    for (const l of lots) {
      if (left <= 0) break;
      const take = Math.min(l.remaining, left);
      await db.query('UPDATE screen_lots SET remaining = remaining - $2 WHERE id = $1', [l.id, take]);
      left -= take;
    }
  }
  return { id, applied, requested: e.delta, duplicate: false, balance: bal + applied };
}

/**
 * Minutos del día (D98): cada día permitido, cada hijo con plan recibe los minutos de ese día (los propios del día
 * si los tiene, si no los de cada día). Idempotente por hijo y día; en pausa no se cargan.
 */
export async function runScreenPlans(db: Db, familyId: string, now = new Date(), onlyUserId?: string) {
  const tz = await familyTz(db, familyId);
  const today = todayIn(tz, now);
  const dow = isoWeekday(today);
  const plans = await many<{ user_id: string; minutes: number }>(
    db,
    `SELECT p.user_id, COALESCE((p.day_max ->> $3::int::text)::int, p.minutes_per_day) AS minutes
       FROM screen_plans p JOIN users u ON u.id = p.user_id
      WHERE p.family_id = $1 AND p.enabled AND $3::smallint = ANY(p.allowed_days) AND u.active AND u.role = 'child' AND ($2::uuid IS NULL OR p.user_id = $2)`,
    [familyId, onlyUserId ?? null, dow],
  );
  let credited = 0;
  for (const p of plans) {
    if (p.minutes <= 0) continue;
    // Una transacción por hijo: si uno falla, los demás reciben sus minutos igualmente.
    const r = await tx(async (t) => {
      if (await activePause(t, p.user_id, today)) return { duplicate: true };
      return addScreen(t, {
        familyId, userId: p.user_id, delta: p.minutes, kind: 'plan', planDay: today, note: 'Minutos de hoy', now,
        idempotencyKey: `planday:${p.user_id}:${today}`,
      });
    });
    if (!r.duplicate) credited++;
  }
  return credited;
}

/** Caducidad de todos los hijos de la familia (para la tarea periódica). */
export async function runScreenExpiry(db: Db, familyId: string, now = new Date()) {
  const kids = await many<{ user_id: string }>(db, `SELECT DISTINCT user_id FROM screen_lots WHERE family_id = $1 AND remaining > 0 AND expires_at <= $2`, [familyId, now]);
  let n = 0;
  for (const k of kids) {
    n += await tx(async (t) => {
      await lockUser(t, k.user_id);
      return expireLots(t, familyId, k.user_id, now);
    });
  }
  return n;
}

/** Desglose del saldo para el hijo: minutos del día y extra (con su primera caducidad, lo que se recibió y cada lote). */
export async function screenBuckets(db: Db, userId: string) {
  const rows = await many<{ source: string; remaining: number; amount: number; expires_at: Date }>(
    db, `SELECT source, remaining, amount, expires_at FROM screen_lots WHERE user_id = $1 AND remaining > 0 ORDER BY expires_at`, [userId],
  );
  const sum = (f: (s: string) => boolean, k: 'remaining' | 'amount' = 'remaining') => rows.filter((r) => f(r.source)).reduce((s, r) => s + r[k], 0);
  const first = (f: (s: string) => boolean) => rows.find((r) => f(r.source))?.expires_at ?? null;
  const isPlan = (s: string) => s === 'plan';
  const isEarned = (s: string) => s !== 'plan';
  return {
    // `amount` es lo que entró en esos lotes: sirve para pintar cuánta batería queda.
    plan: { minutes: sum(isPlan), amount: sum(isPlan, 'amount'), expires_at: first(isPlan) },
    earned: {
      minutes: sum(isEarned), amount: sum(isEarned, 'amount'), first_expires_at: first(isEarned),
      lots: rows.filter((r) => isEarned(r.source)).map((r) => ({ minutes: r.remaining, expires_at: r.expires_at })),
    },
  };
}
