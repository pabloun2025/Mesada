-- D84 · Los puntos son dinero al momento. Ver docs/decisiones.md.
ALTER TABLE families ADD COLUMN IF NOT EXISTS points_instant boolean NOT NULL DEFAULT true;

-- La conversión automática de puntos en dinero cuenta para el tope igual que un canje; al deshacer
-- (tarea desmarcada, premio rechazado) se anota en negativo y devuelve el hueco del tope.
ALTER TABLE cap_uses DROP CONSTRAINT IF EXISTS cap_uses_kind_check;
ALTER TABLE cap_uses ADD CONSTRAINT cap_uses_kind_check CHECK (kind IN ('exchange','advance','conversion'));
ALTER TABLE cap_uses DROP CONSTRAINT IF EXISTS cap_uses_points_check;
ALTER TABLE cap_uses ADD CONSTRAINT cap_uses_points_check CHECK (points <> 0);
ALTER TABLE cap_uses DROP CONSTRAINT IF EXISTS cap_uses_cents_check;
ALTER TABLE cap_uses ADD CONSTRAINT cap_uses_cents_check CHECK (cents <> 0 OR points <> 0);

-- La hucha desaparece: lo que hubiera suelto pasa a una meta «Ahorro» de cada hijo.
DO $$
DECLARE r record; gid uuid;
BEGIN
  FOR r IN
    SELECT family_id, user_id, SUM(delta_cents)::int AS bal FROM money_ledger
     WHERE account = 'savings' AND goal_id IS NULL GROUP BY family_id, user_id HAVING SUM(delta_cents) > 0
  LOOP
    INSERT INTO savings_goals(family_id, user_id, title, target_cents, emoji, status, decided_at)
    VALUES (r.family_id, r.user_id, 'Ahorro', GREATEST(r.bal, 100), '🐷', 'active', now()) RETURNING id INTO gid;
    INSERT INTO money_ledger(family_id, user_id, account, delta_cents, kind, note, idempotency_key, goal_id)
    VALUES (r.family_id, r.user_id, 'savings', -r.bal, 'transfer', 'La hucha pasa a la meta «Ahorro»', 'hucha-out:' || r.user_id, NULL),
           (r.family_id, r.user_id, 'savings', r.bal, 'transfer', 'La hucha pasa a la meta «Ahorro»', 'hucha-in:' || r.user_id, gid);
  END LOOP;
END $$;

-- El hijo ya no pide dinero desde la app: se cierran las peticiones de dinero abiertas.
UPDATE payout_requests SET status = 'cancelled', decided_at = now(),
       decision_note = 'Ahora el dinero se pide en persona y lo registra un adulto.'
 WHERE kind = 'money' AND status = 'pending';
