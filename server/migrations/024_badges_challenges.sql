-- D76: «No aplica» en las tareas de un día, chapas con grados y premios, chapas propias y reto de la semana.

-- «No aplica» (skipped): un adulto indica que ese día la tarea no tocaba. No suma, no resta y no cuenta en nada.
ALTER TABLE task_instances DROP CONSTRAINT IF EXISTS task_instances_status_check;
ALTER TABLE task_instances ADD CONSTRAINT task_instances_status_check CHECK (status IN ('pending','submitted','approved','rejected','expired','declined','skipped'));

-- Premio que pone el adulto a cada chapa (clave del catálogo o «custom:{id}»).
CREATE TABLE IF NOT EXISTS badge_prizes (
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  badge text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('points','screen','text','reward')),
  points integer NOT NULL DEFAULT 0 CHECK (points >= 0),
  minutes integer NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  text text,
  reward_id uuid REFERENCES rewards(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, badge)
);

-- Las concesiones de chapas y retos reutilizan bonus_grants (Validar y la entrega funcionan igual), sin instancia.
ALTER TABLE bonus_grants ALTER COLUMN instance_id DROP NOT NULL;
ALTER TABLE bonus_grants ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'task';
ALTER TABLE bonus_grants DROP CONSTRAINT IF EXISTS bonus_grants_source_check;
ALTER TABLE bonus_grants ADD CONSTRAINT bonus_grants_source_check CHECK (source IN ('task','badge','challenge'));
ALTER TABLE bonus_grants ADD COLUMN IF NOT EXISTS badge text;
ALTER TABLE bonus_grants ADD COLUMN IF NOT EXISTS challenge_id uuid;
-- Una chapa da su premio una sola vez a la vez: si se retira (D55) se anula y, al volver a ganarla, se concede de nuevo.
CREATE UNIQUE INDEX IF NOT EXISTS bonus_grants_badge_once ON bonus_grants (user_id, badge) WHERE badge IS NOT NULL AND voided_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bonus_grants_challenge_once ON bonus_grants (challenge_id, user_id) WHERE challenge_id IS NOT NULL AND voided_at IS NULL;

-- Chapas propias: el adulto elige tarea, regla y meta (p. ej. «10 salidas a tiempo seguidas»). El premio va en badge_prizes con la clave «custom:{id}».
CREATE TABLE IF NOT EXISTS custom_badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  title text NOT NULL,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  rule text NOT NULL CHECK (rule IN ('streak_ok','done_count')),
  goal integer NOT NULL CHECK (goal BETWEEN 1 AND 365),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE INDEX IF NOT EXISTS custom_badges_task ON custom_badges (task_id) WHERE archived_at IS NULL;

-- Reto de la semana: uno por familia y semana (lunes). Cada hijo juega contra la meta, no contra su hermano.
CREATE TABLE IF NOT EXISTS challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  week_start date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ontime_days','perfect_week','streak','weekly_goal','first_try')),
  goal integer NOT NULL DEFAULT 0 CHECK (goal >= 0),
  prize_kind text CHECK (prize_kind IN ('points','screen','text','reward')),
  prize_points integer NOT NULL DEFAULT 0,
  prize_minutes integer NOT NULL DEFAULT 0,
  prize_text text,
  prize_reward_id uuid REFERENCES rewards(id) ON DELETE SET NULL,
  repeat boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  UNIQUE (family_id, week_start)
);
CREATE TABLE IF NOT EXISTS challenge_results (
  challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value integer NOT NULL,
  goal integer NOT NULL,
  counted boolean NOT NULL,
  won boolean NOT NULL,
  PRIMARY KEY (challenge_id, user_id)
);
