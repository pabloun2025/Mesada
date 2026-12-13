import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { newKey, post } from '../lib/api';
import { currencySymbol, euros, parseEuros, refCode } from '../lib/format';
import { useInvalidateAll } from '../lib/hooks';
import { PAY_METHODS, SCREEN_CATEGORIES } from '../lib/screen';
import type { PayMethod, ScreenCategory, User, Wallet } from '../lib/types';
import { Button, Field, Segmented, Sheet, useToast } from '../components/ui';
import { Banknote, ShoppingBag, SlidersHorizontal } from 'lucide-react';
import { AmountSheet } from './AmountSheet';
import { useReceipt } from './Receipt';

/** Grupo de opciones en fila que salta de línea: cabe en 375 px aunque haya seis categorías. */
function ChipRadio<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; emoji?: string }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`inline-flex h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm font-bold transition ${value === o.value ? 'border-sky bg-sky/15 text-[var(--fg)]' : 'border-[var(--line)] bg-[var(--chip)] text-[var(--fg-3)]'}`}
        >
          {o.emoji ? <span aria-hidden>{o.emoji}</span> : null}{o.label}
        </button>
      ))}
    </div>
  );
}

export function MethodPicker({ value, onChange }: { value: PayMethod; onChange: (v: PayMethod) => void }) {
  return (
    <div>
      <p className="mb-2 text-sm font-bold text-[var(--fg-2)]">Forma de pago</p>
      <ChipRadio label="Forma de pago" value={value} onChange={onChange} options={PAY_METHODS} />
    </div>
  );
}

export function CategoryPicker({ value, onChange, label = '¿En qué?' }: { value: ScreenCategory; onChange: (v: ScreenCategory) => void; label?: string }) {
  return (
    <div>
      <p className="mb-2 text-sm font-bold text-[var(--fg-2)]">{label}</p>
      <ChipRadio label={label} value={value} onChange={onChange} options={SCREEN_CATEGORIES} />
    </div>
  );
}

function NoteField({ value, onChange, label = 'Nota (opcional)', max = 200 }: { value: string; onChange: (v: string) => void; label?: string; max?: number }) {
  return <Field label={label}>{(id) => <input id={id} className="field" value={value} onChange={(e) => onChange(e.target.value)} maxLength={max} />}</Field>;
}

/** Reparto del pago que calcula el servidor: saldo, puntos, ahorros y lo que queda en negativo. */
type PayBreakdown = {
  amount_cents: number; cash_cents: number; used_points: number; points_cents: number;
  savings: { goal_id: string | null; title: string; cents: number }[]; savings_cents: number; debt_cents: number; balance_after: number;
};

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function payLines(b: PayBreakdown) {
  return [
    b.cash_cents > 0 ? { label: 'De su saldo', value: euros(b.cash_cents) } : null,
    b.used_points > 0 ? { label: `De sus puntos (${b.used_points})`, value: euros(b.points_cents) } : null,
    ...b.savings.map((s) => ({ label: s.goal_id ? `De «${s.title}»` : 'De la hucha', value: euros(s.cents) })),
  ].filter((x): x is { label: string; value: string } => !!x);
}

/** Bajo el importe: de dónde sale el dinero y cómo queda su cuenta. */
function PayPreview({ childId, cents, useSavings }: { childId: string; cents: number; useSavings: boolean }) {
  const v = useDebounced(cents);
  const q = useQuery({
    queryKey: ['payment-preview', childId, v, useSavings],
    queryFn: () => post<{ breakdown: PayBreakdown }>('/payments/preview', { userId: childId, amountCents: v, useSavings }),
    enabled: v > 0,
    staleTime: 10_000,
  });
  const b = q.data?.breakdown;
  if (!b || b.amount_cents !== cents) return <span className="text-[var(--fg-3)]">Calculando…</span>;
  const lines = payLines(b);
  return (
    <span className="block">
      {lines.length ? <span className="block">{lines.map((l) => `${l.value} ${l.label.charAt(0).toLowerCase()}${l.label.slice(1)}`).join(' · ')}</span> : null}
      {b.debt_cents > 0
        ? <b className="block text-berry-deep">Su cuenta queda en {euros(b.balance_after)}: se descuenta de lo próximo que gane.</b>
        : <span className="block">Le quedarán {euros(b.balance_after)}</span>}
    </span>
  );
}

