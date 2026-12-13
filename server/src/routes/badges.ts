import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool, many, one, type Db } from '../lib/db.js';
import { requireAdult, requireUser } from '../lib/auth.js';
import { badRequest, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { ALL_BADGE_KEYS, badgeDescription, badgeInfo, badgeLabel, badgeName } from '../lib/gamification.js';
import { familyPrizes, prizeFor, setPrize, type PrizeInput } from '../lib/badge-prizes.js';
import { noticeChallenge, noticePrize } from '../lib/promo-notices.js';
import { customKey } from '../lib/custom-badges.js';
import { getFamily } from '../lib/family.js';
import { activeKids, CHALLENGE_KINDS, challengePrize, challengePrizeLabel, challengeProgress, challengeTitle, weekOf, type ChallengeKind, type ChallengeRow } from '../lib/challenges.js';

/** Premio de una chapa o de un reto, tal como lo manda el adulto. */
export const prizeBody = z
  .object({
    kind: z.enum(['points', 'screen', 'text', 'reward']),
    points: z.number().int().min(1).max(10000).optional(),
    minutes: z.number().int().min(1).max(1440).optional(),
    text: z.string().trim().min(1).max(200).optional(),
    rewardId: z.string().uuid().optional(),
  })
  .refine((b) => (b.kind === 'points' ? b.points : b.kind === 'screen' ? b.minutes : b.kind === 'text' ? b.text : b.rewardId) !== undefined, {
    message: 'completa el premio',
    path: ['kind'],
  });

export async function validatePrizeReward(db: Db, familyId: string, p: PrizeInput | null) {
  if (p?.kind !== 'reward') return;
  const r = await one(db, 'SELECT 1 FROM rewards WHERE id = $1 AND family_id = $2 AND active', [p.rewardId, familyId]);
  if (!r) throw badRequest('Esa recompensa no existe');
}

/** ¿Es una chapa de esta familia? Las del catálogo o las propias (sin archivar). */
async function knownBadge(db: Db, familyId: string, badge: string) {
  if (ALL_BADGE_KEYS.includes(badge)) return true;
  const m = /^custom:([0-9a-f-]{36})$/.exec(badge);
  if (!m) return false;
  return !!(await one(db, 'SELECT 1 FROM custom_badges WHERE id = $1 AND family_id = $2 AND archived_at IS NULL', [m[1], familyId]));
}

/** Avisa a los hijos del premio que acaba de quedar en una chapa (D78). */
async function announcePrize(db: Db, familyId: string, badge: string) {
  const prize = await prizeFor(db, familyId, badge);
  if (!prize) return;
  const m = /^custom:(.+)$/.exec(badge);
  const title = m ? (await one<{ title: string }>(db, 'SELECT title FROM custom_badges WHERE id = $1', [m[1]]))?.title : badgeName(badge);
  if (title) await noticePrize(db, familyId, badge, title, prize.label);
}

export default async function badgeRoutes(app: FastifyInstance) {
  // Catálogo con el premio de cada chapa, para la pantalla de los adultos.
  app.get('/api/badge-prizes', async (req) => {
    const u = requireAdult(req);
    const db = getPool();
    const prizes = await familyPrizes(db, u.familyId);
    const fam = await getFamily(db, u.familyId);
    const catalog = ALL_BADGE_KEYS.map((key) => {
      const i = badgeInfo(key)!;
      return { key, family: i.family, title: i.title, icon: i.icon, tier: i.tier, name: badgeName(key), description: badgeDescription(key, fam.currency), prize: prizes.get(key) ?? null };
    });
    return { prizes: Object.fromEntries(prizes), catalog };
  });

  app.put('/api/badge-prizes/:badge', async (req) => {
    const u = requireAdult(req);
    const { badge } = z.object({ badge: z.string().min(1).max(60) }).parse(req.params);
    const body = z.union([prizeBody, z.object({ kind: z.null() })]).parse(req.body);
    const db = getPool();
    if (!(await knownBadge(db, u.familyId, badge))) throw badRequest('Esa chapa no existe', 'unknown_badge');
    const prize = body.kind === null ? null : (body as PrizeInput);
    await validatePrizeReward(db, u.familyId, prize);
    await setPrize(db, u.familyId, badge, prize, u.id);
    if (prize) await announcePrize(db, u.familyId, badge);
    await audit(db, u.familyId, u.id, prize ? 'badge.prize_set' : 'badge.prize_clear', 'badge', null, { badge, kind: prize?.kind ?? null });
    return { prizes: Object.fromEntries(await familyPrizes(db, u.familyId)) };
  });

  // Chapas propias (solo adultos).
  const listCustom = async (db: Db, familyId: string) => {
    const prizes = await familyPrizes(db, familyId);
    const rows = await many(
      db,
      `SELECT c.id, c.title, c.task_id, t.title AS task_title, c.rule, c.goal, c.archived_at
         FROM custom_badges c JOIN tasks t ON t.id = c.task_id
        WHERE c.family_id = $1 AND c.archived_at IS NULL ORDER BY c.created_at`,
      [familyId],
    );
    return rows.map((r) => {
      const p = prizes.get(customKey(r.id));
      return { id: r.id, title: r.title, taskId: r.task_id, taskTitle: r.task_title, rule: r.rule, goal: r.goal, prize: p ?? null, archivedAt: r.archived_at };
    });
  };

  const customBody = z.object({
    title: z.string().trim().min(1).max(40),
    taskId: z.string().uuid(),
    rule: z.enum(['streak_ok', 'done_count']),
    goal: z.number().int().min(1).max(365),
    prize: prizeBody.nullable().optional(),
  });

  async function checkTask(db: Db, familyId: string, taskId: string, rule: string) {
    const t = await one(db, 'SELECT due_time, due_time_weekend, check_mode FROM tasks WHERE id = $1 AND family_id = $2', [taskId, familyId]);
    if (!t) throw badRequest('Esa tarea no existe');
    if (rule === 'streak_ok' && !t.check_mode && !t.due_time && !t.due_time_weekend) {
      throw badRequest('Esa tarea no tiene hora límite. Ponle una para contar las veces a tiempo', 'task_without_due_time');
    }
  }

  app.get('/api/custom-badges', async (req) => {
    const u = requireAdult(req);
    return { badges: await listCustom(getPool(), u.familyId) };
  });

  app.post('/api/custom-badges', async (req) => {
    const u = requireAdult(req);
    const b = customBody.parse(req.body);
    const db = getPool();
    await checkTask(db, u.familyId, b.taskId, b.rule);
    await validatePrizeReward(db, u.familyId, (b.prize ?? null) as PrizeInput | null);
    const row = await one(db, 'INSERT INTO custom_badges(family_id, title, task_id, rule, goal, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [u.familyId, b.title, b.taskId, b.rule, b.goal, u.id]);
    if (b.prize) {
      await setPrize(db, u.familyId, customKey(row.id), b.prize as PrizeInput, u.id);
      await announcePrize(db, u.familyId, customKey(row.id));
    }
    await audit(db, u.familyId, u.id, 'badge.custom_create', 'custom_badge', row.id, { rule: b.rule, goal: b.goal });
    return { id: row.id, badges: await listCustom(db, u.familyId) };
  });

  app.patch('/api/custom-badges/:id', async (req) => {
    const u = requireAdult(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const b = customBody.partial().parse(req.body);
    const db = getPool();
    const cur = await one(db, 'SELECT * FROM custom_badges WHERE id = $1 AND family_id = $2 AND archived_at IS NULL', [id, u.familyId]);
    if (!cur) throw notFound('Esa chapa no existe');
    const next = { title: b.title ?? cur.title, taskId: b.taskId ?? cur.task_id, rule: b.rule ?? cur.rule, goal: b.goal ?? cur.goal };
    await checkTask(db, u.familyId, next.taskId, next.rule);
    await db.query('UPDATE custom_badges SET title = $2, task_id = $3, rule = $4, goal = $5 WHERE id = $1', [id, next.title, next.taskId, next.rule, next.goal]);
    if (b.prize !== undefined) {
      await validatePrizeReward(db, u.familyId, b.prize as PrizeInput | null);
      await setPrize(db, u.familyId, customKey(id), b.prize as PrizeInput | null, u.id);
      if (b.prize) await announcePrize(db, u.familyId, customKey(id));
    }
    await audit(db, u.familyId, u.id, 'badge.custom_update', 'custom_badge', id, {});
    return { badges: await listCustom(db, u.familyId) };
  });

  // Archivar: deja de contar, pero quien ya la ganó la conserva, con su premio.
  app.delete('/api/custom-badges/:id', async (req) => {
    const u = requireAdult(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const db = getPool();
    const r = await db.query('UPDATE custom_badges SET archived_at = now() WHERE id = $1 AND family_id = $2 AND archived_at IS NULL', [id, u.familyId]);
    if (!r.rowCount) throw notFound('Esa chapa no existe');
    await audit(db, u.familyId, u.id, 'badge.custom_archive', 'custom_badge', id, {});
    return { badges: await listCustom(db, u.familyId) };
  });

  app.post('/api/custom-badges/:id/restore', async (req) => {
    const u = requireAdult(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const db = getPool();
    const r = await db.query('UPDATE custom_badges SET archived_at = NULL WHERE id = $1 AND family_id = $2 AND archived_at IS NOT NULL', [id, u.familyId]);
    if (!r.rowCount) throw notFound('Esa chapa no existe');
    await audit(db, u.familyId, u.id, 'badge.custom_restore', 'custom_badge', id, {});
    return { badges: await listCustom(db, u.familyId) };
  });

  // Reto de la semana.
  const challengeView = async (db: Db, c: ChallengeRow | null | undefined, adult: boolean) => {
    if (!c) return null;
    const label = await challengePrizeLabel(db, c);
    return {
      id: c.id, weekStart: c.week_start, kind: c.kind, goal: c.goal, title: challengeTitle(c), unit: CHALLENGE_KINDS[c.kind].unit,
      prize: label ? { kind: c.prize_kind, label } : null,
      ...(adult ? { prizeInput: challengePrize(c), repeat: c.repeat } : {}),
      closed: !!c.closed_at,
    };
  };
  const loadChallenge = (db: Db, familyId: string, week: string) =>
    one<ChallengeRow>(db, `SELECT *, week_start::text AS week_start FROM challenges WHERE family_id = $1 AND week_start = $2`, [familyId, week]);

  app.get('/api/challenge', async (req) => {
    const u = requireUser(req);
    const db = getPool();
    const fam = await getFamily(db, u.familyId);
    const adult = u.role !== 'child';
    const current = await loadChallenge(db, u.familyId, weekOf(fam, 'current'));
    const next = adult ? await loadChallenge(db, u.familyId, weekOf(fam, 'next')) : null;
    // Sin clasificación, cada hijo solo ve lo suyo.
    let kids = await activeKids(db, u.familyId);
    if (u.role === 'child' && !fam.leaderboard_enabled) kids = kids.filter((k) => k.id === u.id);
    const kidRows = current
      ? await Promise.all(kids.map(async (k) => ({ ...k, ...(await challengeProgress(db, fam, current, k.id)) })))
      : [];
    const history = await many(
      db,
      `SELECT c.week_start::text AS week_start, c.kind, c.goal,
              COALESCE(array_agg(u.display_name ORDER BY u.display_name) FILTER (WHERE r.won), '{}') AS winners
         FROM challenges c LEFT JOIN challenge_results r ON r.challenge_id = c.id LEFT JOIN users u ON u.id = r.user_id
        WHERE c.family_id = $1 AND c.closed_at IS NOT NULL
        GROUP BY c.id ORDER BY c.week_start DESC LIMIT 6`,
      [u.familyId],
    );
    return {
      current: await challengeView(db, current, adult),
      next: await challengeView(db, next, adult),
      kids: kidRows,
      history: history.map((h) => ({ week_start: h.week_start, title: challengeTitle(h), winners: h.winners })),
    };
  });

  app.put('/api/challenge', async (req) => {
    const u = requireAdult(req);
    const b = z.object({
      week: z.enum(['current', 'next']),
      kind: z.enum(['ontime_days', 'perfect_week', 'streak', 'weekly_goal', 'first_try']),
      goal: z.number().int().min(1).max(50).optional(),
      prize: prizeBody.nullable(),
      repeat: z.boolean().default(false),
    }).parse(req.body);
    const db = getPool();
    const fam = await getFamily(db, u.familyId);
    const k = CHALLENGE_KINDS[b.kind as ChallengeKind];
    const goal = k.maxGoal === 0 ? 0 : Math.min(b.goal ?? k.defaultGoal, k.maxGoal);
    const p = b.prize as PrizeInput | null;
    await validatePrizeReward(db, u.familyId, p);
    const week = weekOf(fam, b.week);
    const r = await db.query(
      `INSERT INTO challenges(family_id, week_start, kind, goal, prize_kind, prize_points, prize_minutes, prize_text, prize_reward_id, repeat, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (family_id, week_start) DO UPDATE SET kind = EXCLUDED.kind, goal = EXCLUDED.goal, prize_kind = EXCLUDED.prize_kind,
         prize_points = EXCLUDED.prize_points, prize_minutes = EXCLUDED.prize_minutes, prize_text = EXCLUDED.prize_text,
         prize_reward_id = EXCLUDED.prize_reward_id, repeat = EXCLUDED.repeat
       WHERE challenges.closed_at IS NULL`,
      [u.familyId, week, b.kind, goal, p?.kind ?? null, p?.kind === 'points' ? p.points : 0, p?.kind === 'screen' ? p.minutes : 0,
        p?.kind === 'text' ? p.text : null, p?.kind === 'reward' ? p.rewardId : null, b.repeat, u.id],
    );
    if (!r.rowCount) throw badRequest('Ese reto ya está cerrado', 'challenge_closed');
    await audit(db, u.familyId, u.id, 'challenge.set', 'challenge', null, { week, kind: b.kind, goal });
    const saved = await loadChallenge(db, u.familyId, week);
    // El reto de la semana que viene aún no cuenta: solo se avisa del de esta semana (D78).
    if (saved && b.week === 'current') await noticeChallenge(db, u.familyId, saved.id, challengeTitle(saved), await challengePrizeLabel(db, saved));
    return { challenge: await challengeView(db, saved, true) };
  });

  app.delete('/api/challenge/:week', async (req) => {
    const u = requireAdult(req);
    const { week } = z.object({ week: z.enum(['current', 'next']) }).parse(req.params);
    const db = getPool();
    const fam = await getFamily(db, u.familyId);
    const ws = weekOf(fam, week);
    const r = await db.query('DELETE FROM challenges WHERE family_id = $1 AND week_start = $2 AND closed_at IS NULL', [u.familyId, ws]);
    if (!r.rowCount) throw notFound('No hay reto esa semana');
    await audit(db, u.familyId, u.id, 'challenge.delete', 'challenge', null, { week: ws });
    return { ok: true };
  });

  // Vitrina: las chapas y retos ganados de los hermanos (solo si la familia tiene la clasificación activada).
  app.get('/api/badges/showcase', async (req) => {
    const u = requireUser(req);
    const db = getPool();
    const fam = await getFamily(db, u.familyId);
    const wins = await many<{ user_id: string; n: number }>(
      db,
      `SELECT r.user_id, count(*)::int AS n FROM challenge_results r JOIN challenges c ON c.id = r.challenge_id
        WHERE c.family_id = $1 AND r.won AND c.week_start >= $2::date - 42 GROUP BY r.user_id`,
      [u.familyId, weekOf(fam, 'current')],
    );
    const winsOf = (id: string) => wins.find((w) => w.user_id === id)?.n ?? 0;
    const myWins = winsOf(u.id);
    if (u.role === 'child' && !fam.leaderboard_enabled) return { enabled: false, siblings: [], myWins };
    const kids = (await activeKids(db, u.familyId)).filter((k) => k.id !== u.id);
    const owned = await many<{ user_id: string; badge: string }>(db, 'SELECT user_id, badge FROM user_badges WHERE user_id = ANY($1::uuid[])', [kids.map((k) => k.id)]);
    const siblings = kids.map((k) => {
      const tiers = owned.filter((o) => o.user_id === k.id).map((o) => badgeLabel(o.badge).tier);
      return { ...k, oro: tiers.filter((t) => t === 'oro').length, plata: tiers.filter((t) => t === 'plata').length, bronce: tiers.filter((t) => t === 'bronce').length, wins: winsOf(k.id) };
    });
    return { enabled: true, siblings, myWins };
  });
}
