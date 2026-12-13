-- G · Familias inactivas: cuándo se les avisó por correo de que se borrarán (ver docs/decisiones.md, D87).
ALTER TABLE families ADD COLUMN IF NOT EXISTS inactive_notice_at timestamptz;
