import { getPool, many, one, tx, type Db } from './db.js';
import { badRequest, conflict } from './errors.js';
import { audit } from './audit.js';
import { syncPointsToMoney } from './points-money.js';

/** Movimientos de puntos que pasan al momento a dinero (D84). El canje, el adelanto y la propia conversión no. */
const SYNC_KINDS = new Set<PointsKind>(['task', 'adjustment', 'bonus', 'redemption', 'refund', 'loan_interest']);

export type PointsKind = 'task' | 'adjustment' | 'bonus' | 'redemption' | 'refund' | 'conversion' | 'exchange' | 'advance' | 'loan_interest';
export type MoneyKind =
  | 'conversion' | 'payment' | 'adjustment' | 'transfer' | 'exchange' | 'advance' | 'loan' | 'loan_delivery' | 'loan_repayment'
  | 'interest' | 'interest_forfeit' | 'goal_redeem' | 'goal_auto' | 'goal_match' | 'goal_gift' | 'goal_reversal' | 'expense' | 'allowance';

/** Bloquea la fila del usuario para serializar operaciones de saldo concurrentes (dentro de una transacción). */
export async function lockUser(db: Db, userId: string) {
  await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
}

/**
 * Puntos ganados de por vida (niveles): lo ganado en tareas y bonos menos lo que se ha deshecho
 * (correcciones, tareas desmarcadas, puntos de honestidad anulados). Nunca baja de 0.
 */
export const LIFETIME_POINTS_SQL = `GREATEST(0, COALESCE(SUM(delta) FILTER (WHERE (kind IN ('task','bonus') AND delta > 0) OR (reverses_earning AND delta < 0)), 0))::int`;

export async function pointsBalance(db: Db, userId: string): Promise<number> {
  const r = await one<{ b: number }>(db, 'SELECT COALESCE(SUM(delta),0)::int AS b FROM points_ledger WHERE user_id = $1', [userId]);
  return r!.b;
}

export async function moneyBalance(db: Db, userId: string, account: 'available' | 'savings' = 'available'): Promise<number> {
  const r = await one<{ b: number }>(
    db,
    'SELECT COALESCE(SUM(delta_cents),0)::int AS b FROM money_ledger WHERE user_id = $1 AND account = $2',
    [userId, account],
  );
  return r!.b;
}

/**
 * Inserta un movimiento de puntos. Si la clave de idempotencia ya existe, no duplica y devuelve `duplicate: true`.
 */
