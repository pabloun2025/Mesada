import { many, one, type Db } from './db.js';
import { addDays, startOfWeek } from './dates.js';
import { notify, notifyAdults } from './notify/dispatch.js';
import { grantPrize, prizeFor, prizeShort, voidBadgePrize } from './badge-prizes.js';
import { currentCustomBadges, customBadgeValue, customNames } from './custom-badges.js';
import { LIFETIME_POINTS_SQL } from './ledger.js';
import { fmtMoney } from './currency.js';

export const LEVEL_TITLES = ['Novato', 'Aprendiz', 'Colaborador', 'Constante', 'Fiable', 'Experto', 'Crack', 'Maestro', 'Referente', 'Leyenda'];

/** Nivel según puntos ganados de por vida: nivel n requiere 25·(n-1)² puntos. */
export function levelFor(lifetime: number) {
  const level = Math.floor(Math.sqrt(Math.max(0, lifetime) / 25)) + 1;
  const floor = 25 * (level - 1) ** 2;
  const next = 25 * level ** 2;
  return {
    level,
    title: LEVEL_TITLES[Math.min(level - 1, LEVEL_TITLES.length - 1)],
    current: lifetime - floor,
    needed: next - floor,
    nextAt: next,
  };
}

export type BadgeStats = {
  approved: number;
  streak: number;
  ontimeRun: number;
  perfectWeeks: number;
  firstTry: number;
  goalWeeks: number;
  savingsCents: number;
  redemptions: number;
};

export type BadgeTier = 'bronce' | 'plata' | 'oro';
export type BadgeFamily = {
  id: string;
  title: string;
  icon: string;
  unit: string;
  metric: keyof BadgeStats;
  tiers: Array<{ key: string; tier: BadgeTier | null; threshold: number }>;
  taskBased: boolean;
};

const tiers = (keys: [string, string, string], t: [number, number, number]) =>
  (['bronce', 'plata', 'oro'] as const).map((tier, i) => ({ key: keys[i], tier, threshold: t[i] }));

/** Catálogo de chapas (D76). Las claves antiguas se conservan: ninguna se renombra ni se borra. */
export const BADGE_FAMILIES: BadgeFamily[] = [
  { id: 'first_task', title: 'Primera tarea', icon: 'Footprints', unit: 'tareas aprobadas', metric: 'approved', tiers: [{ key: 'first_task', tier: null, threshold: 1 }], taskBased: true },
  { id: 'constancia', title: 'Constancia', icon: 'ListChecks', unit: 'tareas aprobadas', metric: 'approved', tiers: tiers(['tasks_10', 'tasks_50', 'tasks_100'], [10, 50, 100]), taskBased: true },
  { id: 'racha', title: 'Racha', icon: 'Flame', unit: 'días de racha', metric: 'streak', tiers: tiers(['streak_3', 'streak_7', 'streak_30'], [3, 7, 30]), taskBased: true },
  { id: 'puntualidad', title: 'Puntualidad', icon: 'AlarmClock', unit: 'tareas a tiempo', metric: 'ontimeRun', tiers: tiers(['ontime_5', 'ontime_15', 'ontime_40'], [5, 15, 40]), taskBased: true },
  { id: 'semana', title: 'Semana perfecta', icon: 'CalendarCheck', unit: 'semanas perfectas', metric: 'perfectWeeks', tiers: tiers(['perfect_week_1', 'perfect_week_4', 'perfect_week_12'], [1, 4, 12]), taskBased: true },
  { id: 'primera', title: 'A la primera', icon: 'Target', unit: 'tareas a la primera', metric: 'firstTry', tiers: tiers(['first_try_10', 'first_try_30', 'first_try_75'], [10, 30, 75]), taskBased: true },
  { id: 'objetivo', title: 'Objetivo semanal', icon: 'Flag', unit: 'semanas con el objetivo', metric: 'goalWeeks', tiers: tiers(['weekly_goal', 'weekly_goal_4', 'weekly_goal_12'], [1, 4, 12]), taskBased: true },
  { id: 'ahorro', title: 'Ahorrador', icon: 'PiggyBank', unit: 'en la hucha', metric: 'savingsCents', tiers: tiers(['saver', 'saver_50', 'saver_100'], [1000, 5000, 10000]), taskBased: false },
  { id: 'first_reward', title: 'Primera recompensa', icon: 'Gift', unit: 'recompensas canjeadas', metric: 'redemptions', tiers: [{ key: 'first_reward', tier: null, threshold: 1 }], taskBased: false },
];

const BY_KEY = new Map(BADGE_FAMILIES.flatMap((f) => f.tiers.map((t) => [t.key, { fam: f, ...t }] as const)));

