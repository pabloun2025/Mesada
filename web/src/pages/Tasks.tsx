import { useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, ChevronRight, ListChecks, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { api, del, post, put } from '../lib/api';
import { addDays, fmtDate, WEEKDAYS, WEEKDAYS_LONG } from '../lib/format';
import { useInvalidateAll } from '../lib/hooks';
import type { Instance, Reward, Task, TaskCategory, User } from '../lib/types';
import { minutesLabel } from '../lib/deadline';
import { TASK_CATEGORIES, TASK_TEMPLATES, categoryLabel, type TaskTemplate } from '../lib/taskTemplates';
import { Avatar, Badge, Button, ChipChoice, ChoiceList, Disclosure, Empty, Field, IconButton, Loading, PageHeader, PointsPill, Segmented, Sheet, Toggle, useArchiveWithUndo, useToast } from '../components/ui';
import { BonusChip } from '../components/BonusChip';
import { TaskRow } from '../components/TaskRow';

const ICONS = ['🛏️', '🍽️', '🗑️', '🧹', '🧺', '🐈', '🐕', '🛁', '🪴', '🛒', '👕', '📚', '🚗', '🧽', '🍳', '🎒', '🪥', '♻️', '🧸', '✅'];
const DIFF_POINTS = { easy: 10, medium: 20, hard: 40 } as const;

export function describeRecurrence(t: Pick<Task, 'recurrence' | 'weekdays' | 'month_day' | 'start_date'>) {
  const days = (ws: number[]) => (ws.length === 7 ? 'todos los días' : ws.map((w) => WEEKDAYS_LONG[w - 1]).join(', '));
  switch (t.recurrence) {
    case 'once': return `El ${fmtDate(t.start_date, { day: 'numeric', month: 'long' })}`;
    case 'daily': return t.weekdays.length ? `Cada ${days(t.weekdays)}` : 'Cada día';
    case 'weekly': return `Cada semana: ${days(t.weekdays)}`;
    case 'monthly': return `El día ${t.month_day ?? Number(t.start_date.slice(8))} de cada mes`;
    case 'as_needed': return 'Cuando haga falta';
  }
}

const MODE_LABEL = { individual: 'Cada uno la suya', shared: 'Compartida', rotation: 'Por turnos' };

interface Draft {
  id?: string;
  title: string;
  description: string;
  icon: string;
  difficulty: 'easy' | 'medium' | 'hard';
  points: number;
  recurrence: Task['recurrence'];
  weekdays: number[];
  monthDay: number | null;
  startDate: string;
  endDate: string;
  dueTime: string;
  dueTimeWeekend: string;
  latePercent: number;
  checkMode: boolean;
  penaltyMinutes: number;
  successMinutes: number;
  bonusKind: 'none' | 'points' | 'screen' | 'text' | 'reward';
  bonusPoints: number;
  bonusMinutes: number;
  bonusText: string;
  bonusRewardId: string;
  bonusSurprise: boolean;
  bonusAllowSwap: boolean;
  bonusOnTimeOnly: boolean;
  assignmentMode: Task['assignment_mode'];
  assignees: string[];
  requiresApproval: boolean;
  requiresPhoto: boolean;
  repeatable: boolean;
  unlimited: boolean;
  maxPerDay: number;
  cooldownDays: string;
  rotationFair: boolean;
  category: TaskCategory | '';
}

function toDraft(t: Task | null, today: string): Draft {
  if (!t) {
    return {
      title: '', description: '', icon: '✅', difficulty: 'medium', points: 20, recurrence: 'daily', weekdays: [], monthDay: null,
      startDate: today, endDate: '', dueTime: '', dueTimeWeekend: '', latePercent: 100, checkMode: false, penaltyMinutes: 15, successMinutes: 0,
      bonusKind: 'none', bonusPoints: 10, bonusMinutes: 30, bonusText: '', bonusRewardId: '', bonusSurprise: false, bonusAllowSwap: false, bonusOnTimeOnly: false, assignmentMode: 'individual', assignees: [], requiresApproval: true, requiresPhoto: false,
      repeatable: false, unlimited: false, maxPerDay: 2, cooldownDays: '', rotationFair: false, category: '',
    };
  }
  return {
    id: t.id, title: t.title, description: t.description, icon: t.icon, difficulty: t.difficulty, points: t.points, recurrence: t.recurrence,
    weekdays: t.weekdays, monthDay: t.month_day, startDate: t.start_date, endDate: t.end_date ?? '', dueTime: t.due_time?.slice(0, 5) ?? '',
    dueTimeWeekend: t.due_time_weekend?.slice(0, 5) ?? '', latePercent: t.late_percent, checkMode: t.check_mode, penaltyMinutes: t.penalty_minutes || 15, successMinutes: t.success_minutes,
    bonusKind: t.bonus_kind ?? 'none', bonusPoints: t.bonus_points ?? 10, bonusMinutes: t.bonus_minutes ?? 30, bonusText: t.bonus_text ?? '', bonusRewardId: t.bonus_reward_id ?? '',
    bonusSurprise: t.bonus_surprise ?? false, bonusAllowSwap: t.bonus_allow_swap ?? false, bonusOnTimeOnly: t.bonus_on_time_only ?? false,
    assignmentMode: t.assignment_mode, assignees: t.assignees.map((a) => a.id), requiresApproval: t.requires_approval, requiresPhoto: t.requires_photo,
    repeatable: !!t.repeatable, unlimited: !!t.repeatable && t.max_per_day == null, maxPerDay: t.max_per_day ?? 2, cooldownDays: t.cooldown_days ? String(t.cooldown_days) : '', rotationFair: !!t.rotation_fair, category: t.category ?? '',
  };
}

/** Aplica una plantilla (P5) al borrador: solo lo que la plantilla sabe; quién la hace se elige después. */
function withTemplate(d: Draft, t: TaskTemplate): Draft {
  return { ...d, title: t.title, icon: t.icon, difficulty: t.difficulty, points: t.points, recurrence: t.recurrence, weekdays: t.weekdays, category: t.category,
    ...(t.recurrence === 'as_needed' ? { checkMode: false, assignmentMode: 'shared' as const } : {}) };
}

function TaskEditor({ open, onClose, initial, members }: { open: boolean; onClose: () => void; initial: Draft; members: User[] }) {
  const [d, setD] = useState(initial);
  const [error, setError] = useState('');
  const toast = useToast();
  const invalidate = useInvalidateAll();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const rewards = useQuery({ queryKey: ['rewards'], queryFn: () => api<{ rewards: Reward[] }>('/rewards') });
  const kids = members.filter((m) => m.role === 'child' && m.active);
  const adults = members.filter((m) => m.role === 'adult' && !m.is_relative && m.active);

  const save = useMutation({
    mutationFn: () => {
      const bonus = d.bonusKind === 'none' ? null : {
        kind: d.bonusKind, surprise: d.bonusSurprise, onTimeOnly: d.bonusOnTimeOnly && !d.checkMode,
        allowSwap: d.bonusSurprise && d.bonusKind === 'reward' && d.bonusAllowSwap,
        ...(d.bonusKind === 'points' ? { points: d.bonusPoints } : {}),
        ...(d.bonusKind === 'screen' ? { minutes: d.bonusMinutes } : {}),
        ...(d.bonusKind === 'text' ? { text: d.bonusText } : {}),
        ...(d.bonusKind === 'reward' ? { rewardId: d.bonusRewardId || undefined } : {}),
      };
      const body = {
        title: d.title, description: d.description, icon: d.icon, difficulty: d.difficulty, points: d.points, recurrence: d.recurrence, weekdays: d.weekdays,
        startDate: d.startDate, assignmentMode: d.assignmentMode, assignees: d.assignees, requiresApproval: d.requiresApproval, requiresPhoto: d.requiresPhoto,
        endDate: d.endDate || null, dueTime: d.dueTime || null, dueTimeWeekend: d.dueTimeWeekend || null, latePercent: d.latePercent,
        repeatable: d.repeatable && !d.checkMode, maxPerDay: d.repeatable && !d.unlimited ? Math.max(2, d.maxPerDay) : null,
        cooldownDays: d.recurrence === 'as_needed' && d.cooldownDays ? Math.max(1, Number(d.cooldownDays)) : null,
        checkMode: d.checkMode, penaltyMinutes: d.penaltyMinutes, successMinutes: d.successMinutes, bonus, rotationFair: d.assignmentMode === 'rotation' && d.rotationFair,
        monthDay: d.recurrence === 'monthly' ? d.monthDay ?? Number(d.startDate.slice(8)) : null,
        category: d.category || null,
      };
      if (d.recurrence === 'as_needed') Object.assign(body, { assignmentMode: 'shared', dueTime: null, dueTimeWeekend: null, latePercent: 100, checkMode: false });
      return d.id ? put(`/tasks/${d.id}`, body) : post('/tasks', body);
    },
    onSuccess: () => {
      toast(d.id ? 'Tarea guardada' : 'Tarea creada');
      invalidate();
      onClose();
    },
    onError: (e: Error) => setError(e.message),
  });

  const toggleIn = (arr: number[] | string[], v: any) => ((arr as any[]).includes(v) ? (arr as any[]).filter((x) => x !== v) : [...arr, v]);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={d.id ? 'Editar tarea' : 'Nueva tarea'}
      footer={
        <div className="space-y-2">
          {error ? <p role="alert" className="text-sm font-bold text-berry-deep">{error}</p> : null}
          <Button className="w-full" loading={save.isPending} onClick={() => save.mutate()}>{d.id ? 'Guardar cambios' : 'Crear tarea'}</Button>
        </div>
      }
    >
      <div className="space-y-5">
        {!d.id ? (
          <div>
            <p className="mb-2 text-sm font-bold text-[var(--fg-2)]">Ideas para empezar</p>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Ideas para empezar" role="group">
              {TASK_TEMPLATES.map((t) => (
                <button key={t.title} type="button" aria-pressed={d.title === t.title} onClick={() => setD((x) => withTemplate(x, t))}
                  className={`h-11 shrink-0 rounded-full px-3.5 text-sm font-bold transition-colors ${d.title === t.title ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'bg-[var(--chip)] text-[var(--fg-2)]'}`}>
                  <span aria-hidden>{t.icon}</span> {t.title}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div>
          <p className="mb-2 text-sm font-bold text-[var(--fg-2)]">Icono</p>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Icono">
            {ICONS.map((i) => (
              <button key={i} type="button" role="radio" aria-checked={d.icon === i} onClick={() => set('icon', i)}
                className={`flex size-10 items-center justify-center rounded-xl text-xl transition ${d.icon === i ? 'bg-tangerine-soft ring-2 ring-tangerine dark:bg-tangerine/20' : 'bg-[var(--chip)]'}`}>
                {i}
              </button>
            ))}
          </div>
        </div>
        <Field label="Nombre de la tarea">{(id) => <input id={id} className="field" value={d.title} onChange={(e) => set('title', e.target.value)} placeholder="Poner el lavavajillas…" maxLength={100} />}</Field>
        <Field label="Detalles (opcional)">{(id) => <textarea id={id} className="field min-h-18" value={d.description} onChange={(e) => set('description', e.target.value)} maxLength={1000} />}</Field>
        <Field label="Categoría (opcional)">{(id) => (
          <select id={id} className="field" value={d.category} onChange={(e) => set('category', e.target.value as Draft['category'])}>
            <option value="">Sin categoría</option>
            {TASK_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        )}</Field>

        <div className="grid grid-cols-[1fr_auto] items-end gap-3">
          <div>
            <p className="mb-2 text-sm font-bold text-[var(--fg-2)]">Dificultad</p>
            <Segmented label="Dificultad" value={d.difficulty} onChange={(v) => setD((x) => ({ ...x, difficulty: v, points: DIFF_POINTS[v] }))}
              options={[{ value: 'easy', label: 'Fácil' }, { value: 'medium', label: 'Media' }, { value: 'hard', label: 'Difícil' }]} />
          </div>
          <Field label="Puntos">{(id) => <input id={id} className="field num w-24 text-center font-bold" type="number" min={0} max={10000} value={d.points} onChange={(e) => set('points', Math.max(0, Number(e.target.value)))} />}</Field>
        </div>

        <div>
          <p className="mb-2 text-sm font-bold text-[var(--fg-2)]">¿Cuándo?</p>
          <Segmented label="Repetición" value={d.recurrence} onChange={(v) => setD((x) => ({ ...x, recurrence: v, ...(v === 'as_needed' ? { checkMode: false, assignmentMode: 'shared' as const } : {}) }))}
            options={[{ value: 'once', label: 'Una vez' }, { value: 'daily', label: 'Diaria' }, { value: 'weekly', label: 'Semanal' }, { value: 'monthly', label: 'Mensual' }, { value: 'as_needed', label: 'Cuando haga falta' }]} />
          {d.recurrence === 'as_needed' ? <p className="mt-2 text-sm muted">Siempre disponible, una vez al día. La hace quien llegue primero y, si nadie la hace, no pasa nada: no cuenta como fallo.</p> : null}
        </div>
        {d.recurrence === 'daily' || d.recurrence === 'weekly' ? (
          <div>
            <p className="mb-2 text-sm muted">{d.recurrence === 'daily' ? 'Días (vacío = todos)' : 'Días de la semana'}</p>
            <div className="grid grid-cols-4 gap-1.5 min-[440px]:grid-cols-7">{/* 4+3 en móvil: a 320 px siete columnas dejan botones de ~40 px */}
              {WEEKDAYS.map((w, i) => (
                <button key={w} type="button" aria-pressed={d.weekdays.includes(i + 1)} aria-label={WEEKDAYS_LONG[i]} onClick={() => set('weekdays', (toggleIn(d.weekdays, i + 1) as number[]).sort())}
                  className={`num h-11 rounded-full font-bold transition ${d.weekdays.includes(i + 1) ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'bg-[var(--chip)] text-[var(--fg-2)]'}`}>
                  {w}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label={d.recurrence === 'once' ? 'Fecha' : 'Desde'}>{(id) => <input id={id} type="date" className="field" value={d.startDate} onChange={(e) => set('startDate', e.target.value)} />}</Field>
          {d.recurrence === 'monthly' ? (
            <Field label="Día del mes">{(id) => <input id={id} type="number" min={1} max={31} className="field" value={d.monthDay ?? Number(d.startDate.slice(8))} onChange={(e) => set('monthDay', Number(e.target.value))} />}</Field>
          ) : d.recurrence !== 'once' ? (
            <Field label="Hasta (opcional)">{(id) => <input id={id} type="date" className="field" value={d.endDate} onChange={(e) => set('endDate', e.target.value)} />}</Field>
          ) : <div />}
        </div>

        <div>
          <p className="mb-2 text-sm font-bold text-[var(--fg-2)]">¿Quién?</p>
          <div className="flex flex-wrap gap-2">
            {[...kids, ...adults].map((m) => {
              const on = d.assignees.includes(m.id);
              return (
                <button key={m.id} type="button" aria-pressed={on} onClick={() => set('assignees', toggleIn(d.assignees, m.id) as string[])}
                  className={`flex items-center gap-2 rounded-full py-1 pr-3.5 pl-1 font-bold transition ${on ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'bg-[var(--chip)]'}`}>
                  <Avatar name={m.display_name} avatar={m.avatar} colorKey={m.color} size={30} />
                  {m.display_name}
                </button>
              );
            })}
          </div>
        </div>
        {d.assignees.length > 1 && d.recurrence !== 'as_needed' ? (
          <div>
            <Segmented label="Reparto" value={d.assignmentMode} onChange={(v) => set('assignmentMode', v)}
              options={[{ value: 'individual', label: MODE_LABEL.individual }, ...(d.checkMode ? [] : [{ value: 'shared' as const, label: MODE_LABEL.shared }]), { value: 'rotation', label: MODE_LABEL.rotation }]} />
            <p className="mt-2 text-sm muted">
              {{ individual: 'Cada persona tiene que hacerla.', shared: 'La primera persona en hacerla se lleva los puntos.', rotation: d.rotationFair ? 'Cada día le toca a quien hace más tiempo que no la hace.' : 'Se turnan en el orden en que los has elegido.' }[d.assignmentMode]}
            </p>
            {d.assignmentMode === 'rotation' ? (
              <Toggle checked={d.rotationFair} onChange={(v) => set('rotationFair', v)} label="Según quién la hizo la última vez"
                description="Si alguien se la salta, le sigue tocando a él. El turno se decide cada día, así que no sale en el calendario de días futuros." />
            ) : null}
          </div>
        ) : null}
        <div className="divide-y divide-[var(--line)] rounded-2xl bg-[var(--chip)]/50 px-4">
          {d.recurrence !== 'as_needed' ? <Toggle checked={d.checkMode} onChange={(v) => setD((x) => ({ ...x, checkMode: v, assignmentMode: v && x.assignmentMode === 'shared' ? 'individual' : x.assignmentMode }))}
            label="La marca un adulto" description="Tu hijo no la reporta: tú marcas «Cumplida» o «No cumplida». Ej.: estar en el coche a la hora de salida." /> : null}
          {!d.checkMode ? (
            <>
              <Toggle checked={d.requiresApproval} onChange={(v) => set('requiresApproval', v)} label="Necesita validación" description="Los puntos se suman cuando un adulto la aprueba." />
              <Toggle checked={d.requiresPhoto} onChange={(v) => set('requiresPhoto', v)} label="Pedir foto como prueba" description="Solo la ven los adultos de la familia." />
              <Toggle checked={d.repeatable} onChange={(v) => set('repeatable', v)} label="Se puede repetir en el día" description="Cada vez da los puntos completos. Si no, solo una vez al día." />
            </>
          ) : null}
        </div>
        {d.repeatable && !d.checkMode ? (
          <div className="space-y-3 rounded-2xl border border-[var(--line)] p-4">
            <Toggle checked={d.unlimited} onChange={(v) => set('unlimited', v)} label="Sin límite" description={d.assignees.length > 1 && d.assignmentMode === 'shared' ? 'Compartida: el máximo cuenta entre todos.' : 'Cada hijo tiene su propio máximo.'} />
            {!d.unlimited ? <Field label="Máximo de veces al día">{(id) => <input id={id} className="field num w-28" type="number" min={2} max={50} value={d.maxPerDay} onChange={(e) => set('maxPerDay', Math.max(2, Number(e.target.value)))} />}</Field> : null}
          </div>
        ) : null}
        {d.recurrence === 'as_needed' ? (
          <Field label="Después de hacerla, vuelve en (días)" hint="Vacío = sin espera. Mientras espera, los hijos la ven en gris y no la pueden marcar.">
            {(id) => <input id={id} className="field num w-28" type="number" min={1} max={365} value={d.cooldownDays} onChange={(e) => set('cooldownDays', e.target.value)} placeholder="Sin espera" />}
          </Field>
        ) : null}

        {d.recurrence === 'as_needed' ? null : d.checkMode ? (
          <div className="space-y-3 rounded-2xl border border-[var(--line)] p-4">
            <p className="text-sm muted">Los puntos de arriba (pueden ser 0) se dan solo si la marcas como cumplida.</p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Si no se cumple (min)" hint="Se restan de su pantalla. Nunca baja de 0.">{(id) => <input id={id} className="field num" type="number" min={0} max={1440} value={d.penaltyMinutes} onChange={(e) => set('penaltyMinutes', Math.max(0, Number(e.target.value)))} />}</Field>
              <Field label="Si se cumple (min)" hint="Minutos de pantalla de premio.">{(id) => <input id={id} className="field num" type="number" min={0} max={1440} value={d.successMinutes} onChange={(e) => set('successMinutes', Math.max(0, Number(e.target.value)))} />}</Field>
            </div>
          </div>
        ) : (
          <Disclosure title="Hora límite" summary={d.dueTime || d.dueTimeWeekend ? `${d.dueTime ? `L–V ${d.dueTime}` : ''}${d.dueTime && d.dueTimeWeekend ? ' · ' : ''}${d.dueTimeWeekend ? `S–D ${d.dueTimeWeekend}` : ''}${d.latePercent < 100 ? ` · tarde ${d.latePercent} %` : ''}` : 'Sin hora límite'} defaultOpen={!!(d.dueTime || d.dueTimeWeekend)}>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Lunes a viernes">{(id) => <input id={id} type="time" className="field" value={d.dueTime} onChange={(e) => set('dueTime', e.target.value)} />}</Field>
              <Field label="Fin de semana y festivos">{(id) => <input id={id} type="time" className="field" value={d.dueTimeWeekend} onChange={(e) => set('dueTimeWeekend', e.target.value)} />}</Field>
            </div>
            <p className="text-sm muted">Si dejas vacío el fin de semana, se usa la hora de lunes a viernes. Los festivos se marcan en Ajustes.</p>
            <Field label="Valor si llega tarde (%)" hint="100 = sin cambio. Cuenta cuando tu hijo pulsa «Hecha». Puede hacerla hasta las 23:59.">
              {(id) => <input id={id} className="field num w-28" type="number" min={0} max={100} value={d.latePercent} onChange={(e) => set('latePercent', Math.min(100, Math.max(0, Number(e.target.value))))} />}
            </Field>
          </Disclosure>
        )}

        <Disclosure title="Bono extra" summary={d.bonusKind === 'none' ? 'Sin bono' : d.bonusSurprise ? 'Sorpresa' : 'Bono visible'} defaultOpen={d.bonusKind !== 'none'}>
          <ChipChoice<Draft['bonusKind']> label="Tipo de bono" value={d.bonusKind} onChange={(v) => set('bonusKind', v)} options={[
            { value: 'none', label: 'Sin bono' }, { value: 'points', label: 'Puntos extra' }, { value: 'screen', label: 'Minutos de pantalla' },
            { value: 'text', label: 'Texto libre (lo cumples tú)' }, { value: 'reward', label: 'Recompensa del catálogo' },
          ]} />
          {d.bonusKind === 'points' ? <Field label="Puntos extra">{(id) => <input id={id} className="field num w-28" type="number" min={1} max={10000} value={d.bonusPoints} onChange={(e) => set('bonusPoints', Math.max(1, Number(e.target.value)))} />}</Field> : null}
          {d.bonusKind === 'screen' ? <Field label="Minutos de pantalla">{(id) => <input id={id} className="field num w-28" type="number" min={1} max={1440} value={d.bonusMinutes} onChange={(e) => set('bonusMinutes', Math.max(1, Number(e.target.value)))} />}</Field> : null}
          {d.bonusKind === 'text' ? <Field label="¿Qué gana?" hint="Lo cumples tú a mano y lo marcas en Validar.">{(id) => <input id={id} className="field" value={d.bonusText} onChange={(e) => set('bonusText', e.target.value)} maxLength={200} placeholder="Helado el sábado" />}</Field> : null}
          {d.bonusKind === 'reward' ? (
            <ChoiceList label="Recompensa gratis" hint="Del catálogo de Premios. No gasta puntos." value={d.bonusRewardId} onChange={(v) => set('bonusRewardId', v)} searchLabel="Buscar recompensa"
              options={(rewards.data?.rewards ?? []).map((r) => ({ value: r.id, title: r.title, icon: r.icon || '🎁' }))} />
          ) : null}
          {d.bonusKind !== 'none' ? (
            <div className="divide-y divide-[var(--line)] rounded-2xl bg-[var(--chip)]/50 px-4">
              <Toggle checked={d.bonusSurprise} onChange={(v) => set('bonusSurprise', v)} label="Sorpresa" description="Tu hijo ve «Sorpresa» sin saber qué es. La gana una sola vez, la primera que la haga." />
              {d.bonusSurprise && d.bonusKind === 'reward' ? <Toggle checked={d.bonusAllowSwap} onChange={(v) => set('bonusAllowSwap', v)} label="Permitir un cambio" description="Podrá elegir otro premio habilitado del mismo valor antes de recibirlo." /> : null}
              {!d.checkMode ? <Toggle checked={d.bonusOnTimeOnly} onChange={(v) => set('bonusOnTimeOnly', v)} label="Solo si llega a tiempo" description="Si es tarde, no hay bono. Si no, se gana siempre." /> : null}
            </div>
          ) : null}
        </Disclosure>
      </div>
    </Sheet>
  );
}

/** Calendario por semana o por mes: arriba los días con «hechas/total» y abajo la lista del día elegido. */
function CalendarView({ today }: { today: string }) {
  const [mode, setMode] = useState<'week' | 'month'>('week');
  const [offset, setOffset] = useState(0);
  const [day, setDay] = useState(today);
  const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00`).getDay() + 6) % 7));
  let first: string, last: string, label: string, monthKey = '';
  if (mode === 'week') {
    first = addDays(mondayOf(today), offset * 7);
    last = addDays(first, 6);
    label = `${fmtDate(first)} – ${fmtDate(last)}`;
  } else {
    const base = new Date(`${today.slice(0, 7)}-01T12:00:00`);
    base.setMonth(base.getMonth() + offset);
    monthKey = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`;
    const end = new Date(base.getFullYear(), base.getMonth() + 1, 0, 12);
    first = mondayOf(`${monthKey}-01`);
    last = addDays(mondayOf(`${monthKey}-${String(end.getDate()).padStart(2, '0')}`), 6);
    label = base.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  }
  const days: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  const { data } = useQuery({
    queryKey: ['instances', 'range', first, last],
    queryFn: () => api<{ instances: Instance[] }>(`/instances?from=${first}&to=${last}`),
  });
  const byDay = new Map<string, Instance[]>();
  for (const i of data?.instances ?? []) byDay.set(i.due_date, [...(byDay.get(i.due_date) ?? []), i]);
  const list = byDay.get(day) ?? [];
  const switchMode = (m: 'week' | 'month') => { setMode(m); setOffset(0); setDay(today); };
  return (
    <div>
      <div className="mb-3 flex justify-end">
        <Segmented label="Periodo" value={mode} onChange={switchMode} options={[{ value: 'week', label: 'Semana' }, { value: 'month', label: 'Mes' }]} />
      </div>
      <div className="mb-4 flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={() => setOffset((o) => o - 1)}><ChevronLeft size={16} aria-hidden /> Anterior</Button>
        <span className="font-bold first-letter:uppercase" aria-live="polite">{label}</span>
        <Button variant="ghost" size="sm" onClick={() => setOffset((o) => o + 1)}>Siguiente <ChevronRight size={16} aria-hidden /></Button>
      </div>
      {mode === 'month' ? (
        <div className="mb-1.5 grid grid-cols-7 gap-1 text-center text-xs font-bold muted" aria-hidden>
          {WEEKDAYS.map((w) => <span key={w}>{w}</span>)}
        </div>
      ) : null}
      <div className={`mb-5 grid grid-cols-7 ${mode === 'month' ? 'gap-1' : 'gap-1.5'}`}>
        {days.map((dd, i) => {
          const items = byDay.get(dd) ?? [];
          const done = items.filter((x) => x.status === 'approved').length;
          const sel = dd === day;
          const outside = mode === 'month' && !dd.startsWith(monthKey);
          return (
            <button key={dd} type="button" onClick={() => setDay(dd)} aria-pressed={sel}
              aria-label={`${fmtDate(dd, { weekday: 'long', day: 'numeric', month: 'long' })}: ${items.length ? `${done} de ${items.length} hechas` : 'sin tareas'}`}
              className={`flex flex-col items-center gap-0.5 rounded-2xl transition ${mode === 'month' ? 'py-1.5' : 'py-2.5'} ${sel ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'bg-[var(--card)] border border-[var(--line)]'} ${outside && !sel ? 'opacity-45' : ''}`}>
              {mode === 'week' ? <span className="text-xs font-bold opacity-70">{WEEKDAYS[i]}</span> : null}
              <span className={`num font-extrabold ${mode === 'month' ? 'text-base' : 'text-lg'} ${dd === today && !sel ? 'text-tangerine' : ''}`}>{Number(dd.slice(8))}</span>
              <span className="num text-[11px] opacity-70">{items.length ? `${done}/${items.length}` : '–'}</span>
            </button>
          );
        })}
      </div>
      {mode === 'month' ? <p className="-mt-3 mb-4 text-xs muted">Las tareas repetidas se preparan con dos semanas de antelación.</p> : null}
      {list.length ? <ul className="space-y-2">{list.map((i) => <TaskRow key={i.id} inst={i} showAssignee />)}</ul> : <div className="card"><Empty icon={<CalendarDays />} title="Día libre">No hay tareas este día.</Empty></div>}
    </div>
  );
}

function TaskCard({ t, onEdit, onArchive, children }: { t: Task; onEdit: () => void; onArchive: () => void; children?: ReactNode }) {
  return (
    <li className="card p-3.5">
      <div className="flex items-center gap-3">
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-[var(--radius-tile)] bg-[var(--chip)] text-2xl">{t.icon}</span>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-bold [overflow-wrap:anywhere]">{t.title}</p>
          <p className="line-clamp-2 text-sm muted">{describeRecurrence(t)} · {t.assignees.length > 1 ? (t.rotation_fair ? 'Por turnos, según quién la hizo' : MODE_LABEL[t.assignment_mode]) : t.assignees[0]?.display_name}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {t.category ? <Badge>{categoryLabel(t.category)}</Badge> : null}
            {t.check_mode ? <Badge tone="sky">La marca un adulto{t.penalty_minutes ? ` · −${minutesLabel(t.penalty_minutes)}` : ''}</Badge> : null}
            {t.due_time || t.due_time_weekend ? <Badge>⏰ {t.due_time?.slice(0, 5) ?? '—'}{t.due_time_weekend ? ` / ${t.due_time_weekend.slice(0, 5)}` : ''}{t.late_percent < 100 ? ` · ${t.late_percent} %` : ''}</Badge> : null}
            <BonusChip bonus={t.bonus} />
          </div>
          <div className="mt-1.5 flex -space-x-1.5">
            {t.assignees.map((a) => <Avatar key={a.id} name={a.display_name} avatar={a.avatar} colorKey={a.color} size={22} ring />)}
          </div>
        </div>
        <PointsPill points={t.points} />
        <div className="flex flex-col">
          <IconButton label={`Editar «${t.title}»`} onClick={onEdit}><Pencil size={17} /></IconButton>
          <IconButton label={`Archivar «${t.title}»`} onClick={onArchive}><Trash2 size={17} /></IconButton>
        </div>
      </div>
      {children}
    </li>
  );
}

const DURATIONS: { days: number | null; label: string }[] = [
  { days: 1, label: 'Solo hoy' }, { days: 3, label: '3 días' }, { days: 7, label: '1 semana' }, { days: null, label: 'Sin fin' },
];

/** Estado de una tarea «cuando haga falta» y su interruptor: pausar en un toque, activar eligiendo cuánto tiempo. */
function Availability({ t, today }: { t: Task; today: string }) {
  const toast = useToast();
  const invalidate = useInvalidateAll();
  const [choosing, setChoosing] = useState(false);
  const set = useMutation({
    mutationFn: (b: { pause: true } | { days: number | null }) => post<{ task: Task }>(`/tasks/${t.id}/availability`, b),
    onSuccess: (r, b) => {
      setChoosing(false);
      toast('pause' in b ? `«${t.title}» en pausa` : r.task.end_date ? `«${t.title}» activa hasta el ${fmtDate(r.task.end_date, { weekday: 'long', day: 'numeric' })}` : `«${t.title}» activa`);
      invalidate();
    },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  const ended = !!t.end_date && t.end_date < today;
  const active = !ended && t.start_date <= today;
  const status = ended ? 'En pausa' : !active ? `Desde el ${fmtDate(t.start_date, { weekday: 'long', day: 'numeric' })}`
    : t.end_date ? (t.end_date === today ? 'Activa solo hoy' : `Activa hasta el ${fmtDate(t.end_date, { weekday: 'long', day: 'numeric' })}`) : 'Activa';
  return (
    <div className="mt-3 border-t border-[var(--line)] pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={active ? 'leaf' : 'muted'}>{status}</Badge>
        <div className="ml-auto flex gap-2">
          {active ? (
            <>
              <Button size="sm" variant="secondary" disabled={set.isPending} onClick={() => setChoosing((v) => !v)} aria-expanded={choosing} aria-label={`Cambiar cuánto tiempo está activa «${t.title}»`}>Cambiar</Button>
              <Button size="sm" variant="secondary" loading={set.isPending && !choosing} onClick={() => set.mutate({ pause: true })} aria-label={`Pausar «${t.title}»`}><Pause size={16} aria-hidden /> Pausar</Button>
            </>
          ) : (
            <Button size="sm" variant="success" disabled={set.isPending} onClick={() => setChoosing((v) => !v)} aria-expanded={choosing} aria-label={`Activar «${t.title}»`}><Play size={16} aria-hidden /> Activar</Button>
          )}
        </div>
      </div>
      {choosing ? (
        <div className="mt-3" role="group" aria-label={`¿Cuánto tiempo activa «${t.title}»?`}>
          <p className="mb-2 text-sm font-bold">¿Cuánto tiempo?</p>
          <div className="flex flex-wrap gap-2">
            {DURATIONS.map((d) => (
              <Button key={d.label} size="sm" variant="secondary" className="whitespace-nowrap" disabled={set.isPending} onClick={() => set.mutate({ days: d.days })}>{d.label}</Button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function Tasks() {
  const [view, setView] = useState<'list' | 'week'>('list');
  const [editing, setEditing] = useState<{ draft: Draft; key: number } | null>(null);
  const tasks = useQuery({ queryKey: ['tasks'], queryFn: () => api<{ tasks: Task[] }>('/tasks') });
  const fam = useQuery({ queryKey: ['family'], queryFn: () => api<{ members: User[] }>('/family') });
  const today = useQuery({ queryKey: ['instances', 'today-all'], queryFn: () => api<{ today: string; instances: Instance[] }>('/instances') });
  const invalidate = useInvalidateAll();
  const undoable = useArchiveWithUndo();
  const remove = useMutation({
    mutationFn: (t: { id: string; title: string }) => del(`/tasks/${t.id}`),
    onSuccess: (_r, t) => { undoable(`«${t.title}» archivada`, () => post(`/tasks/${t.id}/restore`).then(invalidate)); invalidate(); },
  });
  const todayStr = today.data?.today ?? new Date().toISOString().slice(0, 10);

  const open = (t: Task | null, tpl?: TaskTemplate) => {
    const draft = toDraft(t, todayStr);
    setEditing({ draft: tpl ? withTemplate(draft, tpl) : draft, key: Date.now() });
  };
  const [cat, setCat] = useState<TaskCategory | 'all'>('all');
  const loaded = tasks.data?.tasks ?? [];
  const usedCats = TASK_CATEGORIES.filter((c) => loaded.some((t) => t.category === c.value));
  const all = cat === 'all' ? loaded : loaded.filter((t) => t.category === cat);
  const asNeeded = all.filter((t) => t.recurrence === 'as_needed');
  const others = all.filter((t) => t.recurrence !== 'as_needed');

  return (
    <div>
      <PageHeader title="Tareas" subtitle="Crea, reparte y programa las tareas de casa." action={<Button onClick={() => open(null)}><Plus size={18} /> Nueva</Button>} />
      <div className="mb-5">
        <Segmented label="Vista" value={view} onChange={setView} options={[{ value: 'list', label: 'Todas' }, { value: 'week', label: 'Calendario' }]} />
      </div>
      {view === 'week' ? (
        <CalendarView today={todayStr} />
      ) : tasks.isLoading ? (
        <Loading />
      ) : loaded.length ? (
        <>
          {usedCats.length ? (
            <div className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Filtrar por categoría">
              {[{ value: 'all' as const, label: 'Todas las categorías' }, ...usedCats].map((c) => (
                <button key={c.value} type="button" aria-pressed={cat === c.value} onClick={() => setCat(c.value)}
                  className={`h-11 shrink-0 rounded-full px-3.5 text-sm font-bold transition-colors ${cat === c.value ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'bg-[var(--chip)] text-[var(--fg-2)]'}`}>
                  {c.label}
                </button>
              ))}
            </div>
          ) : null}
          {asNeeded.length ? (
            <section className="mb-6" aria-label="Cuando haga falta">
              <h2 className="mb-1 text-lg font-bold">Cuando haga falta</h2>
              <p className="mb-3 text-sm muted">Actívalas solo cuando toque, por unos días o hasta que las pauses.</p>
              <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {asNeeded.map((t) => (
                  <TaskCard key={t.id} t={t} onEdit={() => open(t)} onArchive={() => remove.mutate(t)}>
                    <Availability t={t} today={todayStr} />
                  </TaskCard>
                ))}
              </ul>
            </section>
          ) : null}
          {others.length && asNeeded.length ? <h2 className="mb-3 text-lg font-bold">Con fecha o repetición</h2> : null}
          {others.length ? (
            <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {others.map((t) => (
                <TaskCard key={t.id} t={t} onEdit={() => open(t)} onArchive={() => remove.mutate(t)} />
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <div className="card">
          <Empty icon={<ListChecks />} title="Aún no hay tareas">Empieza por algo diario y sencillo. Toca una idea, elige quién la hace y créala.</Empty>
          <ul className="grid grid-cols-1 gap-2 px-4 pb-4 min-[440px]:grid-cols-2" aria-label="Ideas para empezar">
            {TASK_TEMPLATES.slice(0, 8).map((t) => (
              <li key={t.title}>
                <button type="button" onClick={() => open(null, t)} className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-[var(--chip)] px-3.5 text-left font-bold transition-colors hover:bg-[var(--line)]">
                  <span aria-hidden className="text-xl">{t.icon}</span>
                  <span className="min-w-0 flex-1">{t.title}<small className="block font-normal muted">{describeRecurrence({ recurrence: t.recurrence, weekdays: t.weekdays, month_day: null, start_date: todayStr })} · {t.points} pts</small></span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex justify-center pb-8"><Button variant="secondary" onClick={() => open(null)}><Plus size={18} /> Crear otra desde cero</Button></div>
        </div>
      )}
      {editing && fam.data ? <TaskEditor key={editing.key} open onClose={() => setEditing(null)} initial={editing.draft} members={fam.data.members} /> : null}
    </div>
  );
}
