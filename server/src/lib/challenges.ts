import { many, one, tx, type Db } from './db.js';
import { addDays, startOfWeek } from './dates.js';
import { familyToday, getFamily, type Family } from './family.js';
import { assigned, computeStreak, COUNTED, pointsEarnedBetween } from './gamification.js';
import { grantPrize, prizeLabel, prizeShort, type PrizeInput } from './badge-prizes.js';
import { notify, notifyAdults } from './notify/dispatch.js';

export type ChallengeKind = 'ontime_days' | 'perfect_week' | 'streak' | 'weekly_goal' | 'first_try';

/**
 * Reto de la semana (D76). Mide proporción y constancia, nunca volumen: un hijo con menos tareas puede ganar igual.
 * Cada hijo juega contra la meta; pueden ganar los dos.
 */
export const CHALLENGE_KINDS: Record<ChallengeKind, { label(goal: number): string; unit: string; defaultGoal: number; maxGoal: number }> = {
  ontime_days: { label: (n) => `Todas tus tareas a tiempo ${n} días`, unit: 'días', defaultGoal: 4, maxGoal: 7 },
  perfect_week: { label: () => 'Semana perfecta', unit: 'días', defaultGoal: 0, maxGoal: 0 },
  streak: { label: (n) => `Racha de ${n} días`, unit: 'días', defaultGoal: 5, maxGoal: 30 },
  weekly_goal: { label: () => 'Llegar a tu objetivo semanal', unit: 'puntos', defaultGoal: 0, maxGoal: 0 },
  first_try: { label: (n) => `${n} tareas a la primera`, unit: 'tareas', defaultGoal: 5, maxGoal: 50 },
};

export interface ChallengeRow {
  id: string; family_id: string; week_start: string; kind: ChallengeKind; goal: number;
  prize_kind: PrizeInput['kind'] | null; prize_points: number; prize_minutes: number; prize_text: string | null; prize_reward_id: string | null;
  repeat: boolean; closed_at: string | null;
}

export const challengeTitle = (c: Pick<ChallengeRow, 'kind' | 'goal'>) => CHALLENGE_KINDS[c.kind].label(c.goal);

export function challengePrize(c: ChallengeRow): PrizeInput | null {
  if (!c.prize_kind) return null;
  const p: PrizeInput = { kind: c.prize_kind };
  if (c.prize_kind === 'points') p.points = c.prize_points;
  if (c.prize_kind === 'screen') p.minutes = c.prize_minutes;
  if (c.prize_kind === 'text') p.text = c.prize_text ?? '';
  if (c.prize_kind === 'reward' && c.prize_reward_id) p.rewardId = c.prize_reward_id;
  return p;
}

export async function challengePrizeLabel(db: Db, c: ChallengeRow): Promise<string | null> {
  const p = challengePrize(c);
  if (!p) return null;
  const r = p.rewardId ? await one<{ title: string }>(db, 'SELECT title FROM rewards WHERE id = $1', [p.rewardId]) : null;
  return prizeLabel(p, r?.title);
}

/** Tareas con plazo de verdad: con hora límite y que marca el hijo (las de comprobar no tienen hora). */
const WITH_DEADLINE = `NOT t.check_mode AND (t.due_time IS NOT NULL OR t.due_time_weekend IS NOT NULL)`;

/** Progreso de un hijo en un reto, hasta hoy o hasta el domingo si la semana ya cerró. */
export async function challengeProgress(db: Db, fam: Family, c: ChallengeRow, userId: string): Promise<{ value: number; goal: number; counts: boolean }> {
  const weekEnd = addDays(c.week_start, 6);
  const today = familyToday(fam);
  const until = today < weekEnd ? today : weekEnd;
  const params = [userId, c.week_start, until];
  switch (c.kind) {
    case 'ontime_days': {
      const days = await many<{ ok: boolean }>(
        db,
        `SELECT bool_and(i.status IN ('approved','submitted') AND i.on_time IS TRUE) AS ok
           FROM task_instances i JOIN tasks t ON t.id = i.task_id
          WHERE i.due_date BETWEEN $2 AND $3 AND ${assigned('$1')} AND ${COUNTED} AND ${WITH_DEADLINE}
          GROUP BY i.due_date`,
        params,
      );
      return { value: days.filter((d) => d.ok).length, goal: c.goal, counts: days.length > 0 };
    }
    case 'perfect_week': {
      const days = await many<{ d: string; ok: boolean }>(
        db,
        `SELECT i.due_date AS d, bool_and(i.status IN ('approved','submitted')) AS ok
           FROM task_instances i
          WHERE i.due_date BETWEEN $2 AND $4 AND ${assigned('$1')} AND ${COUNTED}
          GROUP BY i.due_date`,
        [...params, weekEnd],
      );
      const goal = days.length;
      return { value: days.filter((d) => d.ok && d.d <= until).length, goal, counts: goal > 0 };
    }
    case 'streak':
      return { value: await computeStreak(db, userId, until), goal: c.goal, counts: true };
    case 'weekly_goal': {
      const u = await one<{ g: number }>(db, 'SELECT weekly_goal_points AS g FROM users WHERE id = $1', [userId]);
      const goal = u?.g ?? 0;
      return { value: await pointsEarnedBetween(db, userId, c.week_start, until, fam.timezone), goal, counts: goal > 0 };
    }
    case 'first_try': {
      const r = await one<{ n: number }>(
        db,
        `SELECT count(*)::int AS n FROM task_instances i
          WHERE i.status = 'approved' AND (i.assignee_id = $1 OR i.completed_by = $1) AND i.due_date BETWEEN $2 AND $3
            AND i.returned_at IS NULL AND i.review_outcome IS DISTINCT FROM 'partial'`,
        params,
      );
      return { value: r!.n, goal: c.goal, counts: true };
    }
  }
}

