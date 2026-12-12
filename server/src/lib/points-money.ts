import { many, one, tx, type Db } from './db.js';
import { familyToday, getFamily, type Family } from './family.js';
import { addMoney, addPoints, lockUser, moneyBalance, pointsBalance } from './ledger.js';
import { capStatus } from './cap.js';
import { applyAutoSave } from './savings.js';

/**
 * D84 · Los puntos son dinero al momento. Tras cada movimiento de puntos, el saldo de puntos pasa a la cuenta
 * de dinero al cambio de la familia. Con tope, lo que lo pasa se queda en puntos «guardados» hasta que haya hueco
 * (lo recoge la tarea periódica). Si el saldo de puntos queda en negativo (tarea desmarcada, premio, pantalla),
 * se descuenta su valor del dinero y se devuelve el hueco del tope.
 */
export async function syncPointsToMoney(db: Db, familyId: string, userId: string, fam?: Family) {
  const f = fam ?? (await getFamily(db, familyId));
  if (!f.points_instant || f.rate_cents === 0) return { points: 0, cents: 0 };
  const bal = await pointsBalance(db, userId);
  if (bal === 0) return { points: 0, cents: 0 };
  const cap = await capStatus(db, f, userId, familyToday(f));
  let points: number;
  let cents: number;
  if (bal > 0) {
    // Solo los puntos que valen céntimos enteros; el resto (si el cambio no es exacto) espera.
    const roomPoints = cap.remaining == null ? bal : Math.floor((cap.remaining * f.rate_points) / f.rate_cents);
    const usable = Math.min(bal, roomPoints);
    cents = Math.floor((usable * f.rate_cents) / f.rate_points);
    if (cents <= 0) return { points: 0, cents: 0 };
    points = Math.ceil((cents * f.rate_points) / f.rate_cents);
  } else {
    points = bal;
    cents = -Math.ceil((-bal * f.rate_cents) / f.rate_points);
  }
  const use = await one<{ id: string }>(db, "INSERT INTO cap_uses (family_id, user_id, kind, cap_week, points, cents) VALUES ($1,$2,'conversion',$3,$4,$5) RETURNING id", [familyId, userId, cap.weekStart, points, cents]);
  await addPoints(db, { familyId, userId, delta: -points, kind: 'conversion', note: points > 0 ? 'Puntos a dinero' : 'Puntos descontados del dinero' });
  await addMoney(db, { familyId, userId, deltaCents: cents, kind: 'conversion', note: points > 0 ? `${points} puntos` : `${-points} puntos descontados` });
  // El ahorro automático de las metas se aplica a cada ingreso (antes, a cada cierre), sin avisar cada vez.
  if (cents > 0) await applyAutoSave(db, familyId, userId, use!.id, cents, f.currency, null, true);
  return { points, cents };
}

/** Puntos que el hijo puede gastar (premios, pantalla): los guardados más lo que vale su dinero. */
export async function spendablePoints(db: Db, fam: Family, userId: string) {
  const pts = await pointsBalance(db, userId);
  if (!fam.points_instant || fam.rate_cents === 0) return pts;
  const money = Math.max(0, await moneyBalance(db, userId));
  return pts + Math.floor((money * fam.rate_points) / fam.rate_cents);
}

/** Tarea periódica: pasa a dinero los puntos guardados en cuanto el tope de la semana nueva deja hueco. */
export async function sweepPoints(db: Db, familyId: string) {
  const fam = await getFamily(db, familyId);
  if (!fam.points_instant || fam.rate_cents === 0) return 0;
  const kids = await many<{ user_id: string }>(db,
    `SELECT l.user_id FROM points_ledger l JOIN users u ON u.id = l.user_id
      WHERE l.family_id = $1 AND u.role = 'child' AND u.active GROUP BY l.user_id HAVING SUM(l.delta) <> 0`, [familyId]);
  let n = 0;
  for (const k of kids) {
    const r = await tx(async (c) => {
      await lockUser(c, k.user_id);
      return syncPointsToMoney(c, familyId, k.user_id, fam);
    });
    if (r.points !== 0) n++;
  }
  return n;
}

export async function pointsTotal(db: Db, fam: Family, userId: string) {
  const r = await one<{ m: number; p: number }>(db,
    `SELECT (SELECT COALESCE(SUM(delta_cents),0) FROM money_ledger WHERE user_id = $1 AND account = 'available')::int AS m,
            (SELECT COALESCE(SUM(delta),0) FROM points_ledger WHERE user_id = $1)::int AS p`, [userId]);
  return r!.p + (fam.rate_cents === 0 ? 0 : Math.floor((r!.m * fam.rate_points) / fam.rate_cents));
}