/** Familia, título y grado de una clave de chapa del catálogo (null si no existe). */
export function badgeInfo(key: string) {
  const b = BY_KEY.get(key);
  return b ? { family: b.fam.id, title: b.fam.title, tier: b.tier, threshold: b.threshold, unit: b.fam.unit, icon: b.fam.icon, metric: b.fam.metric } : null;
}

export function badgeLabel(key: string): { family: string; tier: string | null } {
  const b = BY_KEY.get(key);
  return { family: b?.fam.id ?? key, tier: b?.tier ?? null };
}

/** «Chapa de plata en Puntualidad» o, en las sueltas, «Chapa Primera tarea». */
export function badgeName(key: string): string {
  const b = BY_KEY.get(key);
  if (!b) return 'Chapa';
  return b.tier ? `Chapa de ${b.tier} en ${b.fam.title}` : `Chapa ${b.fam.title}`;
}

/** Texto de lo que pide una chapa, con los importes en la moneda de la familia. */
export function badgeDescription(key: string, currency: string): string {
  const b = BY_KEY.get(key);
  if (!b) return '';
  if (b.fam.metric === 'savingsCents') return `${fmtMoney(b.threshold, currency)} ${b.fam.unit}`;
  if (b.threshold !== 1) return `${b.threshold} ${b.fam.unit}`;
  // «1 tarea aprobada», «1 semana perfecta»: cada palabra en plural pasa a singular.
  const one = b.fam.unit.split(' ').map((w) => ({ tareas: 'tarea', aprobadas: 'aprobada', semanas: 'semana', perfectas: 'perfecta', recompensas: 'recompensa', canjeadas: 'canjeada' } as Record<string, string>)[w] ?? w).join(' ');
  return `1 ${one}`;
}

export const ALL_BADGE_KEYS = [...BY_KEY.keys()];

export async function lifetimePoints(db: Db, userId: string) {
  const r = await one<{ p: number }>(
    db,
    `SELECT ${LIFETIME_POINTS_SQL} AS p FROM points_ledger WHERE user_id = $1`,
    [userId],
  );
  return r!.p;
}

export async function pointsEarnedBetween(db: Db, userId: string, from: string, to: string, tz: string) {
  const r = await one<{ p: number }>(
    db,
    `SELECT COALESCE(SUM(delta),0)::int AS p FROM points_ledger
      WHERE user_id = $1 AND kind IN ('task','bonus','adjustment')
        AND (created_at AT TIME ZONE $4)::date BETWEEN $2 AND $3`,
    [userId, from, to, tz],
  );
  return r!.p;
}

/**
 * Racha: días consecutivos con al menos una tarea hecha. Los días sin tareas asignadas son neutros
 * (no suman ni rompen). Se rompe un día que tenía tareas y no se hizo ninguna. Hoy solo suma si ya hay algo hecho.
 */
export async function computeStreak(db: Db, userId: string, today: string): Promise<number> {
  const from = addDays(today, -400);
  const rows = await many<{ d: string; assigned: number; done: number }>(
    db,
    `SELECT i.due_date AS d,
            count(*)::int AS assigned,
            count(*) FILTER (WHERE i.status IN ('submitted','approved') AND (i.assignee_id = $1 OR i.completed_by = $1))::int AS done
       FROM task_instances i JOIN tasks t ON t.id = i.task_id
      WHERE i.due_date BETWEEN $2 AND $3
        AND NOT i.is_extra AND i.repeat_no = 1 AND i.status <> 'skipped' -- «No aplica» es neutro
        AND (t.recurrence <> 'as_needed' OR i.completed_by = $1) -- lo opcional no rompe la racha
        AND (i.assignee_id = $1 OR (i.assignee_id IS NULL AND (i.completed_by = $1 OR EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = i.task_id AND a.user_id = $1))))
      GROUP BY i.due_date`,
    [userId, from, today],
  );
  const byDay = new Map(rows.map((r) => [r.d, r]));
  let streak = 0;
  for (let d = today; d >= from; d = addDays(d, -1)) {
    const r = byDay.get(d);
    if (!r || r.assigned === 0) continue; // neutro
    if (r.done > 0) streak++;
    else if (d === today) continue; // hoy aún hay tiempo
    else break;
  }
  return streak;
}

/** De quién es una instancia (asignada, hecha por él o de la bolsa común en la que está). */
export const ASSIGNED = `(i.assignee_id = $U OR i.completed_by = $U OR (i.assignee_id IS NULL AND EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = i.task_id AND a.user_id = $U)))`;
/** Lo que cuenta para el % cumplido y el «hoy»: ni los trabajos extra, ni las repeticiones, ni «No aplica», ni las de «cuando haga falta» aún sin hacer. */
export const COUNTED = `NOT i.is_extra AND i.repeat_no = 1 AND i.status <> 'skipped' AND NOT (i.status = 'pending' AND EXISTS (SELECT 1 FROM tasks tn WHERE tn.id = i.task_id AND tn.recurrence = 'as_needed'))`;
export const assigned = (param: string) => ASSIGNED.replaceAll('$U', param);

