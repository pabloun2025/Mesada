import { many, type Db } from './db.js';

/**
 * Chapas propias (D76): el adulto elige una tarea, una regla y una meta.
 * - `streak_ok`: veces seguidas bien hechas. En una tarea con hora límite, a tiempo; en una de comprobar, «Cumplida».
 *   Rompe la cuenta una hecha tarde, una vencida o una «No cumplida». «No aplica» y lo aún sin decidir no cuentan.
 * - `done_count`: veces hechas y aprobadas, sin más.
 */
export type CustomRule = 'streak_ok' | 'done_count';
export interface CustomBadgeRow { id: string; title: string; task_id: string; task_title: string; rule: CustomRule; goal: number; archived_at: string | null }

export const customKey = (id: string) => `custom:${id}`;
export const customName = (title: string) => `Chapa ${title}`;
export const customUnit = (rule: CustomRule) => (rule === 'streak_ok' ? 'seguidas' : 'veces');

const MINE = `(i.assignee_id = $1 OR i.completed_by = $1)`;

/** Valor actual de una chapa propia para un hijo. */
export async function customBadgeValue(db: Db, userId: string, b: Pick<CustomBadgeRow, 'task_id' | 'rule'>): Promise<number> {
  if (b.rule === 'done_count') {
    const r = await many<{ n: number }>(db, `SELECT count(*)::int AS n FROM task_instances i WHERE i.task_id = $2 AND ${MINE} AND i.status = 'approved'`, [userId, b.task_id]);
    return r[0].n;
  }
  const r = await many<{ n: number }>(
    db,
    `WITH mine AS (
       SELECT i.due_date, i.status, i.on_time FROM task_instances i
        WHERE i.task_id = $2 AND ${MINE} AND NOT i.is_extra AND i.repeat_no = 1),
     lastbad AS (
       SELECT max(due_date) AS d FROM mine WHERE (status = 'approved' AND on_time = false) OR status IN ('expired','declined'))
     SELECT count(*)::int AS n FROM mine, lastbad
      WHERE status = 'approved' AND on_time IS NOT FALSE AND (lastbad.d IS NULL OR due_date > lastbad.d)`,
    [userId, b.task_id],
  );
  return r[0].n;
}

/** Chapas propias sin archivar de las tareas de este hijo. */
export async function customBadgesFor(db: Db, userId: string): Promise<CustomBadgeRow[]> {
  return many<CustomBadgeRow>(
    db,
    `SELECT c.id, c.title, c.task_id, t.title AS task_title, c.rule, c.goal, c.archived_at
       FROM custom_badges c JOIN tasks t ON t.id = c.task_id JOIN users u ON u.id = $1 AND u.family_id = c.family_id
      WHERE c.archived_at IS NULL
        AND (EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = c.task_id AND a.user_id = $1)
             OR EXISTS (SELECT 1 FROM task_instances i WHERE i.task_id = c.task_id AND ${MINE}))
      ORDER BY c.created_at`,
    [userId],
  );
}

/** Claves de las chapas propias que este hijo cumple ahora mismo. */
export async function currentCustomBadges(db: Db, userId: string): Promise<{ met: string[]; names: Record<string, string> }> {
  const rows = await customBadgesFor(db, userId);
  const met: string[] = [];
  const names: Record<string, string> = {};
  for (const b of rows) {
    names[customKey(b.id)] = customName(b.title);
    if ((await customBadgeValue(db, userId, b)) >= b.goal) met.push(customKey(b.id));
  }
  return { met, names };
}

/** Nombres de chapas propias (también archivadas) para los avisos. */
export async function customNames(db: Db, keys: string[]): Promise<Record<string, string>> {
  const ids = keys.filter((k) => k.startsWith('custom:')).map((k) => k.slice(7));
  if (!ids.length) return {};
  const rows = await many<{ id: string; title: string }>(db, 'SELECT id, title FROM custom_badges WHERE id = ANY($1::uuid[])', [ids]);
  return Object.fromEntries(rows.map((r) => [customKey(r.id), customName(r.title)]));
}
