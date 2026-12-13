import { many, type Db } from './db.js';

// Movimientos y pagos en CSV para Excel en español: punto y coma, coma decimal, BOM para los acentos
// y fin de línea CRLF. Un texto que empieza por = + - @ se escapa para que Excel no lo ejecute.

const MONEY_KIND: Record<string, string> = {
  conversion: 'Puntos a dinero', payment: 'Pago', adjustment: 'Ajuste', transfer: 'Ahorro', exchange: 'Canje', advance: 'Adelanto',
  loan: 'Préstamo', loan_delivery: 'Entrega del préstamo', loan_repayment: 'Cuota del préstamo', loan_interest: 'Interés del préstamo',
  interest: 'Interés', interest_forfeit: 'Interés perdido', goal_redeem: 'Meta', goal_auto: 'Ahorro automático', goal_match: 'Aporte de los padres',
  goal_gift: 'Aporte', goal_reversal: 'Aporte anulado', expense: 'Gasto', allowance: 'Mesada fija',
};
const POINTS_KIND: Record<string, string> = {
  task: 'Tarea', adjustment: 'Ajuste', bonus: 'Extra', redemption: 'Recompensa', refund: 'Devolución', conversion: 'Puntos a dinero',
};
const METHOD: Record<string, string> = { cash: 'Efectivo', transfer: 'Transferencia', bizum: 'Bizum', other: 'Otro' };
const ACCOUNT: Record<string, string> = { available: 'Saldo', savings: 'Ahorro' };

function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const decimal = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

export async function movementsCsv(db: Db, familyId: string, userId: string | null, timezone: string): Promise<string> {
  const rows = await many(
    db,
    `SELECT * FROM (
       SELECT l.created_at AS at, u.display_name AS who, l.account, l.kind, l.note, l.delta_cents AS cents, NULL::int AS points,
              p.method, c.display_name AS by_name
         FROM money_ledger l JOIN users u ON u.id = l.user_id LEFT JOIN users c ON c.id = l.created_by
         LEFT JOIN payments p ON p.id = l.ref_id AND l.kind = 'payment'
        WHERE l.family_id = $1 AND ($2::uuid IS NULL OR l.user_id = $2)
       UNION ALL
       SELECT l.created_at, u.display_name, 'points', l.kind, l.note, NULL, l.delta, NULL, c.display_name
         FROM points_ledger l JOIN users u ON u.id = l.user_id LEFT JOIN users c ON c.id = l.created_by
        WHERE l.family_id = $1 AND ($2::uuid IS NULL OR l.user_id = $2)
     ) m ORDER BY at, who`,
    [familyId, userId],
  );
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const time = new Intl.DateTimeFormat('es-ES', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false });
  const lines = [['Fecha', 'Hora', 'Persona', 'Cuenta', 'Tipo', 'Concepto', 'Importe', 'Puntos', 'Forma de pago', 'Anotado por'].join(';')];
  for (const r of rows) {
    const pts = r.account === 'points';
    lines.push([
      date.format(r.at), time.format(r.at), cell(r.who ?? ''), pts ? 'Puntos' : ACCOUNT[r.account] ?? r.account,
      (pts ? POINTS_KIND : MONEY_KIND)[r.kind] ?? r.kind, cell(r.note ?? ''),
      pts ? '' : decimal(r.cents), pts ? String(r.points) : '', r.method ? METHOD[r.method] ?? r.method : '', cell(r.by_name ?? ''),
    ].join(';'));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}
