-- P4 · Turnos «a quien hace más tiempo que no la hace»: el turno de cada día se decide ese día. Ver docs/decisiones.md (D86).
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS rotation_fair boolean NOT NULL DEFAULT false;