export async function addPoints(
  db: Db,
  e: { familyId: string; userId: string; delta: number; kind: PointsKind; refId?: string | null; note?: string; createdBy?: string | null; idempotencyKey?: string | null; reversesEarning?: boolean; noSync?: boolean },
) {
  if (!Number.isInteger(e.delta)) throw badRequest('Los puntos deben ser un número entero');
  const r = await db.query(
    `INSERT INTO points_ledger(family_id, user_id, delta, kind, ref_id, note, created_by, idempotency_key, reverses_earning)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [e.familyId, e.userId, e.delta, e.kind, e.refId ?? null, e.note ?? '', e.createdBy ?? null, e.idempotencyKey ?? null, e.reversesEarning ?? false],
  );
  const inserted = r.rowCount !== 0;
  if (inserted && e.delta !== 0 && SYNC_KINDS.has(e.kind) && !e.noSync) await syncPointsToMoney(db, e.familyId, e.userId);
  return { id: r.rows[0]?.id as string | undefined, duplicate: !inserted };
}

export async function addMoney(
  db: Db,
  e: { familyId: string; userId: string; deltaCents: number; kind: MoneyKind; account?: 'available' | 'savings'; goalId?: string | null; refId?: string | null; note?: string; createdBy?: string | null; idempotencyKey?: string | null },
) {
  if (!Number.isInteger(e.deltaCents)) throw badRequest('Importe no válido');
  const r = await db.query(
    `INSERT INTO money_ledger(family_id, user_id, account, delta_cents, kind, ref_id, note, created_by, idempotency_key, goal_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [e.familyId, e.userId, e.account ?? 'available', e.deltaCents, e.kind, e.refId ?? null, e.note ?? '', e.createdBy ?? null, e.idempotencyKey ?? null, e.goalId ?? null],
  );
  const inserted = r.rowCount !== 0;
  if (inserted && e.deltaCents < 0 && (e.account ?? 'available') === 'available') await coverDebt(db, e.familyId, e.userId, e.createdBy ?? null);
  return { id: r.rows[0]?.id as string | undefined, duplicate: !inserted };
}

/**
 * Un hijo no queda «debiendo» si tiene con qué pagar (D95, D97). Si el saldo queda en negativo:
 * 1. Primero sus puntos guardados (los que el tope de la semana no dejó pasar a dinero). Pagar una deuda no gasta tope.
 * 2. Después sus metas, de la más antigua a la más nueva: primero lo que puso él, luego el interés y al final los aportes.
 * Solo en el modelo de un solo saldo (D84). Devuelve los céntimos cubiertos.
 */
export async function coverDebt(db: Db, familyId: string, userId: string, createdBy: string | null): Promise<number> {
  const fam = await one<{ points_instant: boolean; rate_cents: number; rate_points: number }>(db, 'SELECT points_instant, rate_cents, rate_points FROM families WHERE id = $1', [familyId]);
  if (!fam?.points_instant) return 0;
  let debt = -(await moneyBalance(db, userId));
  if (debt <= 0) return 0;
  let fromPoints = 0;
  const pts = await pointsBalance(db, userId);
  if (pts > 0 && fam.rate_cents > 0 && fam.rate_points > 0) {
    const cents = Math.min(debt, Math.floor((pts * fam.rate_cents) / fam.rate_points));
    if (cents > 0) {
      const points = Math.min(pts, Math.ceil((cents * fam.rate_points) / fam.rate_cents));
      await addPoints(db, { familyId, userId, delta: -points, kind: 'conversion', note: 'Puntos guardados para cubrir el saldo', createdBy, noSync: true });
      await db.query(
        `INSERT INTO money_ledger(family_id, user_id, account, delta_cents, kind, note, created_by) VALUES ($1,$2,'available',$3,'conversion',$4,$5)`,
        [familyId, userId, cents, `${points} puntos guardados para cubrir el saldo`, createdBy],
      );
      debt -= cents;
      fromPoints = cents;
    }
  }
  let fromSavings = 0;
  if (debt > 0) {
    const goals = await many<{ id: string; title: string; own: number; interest: number; gifts: number }>(
      db,
      `SELECT g.id, g.title,
              COALESCE(SUM(l.delta_cents) FILTER (WHERE l.kind NOT IN ('interest','interest_forfeit','goal_match','goal_gift','goal_reversal')),0)::int AS own,
              COALESCE(SUM(l.delta_cents) FILTER (WHERE l.kind IN ('interest','interest_forfeit')),0)::int AS interest,
              COALESCE(SUM(l.delta_cents) FILTER (WHERE l.kind IN ('goal_match','goal_gift','goal_reversal')),0)::int AS gifts
         FROM savings_goals g LEFT JOIN money_ledger l ON l.goal_id = g.id AND l.account = 'savings'
        WHERE g.user_id = $1 AND g.status = 'active' AND NOT g.archived
        GROUP BY g.id ORDER BY g.created_at, g.id`,
      [userId],
    );
    for (const g of goals) {
      if (debt <= 0) break;
      // Cada parte sale con su tipo para que la meta siga sabiendo cuánto es suyo, cuánto interés y cuánto aporte.
      const parts: Array<[number, MoneyKind]> = [[g.own, 'transfer'], [g.interest, 'interest_forfeit'], [g.gifts, 'goal_reversal']];
      let taken = 0;
      for (const [avail, kind] of parts) {
        const take = Math.min(debt - taken, avail);
        if (take <= 0) continue;
        await db.query(
          `INSERT INTO money_ledger(family_id, user_id, account, delta_cents, kind, ref_id, note, created_by, goal_id) VALUES ($1,$2,'savings',$3,$4,$5,$6,$7,$5)`,
          [familyId, userId, -take, kind, g.id, `Sacado de «${g.title}» para cubrir el saldo`, createdBy],
        );
        taken += take;
      }
      if (taken <= 0) continue;
      await db.query(
        `INSERT INTO money_ledger(family_id, user_id, account, delta_cents, kind, ref_id, note, created_by) VALUES ($1,$2,'available',$3,'transfer',$4,$5,$6)`,
        [familyId, userId, taken, g.id, `Sacado de «${g.title}» para cubrir el saldo`, createdBy],
      );
      debt -= taken;
      fromSavings += taken;
    }
  }
  if (fromPoints > 0) await audit(db, familyId, createdBy, 'points.cover', 'user', userId, { cents: fromPoints, for: userId });
  if (fromSavings > 0) await audit(db, familyId, createdBy, 'savings.cover', 'user', userId, { cents: fromSavings, for: userId });
  return fromPoints + fromSavings;
}

/** Barrido: cubre las deudas que ya existían (o que entraron por otro camino). Devuelve cuántos hijos. */
export async function coverAllDebts(): Promise<number> {
  const rows = await many<{ user_id: string; family_id: string }>(
    getPool(),
    `SELECT l.user_id, l.family_id FROM money_ledger l JOIN families f ON f.id = l.family_id AND f.points_instant
      GROUP BY l.user_id, l.family_id
     HAVING SUM(l.delta_cents) FILTER (WHERE l.account = 'available') < 0
        AND (COALESCE(SUM(l.delta_cents) FILTER (WHERE l.account = 'savings'),0) > 0
             OR (SELECT COALESCE(SUM(p.delta),0) FROM points_ledger p WHERE p.user_id = l.user_id) > 0)`,
  );
  let n = 0;
  for (const r of rows) {
    const c = await tx(async (db) => { await lockUser(db, r.user_id); return coverDebt(db, r.family_id, r.user_id, null); });
    if (c > 0) n++;
  }
  return n;
}

export function ensureNonNegative(balance: number, msg: string) {
  if (balance < 0) throw conflict(msg, 'insufficient_balance');
}
