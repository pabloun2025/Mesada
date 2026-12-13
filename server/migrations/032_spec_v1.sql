-- F · Lo que faltaba de la especificación v1.0 y encaja con un solo saldo (D84).
-- Categorías de tareas (lista cerrada; sin categoría también vale).
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS category text;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_category_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_category_check
  CHECK (category IS NULL OR category IN ('casa','cocina','ropa','limpieza','mascotas','estudios','jardin','compras','otros'));

-- Mesada fija (modalidad B) o mixta (C = fija + puntos): una cantidad que entra cada lunes en la cuenta del hijo.
ALTER TABLE users ADD COLUMN IF NOT EXISTS fixed_weekly_cents integer NOT NULL DEFAULT 0;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_fixed_weekly_check;
ALTER TABLE users ADD CONSTRAINT users_fixed_weekly_check CHECK (fixed_weekly_cents BETWEEN 0 AND 100000);
-- Desde cuándo: la primera semana pagada es la del lunes siguiente (o la misma si se pone en lunes).
ALTER TABLE users ADD COLUMN IF NOT EXISTS fixed_weekly_since date;

ALTER TABLE money_ledger DROP CONSTRAINT money_ledger_kind_check;
ALTER TABLE money_ledger ADD CONSTRAINT money_ledger_kind_check
  CHECK (kind IN ('conversion','payment','adjustment','transfer','exchange','advance','loan','loan_delivery','loan_repayment',
                  'interest','interest_forfeit','goal_redeem','goal_auto','goal_match','goal_gift','goal_reversal','expense','allowance'));

-- Reasignar una ocurrencia a otro hijo: se recuerda de quién era para no volver a crearla al regenerar.
ALTER TABLE task_instances ADD COLUMN IF NOT EXISTS reassigned_from uuid REFERENCES users(id) ON DELETE SET NULL;