/**
 * Dar dinero a un hijo (Panel y Banca familiar). Se puede pagar más de lo que tiene: primero su saldo, luego sus puntos,
 * luego sus ahorros y el resto deja la cuenta en negativo. Misma clave en reintentos = sin pagos duplicados.
 */
export function PaySheet({ child, wallet, onClose }: { child: User; wallet: Wallet; onClose: () => void }) {
  const [method, setMethod] = useState<PayMethod>('cash');
  const [note, setNote] = useState('');
  // Si el saldo no llega, siempre se usan sus ahorros: con ahorros no se queda «debiendo».
  const useSavings = true;
  const [error, setError] = useState('');
  const [key] = useState(newKey);
  const toast = useToast();
  const invalidate = useInvalidateAll();
  const showReceipt = useReceipt();
  const pay = useMutation({
    mutationFn: (cents: number) => post('/payments', { userId: child.id, amountCents: cents, method, note: note || undefined, allowDebt: true, useSavings }, key),
    onSuccess: (r) => {
      invalidate();
      onClose();
      if (r.payment.duplicate) return toast('Este pago ya estaba registrado');
      const b: PayBreakdown | null = r.payment.breakdown ?? null;
      const after = b ? b.balance_after : wallet.cents_pending - r.payment.amount_cents;
      showReceipt({
        title: 'Dinero entregado', amount: euros(r.payment.amount_cents), at: new Date(r.payment.created_at ?? Date.now()), ref: refCode('PG', r.payment.id),
        rows: [
          { label: 'A', value: child.display_name },
          { label: 'Forma de pago', value: PAY_METHODS.find((m) => m.value === method)?.label ?? '' },
          ...(b ? payLines(b) : []),
          { label: 'Importe', value: euros(r.payment.amount_cents) },
        ],
        total: { label: after < 0 ? 'Su cuenta queda en' : 'Le quedan', value: euros(after) },
        notice: { title: `Avisamos a ${child.display_name}.`, sub: note || undefined, avatar: { name: child.display_name, avatar: child.avatar, color: child.color } },
      });
    },
    onError: (e: Error) => { setError(e.message); toast(e.message, 'error'); },
  });
  const pts = Math.max(0, wallet.points_available);
  return (
    <AmountSheet
      title={`Dar dinero a ${child.display_name}`}
      subtitle={<>Saldo <b className="text-[var(--fg)]">{euros(wallet.cents_pending)}</b>{pts > 0 ? <> · {pts} puntos ({euros(wallet.points_value_cents)})</> : null}{wallet.cents_savings > 0 ? <> · ahorros {euros(wallet.cents_savings)}</> : null}</>}
      unit="eur" max={10_000_000} initial={Math.max(0, wallet.cents_pending)} chips={[500, 1000, 3000]} variant="success"
      allChip={wallet.cents_pending > 0 ? wallet.cents_pending : null}
      after={(v) => <PayPreview childId={child.id} cents={v} useSavings={useSavings} />}
      extra={<>
        <MethodPicker value={method} onChange={setMethod} />
        <NoteField value={note} onChange={setNote} max={300} />
      </>}
      cta={(v) => (v ? `Dar ${euros(v)}` : 'Dar dinero')}
      error={error} loading={pay.isPending} onSubmit={(v) => { setError(''); pay.mutate(v); }} onClose={onClose}
    />
  );
}

export type MoneyMotive = 'pay' | 'expense' | 'correct';

const MOTIVES: { value: MoneyMotive; title: (name: string) => string; hint: string; icon: typeof Banknote }[] = [
  { value: 'pay', title: () => 'Le doy dinero', hint: 'En mano, Bizum o transferencia. Sale de su saldo y, si no llega, de sus ahorros.', icon: Banknote },
  { value: 'expense', title: (n) => `Pagué algo por ${n}`, hint: 'Una compra que pagaste tú. Se reparte según las reglas de gastos.', icon: ShoppingBag },
  { value: 'correct', title: () => 'Corrección', hint: 'Sumar o restar dinero con un motivo.', icon: SlidersHorizontal },
];