/** Chapas que se ganan con tareas hechas: son las únicas que se retiran al desmarcar una tarea (D55). */
export const TASK_BADGES = BADGE_FAMILIES.filter((f) => f.taskBased).flatMap((f) => f.tiers.map((t) => t.key));

/** Las cifras de las que salen las chapas. */
export async function badgeStats(db: Db, userId: string, today: string, tz: string, weeklyGoal: number): Promise<BadgeStats> {
  const weekStart = startOfWeek(today);
  const s = (await one<Omit<BadgeStats, 'streak' | 'goalWeeks'>>(
    db,
    `SELECT
       (SELECT count(*) FROM task_instances WHERE status = 'approved' AND (assignee_id = $1 OR completed_by = $1))::int AS approved,
       (SELECT count(*) FROM redemptions WHERE user_id = $1 AND status IN ('approved','delivered'))::int AS redemptions,
       (SELECT COALESCE(SUM(delta_cents),0) FROM money_ledger WHERE user_id = $1 AND account = 'savings')::int AS "savingsCents",
       (SELECT count(*) FROM task_instances WHERE status = 'approved' AND (assignee_id = $1 OR completed_by = $1)
           AND returned_at IS NULL AND review_outcome IS DISTINCT FROM 'partial')::int AS "firstTry",
       (SELECT count(*) FROM task_instances x WHERE x.status = 'approved' AND x.on_time IS NOT NULL AND (x.assignee_id = $1 OR x.completed_by = $1)
           AND x.completed_at > COALESCE((SELECT max(y.completed_at) FROM task_instances y
                 WHERE y.status = 'approved' AND y.on_time = false AND (y.assignee_id = $1 OR y.completed_by = $1)), '-infinity'))::int AS "ontimeRun",
       (SELECT count(*) FROM (
          SELECT date_trunc('week', i.due_date)::date AS w
            FROM task_instances i
           WHERE i.due_date >= $3::date - 400 AND i.due_date < $2 AND ${assigned('$1')} AND ${COUNTED}
           GROUP BY 1 HAVING bool_and(i.status = 'approved')) pw)::int AS "perfectWeeks"`,
    [userId, weekStart, today],
  ))!;
  const streak = await computeStreak(db, userId, today);
  let goalWeeks = 0;
  if (weeklyGoal > 0) {
    const g = await one<{ n: number }>(
      db,
      `SELECT count(*)::int AS n FROM (
         SELECT date_trunc('week', (created_at AT TIME ZONE $2)::date) AS w, SUM(delta) AS p
           FROM points_ledger WHERE user_id = $1 AND kind IN ('task','bonus','adjustment')
          GROUP BY 1 HAVING SUM(delta) >= $3) gw`,
      [userId, tz, weeklyGoal],
    );
    goalWeeks = g!.n;
  }
  return { ...s, streak, goalWeeks };
}

/** Claves de las chapas del catálogo que se cumplen con estas cifras. */
export function badgesFor(stats: BadgeStats): string[] {
  return BADGE_FAMILIES.flatMap((f) => f.tiers.filter((t) => stats[f.metric] >= t.threshold).map((t) => t.key));
}

/** Chapas que se cumplen ahora mismo. */
async function currentBadges(db: Db, userId: string, today: string, tz: string, weeklyGoal: number): Promise<string[]> {
  return badgesFor(await badgeStats(db, userId, today, tz, weeklyGoal));
}

/** Avisa de chapas recién ganadas y concede su premio, si lo tienen. */
export async function announceBadges(db: Db, userId: string, keys: string[], names: Record<string, string> = {}) {
  const u = await one<{ family_id: string; display_name: string; currency: string }>(
    db, 'SELECT u.family_id, u.display_name, f.currency FROM users u JOIN families f ON f.id = u.family_id WHERE u.id = $1', [userId]);
  if (!u) return;
  for (const b of keys) {
    const name = names[b] ?? badgeName(b);
    const prize = await prizeFor(db, u.family_id, b);
    const granted = prize ? await grantPrize(db, { familyId: u.family_id, userId, source: 'badge', badge: b, title: name, prize }) : null;
    const tail = prize && granted ? ` Premio: ${prizeShort(prize.label)}.` : '';
    await notify(db, { userId, event: 'badge', title: `🏅 ${name}.${tail}`, body: names[b] ? '' : badgeDescription(b, u.currency), link: '/progreso', dedupeKey: `badge:${userId}:${b}` });
    if (prize && granted && (prize.kind === 'text' || prize.kind === 'reward')) {
      await notifyAdults(db, u.family_id, {
        event: 'badge_prize',
        title: `${u.display_name} ha ganado la ${name.replace(/^Chapa/, 'chapa')}. Premio por cumplir: ${prizeShort(prize.label)}.`,
        body: '',
        link: '/validar',
        dedupeKey: `badge-adult:${granted.id}`,
      });
    }
  }
}

