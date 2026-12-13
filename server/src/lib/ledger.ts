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
  if (inserted && e.deltaCents < 0 && (e.account ?? 'available') === 'available') await coverFromSavings(db, e.familyId, e.userId, e.createdBy ?? null);
  return { id: r.rows[0]?.id as string | undefined, duplicate: !inserted };
}

/**
 * Si el saldo queda en negativo y el hijo tiene ahorros, lo que falta se saca de sus metas (de la más antigua a la
 * más nueva). Solo se usa lo que puso el propio hijo: el interés y los aportes de padres y parientes no se tocan.
 * Solo en el modelo de un solo saldo (D84). Devuelve los céntimos cubiertos.
 */
export async function coverFromSavings(db: Db, familyId: string, userId: string, createdBy: string | null): Promise<number> {
  const fam = await one<{ points_instant: boolean }>(db, 'SELECT points_instant FROM families WHERE id = $1', [familyId]);
  if (!fam?.points_instant) return 0;
  let debt = -(await moneyBalance(db, userId));
  if (debt <= 0) return 0;
  const goals = await many<{ id: string; title: string; own: number }>(
    db,
    `SELECT g.id, g.title,
            COALESCE(SUM(l.delta_cents) FILTER (WHERE l.kind NOT IN ('interest','interest_forfeit','goal_match','goal_gift','goal_reversal')),0)::int AS own
       FROM savings_goals g LEFT JOIN money_ledger l ON l.goal_id = g.id AND l.account = 'savings'
      WHERE g.user_id = $1 AND g.status = 'active' AND NOT g.archived
      GROUP BY g.id ORDER BY g.created_at, g.id`,
    [userId],
  );
  let covered = 0;
  for (const g of goals) {
    if (debt <= 0) break;
    const take = Math.min(debt, g.own);
    if (take <= 0) continue;
    const note = `Sacado de «${g.title}» para cubrir el saldo`;
    await db.query(
      `INSERT INTO money_ledger(family_id, user_id, account, delta_cents, kind, ref_id, note, created_by, goal_id)
       VALUES ($1,$2,'savings',$3,'transfer',$4,$5,$6,$4), ($1,$2,'available',$7,'transfer',$4,$5,$6,NULL)`,
      [familyId, userId, -take, g.id, note, createdBy, take],
    );
    debt -= take;
    covered += take;
  }
  if (covered > 0) {
    await audit(db, familyId, createdBy, 'savings.cover', 'user', userId, { cents: covered, for: userId });
  }
  return covered;
}

/** Barrido: cubre con ahorros las deudas que ya existían (o que entraron por otro camino). Devuelve cuántos hijos. */
export async function coverAllDebts(): Promise<number> {
  const rows = await many<{ user_id: string; family_id: string }>(
    getPool(),
    `SELECT l.user_id, l.family_id FROM money_ledger l JOIN families f ON f.id = l.family_id AND f.points_instant
      GROUP BY l.user_id, l.family_id
     HAVING SUM(l.delta_cents) FILTER (WHERE l.account = 'available') < 0 AND SUM(l.delta_cents) FILTER (WHERE l.account = 'savings') > 0`,
  );
  let n = 0;
  for (const r of rows) {
    const c = await tx(async (db) => { await lockUser(db, r.user_id); return coverFromSavings(db, r.family_id, r.user_id, null); });
    if (c > 0) n++;
  }
  return n;
}

export function ensureNonNegative(balance: number, msg: string) {
  if (balance < 0) throw conflict(msg, 'insufficient_balance');
}
