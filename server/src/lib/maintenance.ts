import { config } from './config.js';
import { getPool, many } from './db.js';
import { absoluteLink, sendSystemEmail } from './notify/dispatch.js';
import { eraseFamily } from './privacy.js';
import { backupsInfo, inactiveFamilies } from './storage-info.js';

const madridDay = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(d);
const longDate = (d: Date) => new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'long', year: 'numeric' }).format(d);

/**
 * Copias atrasadas (más de 26 h sin copia local o externa): un correo al día a quien administra.
 * Devuelve si las copias están atrasadas. Sin nombres de familias ni datos: solo fechas.
 */
export async function runBackupAlert(now = new Date()): Promise<boolean> {
  const info = backupsInfo(now);
  if (!info || (!info.localStale && !info.r2Stale)) return false;
  const what = [info.localStale ? 'la copia diaria del servidor' : null, info.r2Stale ? 'la copia externa cifrada' : null].filter(Boolean).join(' y ');
  const last = info.newestLocalAt ? `La última copia del servidor es del ${longDate(new Date(info.newestLocalAt))}.` : 'No hay ninguna copia en el servidor.';
  const admins = await many<{ id: string; family_id: string; email: string }>(getPool(),
    `SELECT id, family_id, email FROM users WHERE is_superadmin AND active AND email IS NOT NULL`);
  for (const a of admins) {
    await sendSystemEmail(getPool(), {
      familyId: a.family_id, userId: a.id, to: a.email, event: 'backup_stale',
      subject: 'Junior Inc.: las copias de seguridad están atrasadas',
      body: `Hace más de ${info.staleHours} horas que no se hace ${what}. ${last} Revisa Administración › Sistema.`,
      link: absoluteLink('/administracion') ?? '/administracion',
      dedupeKey: `backup-stale:${madridDay(now)}:${a.id}`,
    });
  }
  return true;
}

/**
 * Familias inactivas (sin entrar en N meses, 6 por defecto): se avisa por correo a sus adultos y, si en 30 días
 * nadie entra, se borran del todo. Entrar después del aviso lo anula. La familia de la administración nunca se borra.
 */
export async function runInactiveFamilies(now = new Date()): Promise<{ noticed: number; erased: number }> {
  const r = config.retention;
  if (!r.inactiveAutoErase) return { noticed: 0, erased: 0 };
  const db = getPool();
  let noticed = 0;
  let erased = 0;
  for (const f of await inactiveFamilies(r.inactiveFamilyMonths, undefined, now)) {
    const notice = f.notice_at ? new Date(f.notice_at) : null;
    const valid = notice && notice > new Date(f.last_use);
    if (valid && now.getTime() - notice.getTime() >= r.inactiveNoticeDays * 86_400_000) {
      const res = await eraseFamily(f.id);
      // Constancia sin el nombre ni datos de nadie.
      await db.query(`INSERT INTO admin_audit(actor_id, action, data) VALUES (NULL, 'family.erase_inactive_auto', $1)`,
        [JSON.stringify({ members: res.users, photos: res.photos, lastUse: f.last_use })]);
      erased++;
      continue;
    }
    if (valid) continue;
    await db.query('UPDATE families SET inactive_notice_at = $2 WHERE id = $1', [f.id, now]);
    const when = longDate(new Date(now.getTime() + r.inactiveNoticeDays * 86_400_000));
    const adults = await many<{ id: string; email: string }>(db,
      `SELECT id, email FROM users WHERE family_id = $1 AND role = 'adult' AND active AND email IS NOT NULL`, [f.id]);
    for (const a of adults) {
      await sendSystemEmail(db, {
        familyId: f.id, userId: a.id, to: a.email, event: 'inactive_notice',
        subject: 'Junior Inc.: vuestra familia se borrará si no entráis',
        body: `Hace más de ${r.inactiveFamilyMonths} meses que nadie de «${f.name}» entra en Junior Inc. Para no guardar datos que ya no usáis, la familia se borrará el ${when} con todo su historial. Si queréis seguir, basta con entrar una vez antes de esa fecha. Si queréis llevaros los datos, descargadlos en Ajustes › Privacidad.`,
        link: absoluteLink('/') ?? '/',
        dedupeKey: `inactive-notice:${f.id}:${madridDay(now)}:${a.id}`,
      });
    }
    noticed++;
  }
  return { noticed, erased };
}

/** Una vez al día, de 9 a 11 (Madrid): copias y familias inactivas. Idempotente. */
let lastRun = '';
export async function maybeDailyMaintenance(now = new Date()) {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Madrid' }).format(now));
  const day = madridDay(now);
  if (h < 9 || h >= 11 || lastRun === day) return null;
  lastRun = day;
  return { backupsStale: await runBackupAlert(now), inactive: await runInactiveFamilies(now) };
}
