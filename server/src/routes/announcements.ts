import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool, many, one, tx } from '../lib/db.js';
import { requireAdult, requireUser } from '../lib/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/notify/dispatch.js';

/** Emojis que puede elegir el adulto: alegres y fáciles de reconocer en la tarjeta de Hoy. */
export const ANNOUNCEMENT_EMOJIS = ['🎁', '🏆', '⭐', '🎮', '🍕', '🎬', '📣'] as const;
/** Tope de anuncios vivos por familia (abusos, D52). */
export const MAX_LIVE_ANNOUNCEMENTS = 20;

const body = z.object({
  emoji: z.enum(ANNOUNCEMENT_EMOJIS),
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().max(300).optional().default(''),
  recipients: z.union([z.literal('all'), z.array(z.string().uuid()).min(1).max(20)]),
  days: z.number().int().min(1).max(30).default(7),
});

const LIVE = 'a.removed_at IS NULL AND a.until > now()';

export default async function announcementRoutes(app: FastifyInstance) {
  app.get('/api/announcements', async (req) => {
    const u = requireUser(req);
    const db = getPool();
    if (u.role === 'child') {
      const rows = await many(
        db,
        `SELECT a.id, a.emoji, a.title, a.body, a.until, a.created_at FROM announcements a
           JOIN announcement_recipients r ON r.announcement_id = a.id
          WHERE r.user_id = $1 AND a.family_id = $2 AND r.dismissed_at IS NULL AND ${LIVE}
          ORDER BY a.created_at DESC`,
        [u.id, u.familyId],
      );
      return { announcements: rows };
    }
    if (u.isRelative) throw forbidden('Como pariente puedes ver y animar, pero no cambiar esto');
    const rows = await many(
      db,
      `SELECT a.id, a.emoji, a.title, a.body, a.until, a.created_at,
              COALESCE(json_agg(json_build_object('id', u.id, 'name', u.display_name, 'seen', r.dismissed_at IS NOT NULL) ORDER BY u.created_at)
                FILTER (WHERE u.id IS NOT NULL), '[]') AS recipients
         FROM announcements a
         LEFT JOIN announcement_recipients r ON r.announcement_id = a.id
         LEFT JOIN users u ON u.id = r.user_id
        WHERE a.family_id = $1 AND ${LIVE}
        GROUP BY a.id ORDER BY a.created_at DESC`,
      [u.familyId],
    );
    return { announcements: rows };
  });

  app.post('/api/announcements', async (req) => {
    const u = requireAdult(req);
    const b = body.parse(req.body);
    return tx(async (db) => {
      const kids = await many<{ id: string }>(db, `SELECT id FROM users WHERE family_id = $1 AND role = 'child' AND active`, [u.familyId]);
      const ids = new Set(kids.map((k) => k.id));
      const to = b.recipients === 'all' ? [...ids] : [...new Set(b.recipients)];
      if (!to.length || to.some((id) => !ids.has(id))) throw badRequest('Elige a qué hijos va el anuncio', 'bad_recipients');
      // Bloquea la familia para que dos envíos a la vez no se salten el tope.
      await db.query('SELECT 1 FROM families WHERE id = $1 FOR UPDATE', [u.familyId]);
      const live = (await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM announcements a WHERE a.family_id = $1 AND ${LIVE}`, [u.familyId]))!.n;
      if (live >= MAX_LIVE_ANNOUNCEMENTS) throw conflict(`Ya hay ${MAX_LIVE_ANNOUNCEMENTS} anuncios a la vista. Retira alguno antes de poner otro`, 'announcement_cap');
      const a = await one<{ id: string; until: string }>(
        db,
        `INSERT INTO announcements(family_id, created_by, emoji, title, body, until)
         VALUES ($1,$2,$3,$4,$5, now() + make_interval(days => $6)) RETURNING id, until`,
        [u.familyId, u.id, b.emoji, b.title, b.body, b.days],
      );
      for (const id of to) {
        await db.query('INSERT INTO announcement_recipients(announcement_id, user_id) VALUES ($1,$2)', [a!.id, id]);
        await notify(db, { userId: id, event: 'promo', emoji: b.emoji, title: b.title, body: b.body, link: '/', dedupeKey: `promo:announcement:${a!.id}:${id}` });
      }
      await audit(db, u.familyId, u.id, 'announcement.create', 'announcement', a!.id, { recipients: to.length, days: b.days });
      return { announcement: { id: a!.id, until: a!.until } };
    });
  });

  app.post('/api/announcements/:id/dismiss', async (req) => {
    const u = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const r = await getPool().query(
      `UPDATE announcement_recipients SET dismissed_at = COALESCE(dismissed_at, now())
        WHERE announcement_id = $1 AND user_id = $2`,
      [id, u.id],
    );
    if (!r.rowCount) throw notFound('Ese anuncio no existe');
    return { ok: true };
  });

  app.delete('/api/announcements/:id', async (req) => {
    const u = requireAdult(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const db = getPool();
    const r = await db.query('UPDATE announcements SET removed_at = now() WHERE id = $1 AND family_id = $2 AND removed_at IS NULL', [id, u.familyId]);
    if (!r.rowCount) throw notFound('Ese anuncio no existe');
    await audit(db, u.familyId, u.id, 'announcement.remove', 'announcement', id, {});
    return { ok: true };
  });

  app.post('/api/announcements/:id/restore', async (req) => {
    const u = requireAdult(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const db = getPool();
    const r = await db.query('UPDATE announcements SET removed_at = NULL WHERE id = $1 AND family_id = $2 AND removed_at IS NOT NULL', [id, u.familyId]);
    if (!r.rowCount) throw notFound('Ese anuncio no existe');
    await audit(db, u.familyId, u.id, 'announcement.restore', 'announcement', id, {});
    return { ok: true };
  });
}
