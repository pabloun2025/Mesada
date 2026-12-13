import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft, Ban, Camera, Check, Clock, Hourglass, RotateCcw, ShieldCheck, Undo2, Users, X } from 'lucide-react';
import type { Instance, User } from '../lib/types';
import { api } from '../lib/api';
import { remaining, useNow } from '../lib/deadline';
import { backLabel, euros } from '../lib/format';
import { useSession } from '../lib/session';
import { useReassign, useSkip, useUnmark } from '../lib/hooks';
import { Avatar, Badge, PointsPill } from './ui';
import { BonusChip } from './BonusChip';

const STATUS: Record<string, { label: string; tone: 'muted' | 'sky' | 'sun' | 'berry' | 'leaf' }> = {
  pending: { label: 'Por hacer', tone: 'muted' },
  submitted: { label: 'Esperando validación', tone: 'sun' },
  approved: { label: 'Hecha', tone: 'leaf' },
  rejected: { label: 'Necesita repaso', tone: 'berry' },
  expired: { label: 'Vencida', tone: 'berry' },
  declined: { label: 'Rechazada', tone: 'berry' },
  skipped: { label: 'No aplica', tone: 'muted' },
};

/** Hora límite con cuenta atrás viva; pasada la hora, avisa de que ahora vale menos. */
function Deadline({ inst }: { inst: Instance }) {
  const now = useNow();
  if (!inst.deadline_at || !inst.deadline_time) return null;
  const left = new Date(inst.deadline_at).getTime() - now;
  if (left > 0) {
    const soon = left <= 30 * 60_000;
    return (
      <span className={`inline-flex items-center gap-1 font-bold ${soon ? 'text-berry-deep' : 'muted'}`}>
        <Clock size={14} aria-hidden /> Antes de las {inst.deadline_time}{left < 24 * 3_600_000 ? ` · quedan ${remaining(left)}` : ''}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-bold text-berry-deep">
      <Clock size={14} aria-hidden /> Pasó la hora de las {inst.deadline_time}{inst.late_percent < 100 ? ` · vale el ${inst.late_percent} %` : ''}
    </span>
  );
}

/** «+15 min»: los minutos de pantalla que da la tarea, junto a los puntos y los euros. */
function MinutesPill({ minutes }: { minutes: number }) {
  return (
    <span className="num inline-flex h-7 items-center rounded-full bg-sky-soft px-2.5 text-sm font-bold text-[#1d4fb0] dark:bg-sky/20 dark:text-[#a9c7ff]" aria-label={`Más ${minutes} minutos de pantalla`}>
      +{minutes} min
    </span>
  );
}

/** Valor en euros de los puntos de la tarea, junto a «+10 ★». */
function Euro({ text }: { text: string }) {
  return <span className="num text-xs font-bold text-leaf-deep dark:text-[#7fe0b2]"><span aria-hidden className="hidden sm:inline">· </span>{text}</span>;
}

export function TaskRow({
  inst,
  onComplete,
  showAssignee = false,
  canComplete = false,
  busy = false,
  celebrate = true,
}: {
  inst: Instance;
  onComplete?: (inst: Instance) => void;
  showAssignee?: boolean;
  canComplete?: boolean;
  busy?: boolean;
  celebrate?: boolean;
}) {
  const [justDone, setJustDone] = useState(false);
  const unmark = useUnmark();
  const skip = useSkip();
  const reassign = useReassign();
  const [passing, setPassing] = useState(false);
  const members = useQuery({ queryKey: ['family'], queryFn: () => api<{ members: User[] }>('/family'), enabled: passing });
  const others = (members.data?.members ?? []).filter((m) => m.role === 'child' && m.active && m.id !== inst.assignee_id);
  const { family } = useSession();
  const skipped = inst.status === 'skipped';
  const canSkip = !!inst.can_skip;
  const euroOf = (pts: number) => euros(Math.floor((pts * family.rate_cents) / family.rate_points));
  const points = inst.points + (inst.promotion?.extra_points ?? 0);
  const mins = inst.status === 'declined' ? 0 : inst.minutes_reward ?? 0;
  const waiting = !!inst.blocked_until;
  const doable = canComplete && !inst.check_mode && !waiting && (inst.status === 'pending' || inst.status === 'rejected');
  const finished = inst.status === 'approved' || inst.status === 'submitted';
  const st = STATUS[inst.status];
  const now = useNow();
  const open = inst.status === 'pending' || inst.status === 'rejected';
  const isLate = open && !!inst.deadline_at && new Date(inst.deadline_at).getTime() < now && inst.late_points !== inst.points;
  const check = inst.check_mode;
  const checkLabel = !check ? null : skipped ? 'No aplica' : inst.check_met === true ? 'Cumplida' : inst.check_met === false ? `No cumplida${inst.penalty_minutes ? ` · −${inst.penalty_minutes} min` : ''}` : 'La marca un adulto';

  return (
    <li className={`card flex items-center gap-3 p-3 pr-3.5 ${waiting || skipped ? 'opacity-60' : ''} ${waiting ? 'grayscale' : ''}`} aria-disabled={waiting || undefined}>
      <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-[var(--radius-tile)] bg-[var(--chip)] text-2xl">
        {inst.icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className={`font-bold leading-snug ${inst.status === 'approved' ? 'text-[var(--fg-3)] line-through decoration-2 decoration-leaf/60' : ''}`}>{inst.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
          {check ? (
            <Badge tone={inst.check_met === true ? 'leaf' : inst.check_met === false ? 'berry' : 'muted'}>
              {inst.check_met === true ? <Check size={12} aria-hidden /> : inst.check_met === false ? <X size={12} aria-hidden /> : <ShieldCheck size={12} aria-hidden />} {checkLabel}
            </Badge>
          ) : inst.review_outcome === 'partial' && inst.status === 'approved' ? (
            <Badge tone="sun">Premio parcial: +{inst.points} de {inst.task_points}</Badge>
          ) : inst.status !== 'pending' ? <Badge tone={st.tone}>{st.label}</Badge> : null}
          {!check && inst.on_time === false && !open ? <Badge tone="sun">Con retraso</Badge> : null}
          {showAssignee && inst.assignee_name ? (
            <span className="inline-flex items-center gap-1 muted">
              <Avatar name={inst.assignee_name} avatar={inst.assignee_avatar} colorKey={inst.assignee_color} size={18} />
              {inst.assignee_name}
            </span>
          ) : null}
          {waiting ? <Badge tone="muted"><Clock size={12} aria-hidden /> {backLabel(inst.blocked_until!, inst.due_date)}</Badge> : null}
          {inst.repeatable && inst.done_count > 0 ? (
            <Badge tone="leaf">{inst.max_per_day ? `Hecha ${inst.done_count} de ${inst.max_per_day} hoy` : `Hecha ${inst.done_count} ${inst.done_count === 1 ? 'vez' : 'veces'} hoy`}</Badge>
          ) : null}
          {inst.recurrence === 'as_needed' && !inst.completed_by_name ? <Badge tone="sky">Cuando haga falta</Badge> : null}
          {inst.assignment_mode === 'shared' && !inst.adult_logged ? (
            <span className="inline-flex items-center gap-1 muted"><Users size={14} aria-hidden /> {inst.completed_by_name ? `Hecha por ${inst.completed_by_name}` : 'Compartida'}</span>
          ) : null}
          {inst.assignment_mode === 'rotation' ? <span className="inline-flex items-center gap-1 muted"><RotateCcw size={14} aria-hidden /> Por turnos</span> : null}
          {open && !check ? <Deadline inst={inst} /> : null}
          {check && open && inst.penalty_minutes ? <span className="muted">Si no se cumple: −{inst.penalty_minutes} min de pantalla</span> : null}
          {(open || inst.status === 'submitted') && !(inst.bonus && !inst.bonus.surprise && inst.bonus.kind === 'screen' && !inst.bonus.onTimeOnly) ? <BonusChip bonus={inst.bonus} /> : null}
          {inst.requires_photo && !inst.adult_logged ? <span className="inline-flex items-center gap-1 muted"><Camera size={14} aria-hidden /> Con foto</span> : null}
        </div>
        {inst.promotion ? <p className="mt-1.5 text-sm font-bold text-leaf-deep dark:text-[#7fe0b2]">{inst.points} + {inst.promotion.extra_points} = {inst.points + inst.promotion.extra_points} pts{inst.status === 'pending' ? ' · solo hoy · un uso' : ' · promoción'}</p> : null}
        {inst.adult_logged ? (
          <p className="mt-1.5 text-sm muted">{inst.completed_by_name ? `La hizo ${inst.completed_by_name} · ` : ''}Registrada por {inst.registered_by_name ?? 'un adulto'}{inst.review_note ? ` · «${inst.review_note}»` : ''}</p>
        ) : null}
        {(inst.status === 'rejected' || inst.status === 'declined' || inst.review_outcome === 'partial') && inst.review_note ? (
          <p className={`mt-1.5 text-sm ${inst.review_outcome === 'partial' ? 'text-sun-ink dark:text-sun' : 'text-berry-deep'}`}>«{inst.review_note}»</p>
        ) : null}
        {inst.can_unmark ? (
          <button
            type="button"
            disabled={unmark.isPending}
            onClick={() => unmark.mutate(inst.id)}
            aria-label={`Desmarcar «${inst.title}»`}
            className="mt-1 -ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-tangerine-deep underline underline-offset-4 hover:bg-[var(--chip)] disabled:opacity-50"
          >
            <Undo2 size={16} aria-hidden /> Desmarcar
          </button>
        ) : null}
        {canSkip ? (
          <button
            type="button"
            disabled={skip.isPending}
            onClick={() => skip.mutate({ id: inst.id, skip: !skipped })}
            aria-label={skipped ? `Volver a contar «${inst.title}» ese día` : `«${inst.title}» no aplica ese día`}
            className="mt-1 -ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-[var(--fg-2)] underline underline-offset-4 hover:bg-[var(--chip)] disabled:opacity-50"
          >
            {skipped ? <><Undo2 size={16} aria-hidden /> Sí aplica</> : <><Ban size={16} aria-hidden /> No aplica</>}
          </button>
        ) : null}
        {inst.can_reassign ? (
          <button
            type="button"
            onClick={() => setPassing((v) => !v)}
            aria-expanded={passing}
            aria-label={`Pasar «${inst.title}» a otro hijo`}
            className="mt-1 -ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-[var(--fg-2)] underline underline-offset-4 hover:bg-[var(--chip)]"
          >
            <ArrowRightLeft size={16} aria-hidden /> Pasar a…
          </button>
        ) : null}
        {passing ? (
          <div className="mt-1 flex flex-wrap gap-2" role="group" aria-label={`¿Quién hace «${inst.title}»?`}>
            {members.isLoading ? <span className="text-sm muted">Cargando…</span> : others.length ? others.map((k) => (
              <button key={k.id} type="button" disabled={reassign.isPending}
                onClick={() => reassign.mutate({ id: inst.id, userId: k.id, name: k.display_name }, { onSuccess: () => setPassing(false) })}
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--chip)] px-3 text-sm font-bold transition-colors hover:bg-[var(--line)] disabled:opacity-50">
                <Avatar name={k.display_name} avatar={k.avatar} colorKey={k.color} size={22} /> {k.display_name}
              </button>
            )) : <span className="text-sm muted">No hay otro hijo a quien pasarla.</span>}
          </div>
        ) : null}
        {inst.status === 'declined' && (inst.penalty_points || inst.penalty_screen) ? (
          <p className="mt-1 text-sm font-bold text-berry-deep">
            Se te ha restado {[inst.penalty_points ? `${inst.penalty_points} puntos` : '', inst.penalty_screen ? `${inst.penalty_screen} min de pantalla` : ''].filter(Boolean).join(' y ')}.
          </p>
        ) : null}
      </div>
      <div className="relative flex shrink-0 items-center gap-2.5">
        {isLate ? (
          <span className="flex flex-col items-end gap-0.5 sm:flex-row sm:items-center sm:gap-1.5" aria-label={`Ahora vale ${inst.late_points} puntos en vez de ${inst.points}`}>
            <span className="flex items-center gap-1">
              <span className="num text-sm font-bold text-[var(--fg-3)] line-through decoration-2">{inst.points}</span>
              <PointsPill points={inst.late_points} star />
            </span>
            <Euro text={euroOf(inst.late_points)} />
          </span>
        ) : skipped ? null : check && inst.points === 0 ? (mins > 0 ? <MinutesPill minutes={mins} /> : null) : inst.status === 'declined' ? null : (
          <span className="flex flex-col items-end gap-0.5 sm:flex-row sm:items-center sm:gap-1.5">
            <PointsPill points={points} tone={inst.status === 'approved' ? 'leaf' : 'tangerine'} star />
            {points > 0 ? <Euro text={euroOf(points)} /> : null}
            {mins > 0 ? <MinutesPill minutes={mins} /> : null}
          </span>
        )}
        {justDone && celebrate ? (
          <span aria-hidden className="anim-rise num pointer-events-none absolute -top-2 right-1 font-extrabold text-tangerine">+{isLate ? inst.late_points : inst.points}</span>
        ) : null}
        {doable ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setJustDone(true);
              onComplete?.(inst);
            }}
            aria-label={`Marcar «${inst.title}» como hecha`}
            className="flex size-11 items-center justify-center rounded-full border-2 border-[var(--line)] text-transparent transition hover:border-tangerine hover:text-tangerine/50 active:scale-90 disabled:opacity-50"
          >
            <Check size={22} strokeWidth={3} />
          </button>
        ) : inst.status === 'declined' ? (
          <span className="anim-pop flex size-11 items-center justify-center rounded-full bg-berry text-white" aria-hidden><X size={20} strokeWidth={3} /></span>
        ) : finished ? (
          <span className={`anim-pop flex size-11 items-center justify-center rounded-full text-white ${inst.status === 'approved' ? 'bg-leaf' : 'bg-sun'}`} aria-hidden>
            {inst.status === 'approved' ? <Check size={22} strokeWidth={3} /> : <Hourglass size={18} />}
          </span>
        ) : null}
      </div>
    </li>
  );
}