export const activeKids = (db: Db, familyId: string) =>
  many<{ id: string; display_name: string; avatar: string | null; color: string | null }>(
    db, `SELECT id, display_name, avatar, color FROM users WHERE family_id = $1 AND role = 'child' AND active ORDER BY created_at`, [familyId]);

/**
 * Cierra los retos de semanas ya terminadas: guarda el resultado de cada hijo, concede el premio a quien ganó y avisa.
 * Idempotente: el reto se bloquea y se marca cerrado en la misma transacción. Devuelve cuántos cerró.
 */
export async function closeChallenges(_db: Db, familyId: string): Promise<number> {
  const fam = await getFamily(_db, familyId);
  const today = familyToday(fam);
  const open = await many<{ id: string }>(_db, `SELECT id FROM challenges WHERE family_id = $1 AND closed_at IS NULL AND week_start + 7 <= $2::date`, [familyId, today]);
  let closed = 0;
  for (const { id } of open) {
    const done = await tx(async (db) => {
      const c = await one<ChallengeRow>(db, `SELECT *, week_start::text AS week_start FROM challenges WHERE id = $1 AND closed_at IS NULL FOR UPDATE`, [id]);
      if (!c) return false;
      const title = challengeTitle(c);
      const prize = challengePrize(c);
      const label = await challengePrizeLabel(db, c);
      const unit = CHALLENGE_KINDS[c.kind].unit;
      for (const k of await activeKids(db, familyId)) {
        const p = await challengeProgress(db, fam, c, k.id);
        const won = p.counts && p.value >= p.goal;
        const ins = await db.query(
          'INSERT INTO challenge_results(challenge_id, user_id, value, goal, counted, won) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',
          [c.id, k.id, p.value, p.goal, p.counts, won],
        );
        if (!ins.rowCount) continue;
        if (won) {
          const g = prize && label ? await grantPrize(db, { familyId, userId: k.id, source: 'challenge', challengeId: c.id, title: `Reto de la semana: ${title}`, prize: { ...prize, label } }) : null;
          await notify(db, { userId: k.id, event: 'badge', title: `🏆 Has ganado el reto de la semana: ${title}.${label ? ` Premio: ${prizeShort(label)}.` : ''}`, body: '', link: '/progreso', dedupeKey: `challenge:${c.id}:${k.id}` });
          if (g && label && (prize!.kind === 'text' || prize!.kind === 'reward')) {
            await notifyAdults(db, familyId, { event: 'badge_prize', title: `${k.display_name} ha ganado el reto de la semana: ${title}. Premio por cumplir: ${prizeShort(label)}.`, body: '', link: '/validar', dedupeKey: `challenge-adult:${g.id}` });
          }
        } else if (p.counts) {
          await notify(db, { userId: k.id, event: 'badge', emoji: '💪', title: `Esta semana llegaste a ${p.value} de ${p.goal} ${unit}. El lunes empieza un reto nuevo.`, body: '', link: '/progreso', dedupeKey: `challenge:${c.id}:${k.id}` });
        }
      }
      await db.query('UPDATE challenges SET closed_at = now() WHERE id = $1', [c.id]);
      if (c.repeat) {
        await db.query(
          `INSERT INTO challenges(family_id, week_start, kind, goal, prize_kind, prize_points, prize_minutes, prize_text, prize_reward_id, repeat, created_by)
           SELECT family_id, week_start + 7, kind, goal, prize_kind, prize_points, prize_minutes, prize_text, prize_reward_id, true, created_by
             FROM challenges WHERE id = $1 ON CONFLICT (family_id, week_start) DO NOTHING`,
          [c.id],
        );
      }
      return true;
    });
    if (done) closed++;
  }
  return closed;
}

export const weekOf = (fam: Family, which: 'current' | 'next') => {
  const ws = startOfWeek(familyToday(fam));
  return which === 'current' ? ws : addDays(ws, 7);
};
