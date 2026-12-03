-- D79: cierre automático del periodo. Por defecto, cada lunes (el día que se paga) se cierra la semana anterior.
-- auto_settle_since evita cerrar periodos que terminaron antes de encenderlo (familias que ya existían).
ALTER TABLE families ADD COLUMN IF NOT EXISTS auto_settle_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE families ADD COLUMN IF NOT EXISTS auto_settle_weekday smallint NOT NULL DEFAULT 1 CHECK (auto_settle_weekday BETWEEN 1 AND 7);
ALTER TABLE families ADD COLUMN IF NOT EXISTS auto_settle_since date NOT NULL DEFAULT CURRENT_DATE;
