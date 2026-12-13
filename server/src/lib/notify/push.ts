import webpush from 'web-push';
import { config } from '../config.js';
import { getPool, many, one, tx, type Db } from '../db.js';

/** Encendido solo con las dos claves VAPID configuradas en el servidor. */
export const pushEnabled = () => Boolean(config.push.publicKey && config.push.privateKey);

export interface PushMessage {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  payload: string;
}
/** Envía un aviso a un móvil y devuelve el código HTTP del servicio de avisos (201 = entregado). */
export type PushSender = (m: PushMessage) => Promise<number>;

const webPushSender: PushSender = async (m) => {
  try {
    const r = await webpush.sendNotification({ endpoint: m.endpoint, keys: m.keys }, m.payload, {
      TTL: 24 * 3600,
      vapidDetails: { subject: config.push.subject || config.appBaseUrl || 'mailto:avisos@juniorinc.app', publicKey: config.push.publicKey, privateKey: config.push.privateKey },
    });
    return r.statusCode;
  } catch (e) {
    return (e as { statusCode?: number }).statusCode ?? 0;
  }
};
let sender: PushSender = webPushSender;
/** Las pruebas cambian el envío real por uno falso: nunca sale un aviso real desde las pruebas. */
export function setPushSender(s: PushSender | null) {
  sender = s ?? webPushSender;
}

/** Encola el aviso push si la persona tiene algún móvil con los avisos activados. Va dentro de la transacción del aviso. */
export async function queuePush(db: Db, userId: string, m: { title: string; body: string; link: string | null; notBefore: Date }) {
  if (!pushEnabled()) return;
  await db.query(
    `INSERT INTO push_outbox(user_id, title, body, link, not_before)
     SELECT $1, $2, $3, $4, $5 WHERE EXISTS (SELECT 1 FROM push_subscriptions WHERE user_id = $1)`,
    [userId, m.title, m.body, m.link, m.notBefore],
  );
}

/**
 * Envía los avisos push pendientes. Un aviso que no llega no se reintenta: la campana de la app ya lo tiene.
 * Si el servicio responde que el móvil ya no existe (404/410), se borra esa suscripción. Devuelve cuántos avisos ha tratado.
 */
export async function processPush(opts: { now?: Date; limit?: number } = {}) {
  if (!pushEnabled()) return 0;
  const now = opts.now ?? new Date();
  let done = 0;
  for (let i = 0; i < (opts.limit ?? 50); i++) {
    const job = await tx(async (c) => {
      const row = await one<{ id: string; user_id: string; title: string; body: string; link: string | null }>(
        c,
        `SELECT id, user_id, title, body, link FROM push_outbox WHERE status = 'pending' AND not_before <= $1 ORDER BY not_before LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [now],
      );
      if (row) await c.query(`UPDATE push_outbox SET status = 'sent' WHERE id = $1`, [row.id]);
      return row;
    });
    if (!job) break;
    done++;
    const subs = await many<{ id: string; endpoint: string; p256dh: string; auth: string }>(getPool(), 'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1', [job.user_id]);
    const payload = JSON.stringify({ title: job.title, body: job.body, link: job.link ?? '/' });
    for (const s of subs) {
      const status = await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth }, payload });
      if (status === 404 || status === 410) await getPool().query('DELETE FROM push_subscriptions WHERE id = $1', [s.id]);
      else if (status >= 200 && status < 300) await getPool().query('UPDATE push_subscriptions SET last_used_at = now() WHERE id = $1', [s.id]);
    }
  }
  // Lo enviado no se guarda: solo hace falta unos días para no repetir.
  await getPool().query(`DELETE FROM push_outbox WHERE status = 'sent' AND created_at < now() - interval '7 days'`);
  return done;
}
