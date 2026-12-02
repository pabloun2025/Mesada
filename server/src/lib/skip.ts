import { settleTaskBlocks } from './screen-sessions.js';
import { getPool, one, tx } from './db.js';
import type { AuthUser } from './auth.js';
import { badRequest, conflict, notFound } from './errors.js';
import { familyToday, getFamily } from './family.js';
import { audit } from './audit.js';
import { evaluateBadges } from './gamification.js';
import { checkInstance } from './check-tasks.js';

/**
 * «No aplica»: ese día la tarea no tocaba (no hubo cole, estaba fuera…). No suma ni resta,
 * y no cuenta para el % cumplido, la racha, las chapas ni el reto. Se puede deshacer.
 * Solo sobre tareas aún sin hacer: lo hecho se desmarca o se revisa por su camino.
 */
export async function skipInstance(adult: AuthUser, instanceId: string, skip: boolean) {
  const head = await one<{ check_mode: boolean }>(
    getPool(),
    `SELECT t.check_mode FROM task_instances i JOIN tasks t ON t.id = i.task_id WHERE i.id = $1 AND i.family_id = $2`,
    [instanceId, adult.familyId],
  );
  if (!head) throw notFound('Tarea no encontrada');
  if (head.check_mode) {
    if (skip) return checkInstance(adult, instanceId, 'na');
    throw badRequest('En las tareas de comprobación elige «Cumplida» o «No cumplida»', 'check_task');
  }
  return tx(async (db) => {
    const fam = await getFamily(db, adult.familyId);
    const today = familyToday(fam);
    const inst = await one<any>(
      db,
      `SELECT i.*, t.title FROM task_instances i JOIN tasks t ON t.id = i.task_id WHERE i.id = $1 AND i.family_id = $2 FOR UPDATE OF i`,
      [instanceId, adult.familyId],
    );
    if (!inst) throw notFound('Tarea no encontrada');
    if (inst.is_extra) throw badRequest('Los trabajos extra no se pueden marcar como «No aplica»', 'extra');
    if (inst.due_date > today) throw badRequest('Esta tarea todavía no toca', 'not_due');
    if (skip) {
      if (inst.status === 'skipped') return { id: inst.id, status: 'skipped', duplicate: true };
      if (!['pending', 'expired', 'rejected'].includes(inst.status)) throw conflict('Esta tarea ya está hecha o revisada', 'already_done');
      await db.query(
        `UPDATE task_instances SET status = 'skipped', reviewed_by = $2, reviewed_at = now(), review_note = 'No aplica', review_outcome = NULL WHERE id = $1`,
        [inst.id, adult.id],
      );
    } else {
      if (inst.status !== 'skipped') return { id: inst.id, status: inst.status, duplicate: true };
      await db.query(
        `UPDATE task_instances SET status = CASE WHEN due_date < $2 THEN 'expired' ELSE 'pending' END, reviewed_by = NULL, reviewed_at = NULL, review_note = NULL WHERE id = $1`,
        [inst.id, today],
      );
    }
    await audit(db, adult.familyId, adult.id, skip ? 'task.skip' : 'task.unskip', 'task_instance', inst.id, { title: inst.title });
    const kid: string | null = inst.assignee_id;
    if (kid && skip) {
      const goal = (await one<{ weekly_goal_points: number }>(db, 'SELECT weekly_goal_points FROM users WHERE id=$1', [kid]))!.weekly_goal_points;
      await evaluateBadges(db, kid, today, fam.timezone, goal);
      // «No aplica» también cuenta para «Primero las tareas» (D77).
      await settleTaskBlocks(db, kid);
    }
    const st = await one<{ status: string }>(db, 'SELECT status FROM task_instances WHERE id = $1', [inst.id]);
    return { id: inst.id, status: st!.status, duplicate: false };
  });
}
