import { createHash } from 'node:crypto';
import { many, type Db } from './db.js';
import { prizeShort } from './badge-prizes.js';
import { activeKids } from './challenges.js';
import { notify } from './notify/dispatch.js';

/*
 * D78: los hijos se enteran al momento de los premios y promociones que ponen los padres.
 * Antes solo se enteraban al ganar; un premio que no se conoce no motiva.
 */

const short = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12);

/** Premio nuevo o cambiado en una chapa. La clave lleva el premio: guardar lo mismo dos veces no repite. */
export async function noticePrize(db: Db, familyId: string, badgeKey: string, badgeTitle: string, prizeLabel: string) {
  for (const k of await activeKids(db, familyId)) {
    await notify(db, {
      userId: k.id, event: 'promo', emoji: '🎁',
      title: `Nuevo premio: «${badgeTitle}» → ${prizeShort(prizeLabel)}`,
      link: '/progreso', dedupeKey: `promo:prize:${badgeKey}:${short(prizeLabel)}:${k.id}`,
    });
  }
}

/** Reto de la semana en curso: un aviso por reto, aunque se retoque después. */
export async function noticeChallenge(db: Db, familyId: string, challengeId: string, title: string, prizeLabel: string | null) {
  for (const k of await activeKids(db, familyId)) {
    await notify(db, {
      userId: k.id, event: 'promo', emoji: '🏆',
      title: `Reto de la semana: ${title}.${prizeLabel ? ` Premio: ${prizeShort(prizeLabel)}.` : ''}`,
      link: '/progreso', dedupeKey: `promo:challenge:${challengeId}:${k.id}`,
    });
  }
}

/** Promoción «solo hoy» de una tarea: a los hijos que la tienen asignada. */
export async function noticePromotion(db: Db, familyId: string, p: { id: string; taskId: string; title: string; points: number }) {
  const kids = await many<{ id: string }>(
    db,
    `SELECT u.id FROM task_assignees a JOIN users u ON u.id = a.user_id
      WHERE a.task_id = $1 AND u.family_id = $2 AND u.role = 'child' AND u.active`,
    [p.taskId, familyId],
  );
  for (const k of kids) {
    await notify(db, {
      userId: k.id, event: 'promo', emoji: '⚡',
      title: `Solo hoy: «${p.title}» vale ${p.points} puntos`,
      link: '/', dedupeKey: `promo:task:${p.id}:${k.id}`,
    });
  }
}
