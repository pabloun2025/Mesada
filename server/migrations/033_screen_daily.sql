-- D98 · La pantalla no se acumula: cada día permitido el hijo recibe sus minutos del día y lo que no usa
-- (también lo ganado ese día) se pierde a medianoche.
ALTER TABLE screen_plans ADD COLUMN IF NOT EXISTS minutes_per_day integer NOT NULL DEFAULT 0;
ALTER TABLE screen_plans DROP CONSTRAINT IF EXISTS screen_plans_minutes_per_day_check;
ALTER TABLE screen_plans ADD CONSTRAINT screen_plans_minutes_per_day_check CHECK (minutes_per_day BETWEEN 0 AND 1440);
-- El plan semanal se reparte entre los días permitidos.
UPDATE screen_plans SET minutes_per_day = LEAST(1440, minutes_per_week / GREATEST(1, cardinality(allowed_days)))
 WHERE minutes_per_day = 0 AND minutes_per_week > 0;

-- `plan_week` pasa a ser el día del plan. Los lotes de las semanas anteriores se sueltan del índice único.
UPDATE screen_lots SET plan_week = NULL WHERE source = 'plan';
COMMENT ON COLUMN screen_lots.plan_week IS 'Día del plan (D98): un lote de plan por hijo y día';

-- Lo acumulado hasta hoy caduca ya; la tarea periódica lo anota como «Caducado» y carga los minutos de hoy.
UPDATE screen_lots SET expires_at = now() WHERE remaining > 0 AND expires_at > now();
