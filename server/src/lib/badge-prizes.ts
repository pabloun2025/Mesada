import { many, one, type Db } from './db.js';
import { addPoints } from './ledger.js';
import { addScreen } from './screen.js';

/** Premio que el adulto pone a una chapa o a un reto. */
export type PrizeInput = { kind: 'points' | 'screen' | 'text' | 'reward'; points?: number; minutes?: number; text?: string; rewardId?: string };
export type PrizeView = { kind: PrizeInput['kind']; label: string };
export type StoredPrize = PrizeView & PrizeInput;

/** Texto del premio con el formato de los bonos: «+15 puntos extra», «+20 min de pantalla», el texto o «Premio: X». */
export function prizeLabel(p: PrizeInput, rewardTitle?: string | null): string {
  switch (p.kind) {
    case 'points': return `+${p.points ?? 0} puntos extra`;
    case 'screen': return `+${p.minutes ?? 0} min de pantalla`;
    case 'text': return p.text ?? '';
    case 'reward': return rewardTitle ? `Premio: ${rewardTitle}` : 'Premio del catálogo';
  }
}

/** Para los avisos: «Premio: X» sin repetir «Premio:». */
export const prizeShort = (label: string) => label.replace(/^Premio: /, '');

interface PrizeRow { badge: string; kind: PrizeInput['kind']; points: number; minutes: number; text: string | null; reward_id: string | null; reward_title: string | null }

const toStored = (r: PrizeRow): StoredPrize => {
  const p: PrizeInput = { kind: r.kind };
  if (r.kind === 'points') p.points = r.points;
  if (r.kind === 'screen') p.minutes = r.minutes;
  if (r.kind === 'text') p.text = r.text ?? '';
  if (r.kind === 'reward' && r.reward_id) p.rewardId = r.reward_id;
  return { ...p, label: prizeLabel(p, r.reward_title) };
};

const PRIZE_SELECT = `SELECT p.badge, p.kind, p.points, p.minutes, p.text, p.reward_id, r.title AS reward_title
  FROM badge_prizes p LEFT JOIN rewards r ON r.id = p.reward_id`;

/** Premios de todas las chapas de la familia, por clave. */
export async function familyPrizes(db: Db, familyId: string): Promise<Map<string, StoredPrize>> {
  const rows = await many<PrizeRow>(db, `${PRIZE_SELECT} WHERE p.family_id = $1`, [familyId]);
  return new Map(rows.map((r) => [r.badge, toStored(r)]));
}

export async function prizeFor(db: Db, familyId: string, badge: string): Promise<StoredPrize | null> {
  const r = await one<PrizeRow>(db, `${PRIZE_SELECT} WHERE p.family_id = $1 AND p.badge = $2`, [familyId, badge]);
  return r ? toStored(r) : null;
}

/** Guarda (o borra, con null) el premio de una chapa. Lo ya concedido no cambia: la concesión guarda su copia. */
export async function setPrize(db: Db, familyId: string, badge: string, prize: PrizeInput | null, actorId: string) {
  if (!prize) {
    await db.query('DELETE FROM badge_prizes WHERE family_id = $1 AND badge = $2', [familyId, badge]);
    return;
  }
  await db.query(
    `INSERT INTO badge_prizes(family_id, badge, kind, points, minutes, text, reward_id, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (family_id, badge) DO UPDATE SET kind = EXCLUDED.kind, points = EXCLUDED.points, minutes = EXCLUDED.minutes,
       text = EXCLUDED.text, reward_id = EXCLUDED.reward_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [familyId, badge, prize.kind, prize.kind === 'points' ? prize.points ?? 0 : 0, prize.kind === 'screen' ? prize.minutes ?? 0 : 0,
      prize.kind === 'text' ? prize.text ?? '' : null, prize.kind === 'reward' ? prize.rewardId ?? null : null, actorId],
  );
}

/**
 * Concede el premio de una chapa o de un reto. Una chapa solo tiene una concesión viva por hijo; si se retiró y se
 * vuelve a ganar, la clave de idempotencia lleva el número de vez para que los puntos o minutos vuelvan a entrar.
 */
export async function grantPrize(db: Db, g: {
  familyId: string; userId: string; source: 'badge' | 'challenge'; badge?: string; challengeId?: string; title: string;
  prize: PrizeInput & { label: string }; actorId?: string | null;
}) {
  const p = g.prize;
  const points = p.kind === 'points' ? p.points ?? 0 : 0;
  const minutes = p.kind === 'screen' ? p.minutes ?? 0 : 0;
  const conflict = g.source === 'badge'
    ? 'ON CONFLICT (user_id, badge) WHERE badge IS NOT NULL AND voided_at IS NULL DO NOTHING'
    : 'ON CONFLICT (challenge_id, user_id) WHERE challenge_id IS NOT NULL AND voided_at IS NULL DO NOTHING';
  const grant = await one<{ id: string }>(
    db,
    `INSERT INTO bonus_grants(family_id, user_id, task_id, instance_id, task_title, kind, points, minutes, label, reward_id, surprise, source, badge, challenge_id)
     VALUES ($1,$2,NULL,NULL,$3,$4,$5,$6,$7,$8,false,$9,$10,$11) ${conflict} RETURNING *`,
    [g.familyId, g.userId, g.title, p.kind, points, minutes, p.label, p.kind === 'reward' ? p.rewardId ?? null : null, g.source, g.badge ?? null, g.challengeId ?? null],
  );
  if (!grant) return null; // ya concedido
  const base = g.source === 'badge' ? `badge:${g.userId}:${g.badge}` : `challenge:${g.challengeId}:${g.userId}`;
  const n = g.source === 'badge'
    ? (await one<{ n: number }>(db, 'SELECT count(*)::int AS n FROM bonus_grants WHERE user_id = $1 AND badge = $2', [g.userId, g.badge]))!.n
    : 1;
  const key = n <= 1 ? base : `${base}:${n}`;
  if (points) await addPoints(db, { familyId: g.familyId, userId: g.userId, delta: points, kind: 'bonus', note: g.title, createdBy: g.actorId ?? null, idempotencyKey: key });
  if (minutes) await addScreen(db, { familyId: g.familyId, userId: g.userId, delta: minutes, kind: 'bonus', note: g.title, createdBy: g.actorId ?? null, idempotencyKey: `${key}:min` });
  return grant;
}

/** Al retirar una chapa (D55): anula su premio y devuelve los puntos o minutos. Devuelve la concesión anulada. */
export async function voidBadgePrize(db: Db, v: { familyId: string; userId: string; badge: string; actorId: string | null }) {
  const g = await one<{ id: string; points: number; minutes: number; task_title: string }>(
    db,
    'SELECT * FROM bonus_grants WHERE user_id = $1 AND badge = $2 AND voided_at IS NULL FOR UPDATE',
    [v.userId, v.badge],
  );
  if (!g) return null;
  await db.query('UPDATE bonus_grants SET voided_at = now() WHERE id = $1', [g.id]);
  const note = `Corrección: premio de «${g.task_title}» anulado`;
  if (g.points) await addPoints(db, { familyId: v.familyId, userId: v.userId, delta: -g.points, kind: 'adjustment', note, createdBy: v.actorId, idempotencyKey: `badge-rev:${g.id}`, reversesEarning: true });
  if (g.minutes) await addScreen(db, { familyId: v.familyId, userId: v.userId, delta: -g.minutes, kind: 'adjustment', note, createdBy: v.actorId, idempotencyKey: `badge-min-rev:${g.id}` });
  return g;
}