/** D84 · Un solo botón para todo el dinero que sale o se corrige: primero el motivo. */
export function MoneyActionSheet({ child, wallet, onPick, onClose }: { child: User; wallet: Wallet; onPick: (m: MoneyMotive) => void; onClose: () => void }) {
  return (
    <Sheet open onClose={onClose} title={`Dinero de ${child.display_name}`} subtitle={<>Saldo: <b className={`num ${wallet.cents_pending < 0 ? 'text-berry-deep' : 'text-[var(--fg)]'}`}>{euros(wallet.cents_pending)}</b></>}>
      <ul className="grid gap-2.5">
        {MOTIVES.map((m) => (
          <li key={m.value}>
            <button type="button" onClick={() => onPick(m.value)} className="flex w-full min-h-16 items-center gap-3 rounded-[1.1rem] border border-[var(--line)] bg-[var(--bg)] p-3.5 text-left hover:border-tangerine focus-visible:outline-2">
              <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-tangerine-soft text-tangerine-deep dark:bg-tangerine/20"><m.icon size={20} /></span>
              <span className="min-w-0">
                <span className="block font-bold">{m.title(child.display_name)}</span>
                <span className="block text-sm text-[var(--fg-3)]">{m.hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** Corrección: suma o resta dinero con un motivo. Si el saldo no llega, se saca de sus ahorros y, si tampoco, queda en negativo («debe»). */
export function CorrectionSheet({ child, wallet, onClose }: { child: User; wallet?: Wallet; onClose: () => void }) {
  const [sign, setSign] = useState<'plus' | 'minus'>('plus');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [key] = useState(newKey);
  const toast = useToast();
  const invalidate = useInvalidateAll();
  const save = useMutation({
    mutationFn: () => {
      const c = parseEuros(value);
      if (!c) throw new Error('Escribe un importe válido');
      if (!note.trim()) throw new Error('Escribe el motivo');
      return post('/adjustments/money', { userId: child.id, deltaCents: (sign === 'plus' ? 1 : -1) * c, note: note.trim() }, key);
    },
    onSuccess: () => { toast('Corrección guardada'); invalidate(); onClose(); },
    onError: (e: Error) => setError(e.message),
  });
  const cents = parseEuros(value);
  // Cómo queda el saldo antes de guardar: así una resta que lo deja en negativo no sorprende.
  const raw = wallet && cents ? wallet.cents_pending + (sign === 'plus' ? cents : -cents) : null;
  // Si queda en negativo, lo que falta sale primero de sus puntos guardados y después de sus ahorros (D97).
  const missing = raw != null && raw < 0 && sign === 'minus' ? -raw : 0;
  const fromPoints = Math.min(missing, Math.max(0, wallet?.points_value_cents ?? 0));
  const fromSavings = Math.min(missing - fromPoints, Math.max(0, wallet?.cents_savings ?? 0));
  const after = raw == null ? null : raw + fromPoints + fromSavings;
  return (
    <Sheet open onClose={onClose} title={`Corrección para ${child.display_name}`} footer={<Button className="w-full" loading={save.isPending} onClick={() => save.mutate()}>Guardar corrección</Button>}>
      <div className="space-y-4">
        <Segmented label="Sentido" value={sign} onChange={setSign} options={[{ value: 'plus', label: 'Sumar' }, { value: 'minus', label: 'Restar' }]} />
        <Field label={`Importe (${currencySymbol()})`}>{(id) => <input id={id} name="importe" autoComplete="off" placeholder="0,00" className="field num text-xl font-bold" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />}</Field>
        <Field label="Motivo" hint="Queda en el historial y lo verá tu hijo/a.">{(id) => <input id={id} name="motivo" autoComplete="off" className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Me equivoqué al apuntar la compra…" maxLength={300} />}</Field>
        {after != null ? (
          <p aria-live="polite" className={`text-sm font-bold ${after < 0 ? 'text-berry-deep' : 'text-[var(--fg-2)]'}`}>
            {fromPoints > 0 ? `Se usarán ${euros(fromPoints)} de sus puntos guardados. ` : ''}
            {fromSavings > 0 ? `Se sacarán ${euros(fromSavings)} de sus ahorros. ` : ''}
            {after < 0 ? `Su saldo quedará en ${euros(after)} (debe): se descuenta de lo próximo que gane.` : `Su saldo quedará en ${euros(after)}.`}
          </p>
        ) : null}
        {error ? <p role="alert" className="text-sm font-bold text-berry-deep">{error}</p> : null}
      </div>
    </Sheet>
  );
}