/**
 * Evalúa y concede insignias nuevas. Devuelve las concedidas.
 * `sourceInstanceId`: la tarea que las provoca; se anota para poder retirarlas si esa tarea se desmarca.
 */
export async function evaluateBadges(db: Db, userId: string, today: string, tz: string, weeklyGoal: number, sourceInstanceId: string | null = null): Promise<string[]> {
  const custom = await currentCustomBadges(db, userId);
  const earned = [...(await currentBadges(db, userId, today, tz, weeklyGoal)), ...custom.met];
  if (!earned.length) return [];
  const r = await db.query(
    `INSERT INTO user_badges(user_id, badge, source_instance_id) SELECT $1, unnest($2::text[]), $3 ON CONFLICT DO NOTHING RETURNING badge`,
    [userId, earned, sourceInstanceId],
  );
  const fresh = r.rows.map((x) => x.badge as string);
  if (fresh.length) await announceBadges(db, userId, fresh, custom.names);
  return fresh;
}

/**
 * Al desmarcar una tarea: retira las insignias que ESA tarea concedió y que, sin ella, ya no se cumplen.
 * Las que se ganaron antes con otras tareas (o por otro motivo, como canjear o ahorrar) no se tocan,
 * y las que siguen cumpliéndose gracias a otras tareas se quedan. Devuelve las retiradas.
 */
export async function revokeBadgesFrom(db: Db, userId: string, instanceId: string, today: string, tz: string, weeklyGoal: number): Promise<string[]> {
  const still = await currentBadges(db, userId, today, tz, weeklyGoal);
  // Chapas propias que dio esta tarea (también si ya se archivaron): ¿se siguen cumpliendo sin ella?
  const mineCustom = await many<{ badge: string; task_id: string; rule: 'streak_ok' | 'done_count'; goal: number }>(
    db,
    `SELECT b.badge, c.task_id, c.rule, c.goal FROM user_badges b JOIN custom_badges c ON b.badge = 'custom:' || c.id
      WHERE b.user_id = $1 AND b.source_instance_id = $2`,
    [userId, instanceId],
  );
  const revocable = [...TASK_BADGES];
  for (const c of mineCustom) {
    revocable.push(c.badge);
    if ((await customBadgeValue(db, userId, c)) >= c.goal) still.push(c.badge);
  }
  const r = await db.query(
    `DELETE FROM user_badges WHERE user_id = $1 AND source_instance_id = $2 AND badge = ANY($3::text[]) AND badge <> ALL($4::text[]) RETURNING badge`,
    [userId, instanceId, revocable, still],
  );
  const revoked = r.rows.map((x) => x.badge as string);
  // Las que siguen cumpliéndose pasan a apoyarse en otra tarea hecha (si no, al desmarcar esa quedarían sin sostén).
  await db.query(
    `UPDATE user_badges SET source_instance_id = (
       SELECT id FROM task_instances WHERE id <> $2 AND status = 'approved' AND (assignee_id = $1 OR completed_by = $1) ORDER BY completed_at DESC NULLS LAST LIMIT 1)
      WHERE user_id = $1 AND source_instance_id = $2 AND badge = ANY($3::text[])`,
    [userId, instanceId, revocable],
  );
  // El aviso de «Chapa…» ya no es verdad: se quita (si la vuelve a ganar, se avisa de nuevo).
  if (revoked.length) await withdrawBadges(db, userId, instanceId, revoked, await customNames(db, revoked));
  return revoked;
}

/** Quita el aviso de las chapas retiradas, anula su premio y, si lo tenían, avisa de la retirada. */
export async function withdrawBadges(db: Db, userId: string, instanceId: string, keys: string[], names: Record<string, string> = {}) {
  await db.query('DELETE FROM notifications WHERE user_id = $1 AND dedupe_key = ANY($2::text[])', [userId, keys.map((b) => `badge:${userId}:${b}`)]);
  const t = await one<{ family_id: string; title: string }>(
    db, 'SELECT i.family_id, t.title FROM task_instances i JOIN tasks t ON t.id = i.task_id WHERE i.id = $1', [instanceId]);
  if (!t) return;
  for (const b of keys) {
    const g = await voidBadgePrize(db, { familyId: t.family_id, userId, badge: b, actorId: null });
    if (!g) continue;
    const name = (names[b] ?? badgeName(b)).replace(/^Chapa/, 'chapa');
    await notify(db, { userId, event: 'badge', emoji: '↩️', title: `Se ha retirado la ${name} porque se desmarcó la tarea «${t.title}».`, body: '', link: '/progreso', dedupeKey: `badge-off:${g.id}` });
  }
}
