-- D77: «Primero las tareas». Un descanso de pantalla sin fecha de fin que se termina solo cuando el hijo hace unas tareas.
ALTER TABLE screen_blocks ALTER COLUMN ends_on DROP NOT NULL;
ALTER TABLE screen_blocks DROP CONSTRAINT IF EXISTS screen_blocks_kind_check;
ALTER TABLE screen_blocks ADD CONSTRAINT screen_blocks_kind_check CHECK (kind IN ('days','window','tasks'));
ALTER TABLE screen_blocks DROP CONSTRAINT IF EXISTS screen_blocks_check;
ALTER TABLE screen_blocks ADD CONSTRAINT screen_blocks_check CHECK (ends_on IS NULL OR ends_on >= starts_on);
ALTER TABLE screen_blocks DROP CONSTRAINT IF EXISTS screen_blocks_check1;
ALTER TABLE screen_blocks ADD CONSTRAINT screen_blocks_check1 CHECK (
  (kind = 'window' AND window_start IS NOT NULL AND window_end IS NOT NULL AND window_start < window_end)
  OR (kind IN ('days','tasks') AND window_start IS NULL AND window_end IS NULL));
-- Solo el de tareas va sin fecha de fin.
ALTER TABLE screen_blocks DROP CONSTRAINT IF EXISTS screen_blocks_ends_on_tasks;
ALTER TABLE screen_blocks ADD CONSTRAINT screen_blocks_ends_on_tasks CHECK ((kind = 'tasks') = (ends_on IS NULL));
-- Uno abierto por hijo: evita dos listas a la vez (y la carrera de dos adultos creándolo).
CREATE UNIQUE INDEX IF NOT EXISTS screen_blocks_tasks_open ON screen_blocks (user_id) WHERE kind = 'tasks' AND status = 'active';

-- Se guarda la tarea, no una ocurrencia: así cuenta la que haga a partir del día en que se puso.
CREATE TABLE IF NOT EXISTS screen_block_tasks (
  block_id uuid NOT NULL REFERENCES screen_blocks(id) ON DELETE CASCADE,
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  position smallint NOT NULL,
  PRIMARY KEY (block_id, task_id)
);
CREATE INDEX IF NOT EXISTS screen_block_tasks_task ON screen_block_tasks (task_id);
CREATE INDEX IF NOT EXISTS screen_block_tasks_family ON screen_block_tasks (family_id);
