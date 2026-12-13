import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Gift, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, del, patch, put, post } from '../lib/api';
import { useInvalidateAll } from '../lib/hooks';
import type { BadgeTier, ChallengeData, ChallengeKind, PrizeView, Reward, Task } from '../lib/types';
import { Button, ChoiceList, Field, IconButton, Segmented, Sheet, Toggle, useArchiveWithUndo, useConfirm, useToast } from './ui';
import { BadgePin } from './Badges';

/** Administración de chapas y retos (D76): premios por chapa, chapas propias y el reto de la semana. */

type PrizeKind = PrizeView['kind'];
export interface PrizeInput { kind: PrizeKind; points?: number; minutes?: number; text?: string; rewardId?: string }
type StoredPrize = PrizeView & PrizeInput;

interface CatalogItem { key: string; family: string; title: string; icon: string; tier: BadgeTier | null; name: string; description: string; prize: StoredPrize | null }
interface CustomBadge { id: string; title: string; taskId: string; taskTitle: string; rule: 'streak_ok' | 'done_count'; goal: number; prize: StoredPrize | null }

const KIND_OPTIONS: { value: PrizeKind | 'none'; label: string }[] = [
  { value: 'none', label: 'Nada' },
  { value: 'points', label: 'Puntos' },
  { value: 'screen', label: 'Pantalla' },
  { value: 'text', label: 'Otra cosa' },
  { value: 'reward', label: 'Recompensa' },
];

/** Elige el premio: puntos, minutos de pantalla, algo a cumplir en casa o una recompensa del catálogo. */
function PrizePicker({ value, onChange }: { value: PrizeInput | null; onChange: (p: PrizeInput | null) => void }) {
  const rewards = useQuery({ queryKey: ['rewards'], queryFn: () => api<{ rewards: Reward[] }>('/rewards') });
  const kind = value?.kind ?? 'none';
  const setKind = (k: PrizeKind | 'none') => {
    if (k === 'none') return onChange(null);
    onChange({ kind: k, points: 20, minutes: 30, text: '', rewardId: rewards.data?.rewards[0]?.id });
  };
  return (
    <div className="space-y-3">
      <Segmented label="Premio" value={kind} onChange={setKind} options={KIND_OPTIONS} wrap />
      {value?.kind === 'points' ? (
        <Field label="Puntos extra">{(id) => <input id={id} className="field num w-32" type="number" min={1} max={10000} value={value.points ?? ''} onChange={(e) => onChange({ ...value, points: Number(e.target.value) })} />}</Field>
      ) : value?.kind === 'screen' ? (
        <Field label="Minutos de pantalla">{(id) => <input id={id} className="field num w-32" type="number" min={1} max={1440} value={value.minutes ?? ''} onChange={(e) => onChange({ ...value, minutes: Number(e.target.value) })} />}</Field>
      ) : value?.kind === 'text' ? (
        <Field label="Qué gana" hint="Lo cumplís vosotros. Os avisamos cuando lo gane">{(id) => <input id={id} className="field" maxLength={200} value={value.text ?? ''} placeholder="Juego F27" onChange={(e) => onChange({ ...value, text: e.target.value })} />}</Field>
      ) : value?.kind === 'reward' ? (
        rewards.data?.rewards.length ? (
          <ChoiceList label="Recompensa" value={value.rewardId ?? ''} onChange={(rewardId) => onChange({ ...value, rewardId })} searchLabel="Buscar recompensa"
            options={rewards.data!.rewards.map((r) => ({ value: r.id, title: r.title, icon: r.icon || '🎁', meta: `${r.cost_points} pts en Premios` }))} />
        ) : <p className="text-sm muted">No hay recompensas en el catálogo todavía</p>
      ) : null}
    </div>
  );
}

/** Lo que de verdad se manda: solo el campo del tipo elegido. */
function cleanPrize(p: PrizeInput | null): PrizeInput | null {
  if (!p) return null;
  if (p.kind === 'points') return { kind: 'points', points: p.points };
  if (p.kind === 'screen') return { kind: 'screen', minutes: p.minutes };
  if (p.kind === 'text') return { kind: 'text', text: p.text?.trim() };
  return { kind: 'reward', rewardId: p.rewardId };
}

const toInput = (p: StoredPrize | null | undefined): PrizeInput | null => (p ? { kind: p.kind, points: p.points, minutes: p.minutes, text: p.text, rewardId: p.rewardId } : null);

function PrizeSheet({ item, onClose }: { item: CatalogItem; onClose: () => void }) {
  const [prize, setPrize] = useState<PrizeInput | null>(toInput(item.prize));
  const [error, setError] = useState('');
  const invalidate = useInvalidateAll();
  const save = useMutation({
    mutationFn: () => put(`/badge-prizes/${item.key}`, cleanPrize(prize) ?? { kind: null }),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <Sheet open onClose={onClose} title={item.name} subtitle={item.description} footer={<Button className="w-full" loading={save.isPending} onClick={() => save.mutate()}>Guardar premio</Button>}>
      <PrizePicker value={prize} onChange={setPrize} />
      {error ? <p role="alert" className="mt-3 text-sm font-semibold text-berry-deep">{error}</p> : null}
      <p className="mt-4 text-sm muted">Si ya la ha ganado alguien, lo que recibió no cambia</p>
    </Sheet>
  );
}

/** Premio por chapa: una fila por chapa del catálogo, agrupadas por familia. */
export function BadgePrizesList() {
  const q = useQuery({ queryKey: ['badge-prizes'], queryFn: () => api<{ catalog: CatalogItem[] }>('/badge-prizes') });
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  if (!q.data) return null;
  return (
    <>
      <ul className="card divide-y divide-[var(--line)]">
        {q.data.catalog.map((b) => (
          <li key={b.key} className="flex items-center gap-3 p-3">
            <BadgePin icon={b.icon} tier={b.tier} earned size={40} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold leading-tight">{b.name.replace(/^Chapa /, '').replace(/^de /, '').replace(/^./, (c) => c.toUpperCase())}</p>
              <p className="text-sm muted">{b.description}{b.prize ? <span className="text-[var(--fg-2)]">. Premio: {b.prize.label.replace(/^Premio: /, '')}</span> : null}</p>
            </div>
            {/* Botón de icono, como en «Vuestras chapas»: con texto dejaba el nombre a una palabra por línea en el móvil. */}
            <IconButton label={`${b.prize ? 'Cambiar el premio' : 'Poner premio'} de la ${b.name.toLowerCase()}`} onClick={() => setEditing(b)}>
              {b.prize ? <Pencil size={18} aria-hidden /> : <Gift size={18} aria-hidden />}
            </IconButton>
          </li>
        ))}
      </ul>
      {editing ? <PrizeSheet item={editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function CustomBadgeEditor({ initial, onClose }: { initial: Partial<CustomBadge>; onClose: () => void }) {
  const tasks = useQuery({ queryKey: ['tasks'], queryFn: () => api<{ tasks: Task[] }>('/tasks') });
  const [b, setB] = useState({ title: initial.title ?? '', taskId: initial.taskId ?? '', rule: initial.rule ?? 'streak_ok', goal: initial.goal ?? 10 });
  const [prize, setPrize] = useState<PrizeInput | null>(toInput(initial.prize));
  const [error, setError] = useState('');
  const invalidate = useInvalidateAll();
  const list = (tasks.data?.tasks ?? []).filter((t) => t.recurrence !== 'once');
  const taskId = b.taskId || list[0]?.id || '';
  const task = list.find((t) => t.id === taskId);
  const noDeadline = b.rule === 'streak_ok' && task && !task.check_mode && !task.due_time && !task.due_time_weekend;
  const save = useMutation({
    mutationFn: () => {
      const body = { ...b, taskId, prize: cleanPrize(prize) };
      return initial.id ? patch(`/custom-badges/${initial.id}`, body) : post('/custom-badges', body);
    },
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <Sheet open onClose={onClose} title={initial.id ? 'Editar chapa' : 'Nueva chapa'} footer={<Button className="w-full" loading={save.isPending} disabled={!b.title.trim() || !taskId || !!noDeadline} onClick={() => save.mutate()}>Guardar</Button>}>
      <div className="space-y-4">
        <Field label="Nombre de la chapa">{(id) => <input id={id} className="field" value={b.title} maxLength={40} placeholder="Salir a tiempo" onChange={(e) => setB({ ...b, title: e.target.value })} />}</Field>
        <ChoiceList label="Tarea" value={taskId} onChange={(taskId) => setB({ ...b, taskId })} searchLabel="Buscar tarea"
          options={list.map((t) => ({ value: t.id, title: t.title, icon: t.icon || '✅' }))} />
        <div>
          <p className="mb-1.5 text-sm font-semibold">Cómo se cuenta</p>
          <Segmented label="Cómo se cuenta" value={b.rule} onChange={(rule) => setB({ ...b, rule })} options={[{ value: 'streak_ok', label: 'A tiempo, seguidas' }, { value: 'done_count', label: 'Hechas, en total' }]} wrap />
          <p className="mt-1.5 text-sm muted">{b.rule === 'streak_ok' ? 'Una vencida o hecha tarde vuelve a empezar la cuenta. «No aplica» no la rompe' : 'Cuenta cada vez que se aprueba, sin importar la hora'}</p>
          {noDeadline ? <p role="alert" className="mt-1.5 text-sm font-semibold text-berry-deep">Esa tarea no tiene hora límite. Ponle una o elige «Hechas, en total»</p> : null}
        </div>
        <Field label={b.rule === 'streak_ok' ? 'Cuántas seguidas' : 'Cuántas veces'}>{(id) => <input id={id} className="field num w-32" type="number" min={1} max={365} value={b.goal} onChange={(e) => setB({ ...b, goal: Number(e.target.value) })} />}</Field>
        <div>
          <p className="mb-1.5 text-sm font-semibold">Premio</p>
          <PrizePicker value={prize} onChange={setPrize} />
        </div>
        {error ? <p role="alert" className="text-sm font-semibold text-berry-deep">{error}</p> : null}
      </div>
    </Sheet>
  );
}

/** Chapas propias: «10 salidas a tiempo seguidas», con su premio. */
export function CustomBadges() {
  const q = useQuery({ queryKey: ['custom-badges'], queryFn: () => api<{ badges: CustomBadge[] }>('/custom-badges') });
  const [editing, setEditing] = useState<Partial<CustomBadge> | null>(null);
  const invalidate = useInvalidateAll();
  const undoable = useArchiveWithUndo();
  const archive = useMutation({
    mutationFn: (b: { id: string; title: string }) => del(`/custom-badges/${b.id}`),
    onSuccess: (_x, b) => { undoable(`Chapa «${b.title}» retirada. Quien ya la ganó la conserva`, () => post(`/custom-badges/${b.id}/restore`).then(invalidate)); invalidate(); },
  });
  const list = q.data?.badges ?? [];
  return (
    <>
      {list.length ? (
        <ul className="card mb-3 divide-y divide-[var(--line)]">
          {list.map((b) => (
            <li key={b.id} className="flex items-center gap-3 p-3">
              <BadgePin icon="Award" tier={null} earned size={40} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold leading-tight">{b.title}</p>
                <p className="text-sm muted">{b.goal} {b.rule === 'streak_ok' ? 'seguidas a tiempo' : 'veces'} en «{b.taskTitle}»{b.prize ? `. Premio: ${b.prize.label.replace(/^Premio: /, '')}` : ''}</p>
              </div>
              <IconButton label={`Editar «${b.title}»`} onClick={() => setEditing(b)}><Pencil size={17} /></IconButton>
              <IconButton label={`Retirar «${b.title}»`} onClick={() => archive.mutate(b)}><Trash2 size={17} /></IconButton>
            </li>
          ))}
        </ul>
      ) : null}
      <Button variant="secondary" onClick={() => setEditing({})}><Plus size={18} aria-hidden /> Nueva chapa</Button>
      {editing ? <CustomBadgeEditor initial={editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

const KINDS: { value: ChallengeKind; label: string; goal: { def: number; max: number } | null }[] = [
  { value: 'ontime_days', label: 'Días con todo a tiempo', goal: { def: 4, max: 7 } },
  { value: 'streak', label: 'Racha de días', goal: { def: 5, max: 30 } },
  { value: 'first_try', label: 'Tareas a la primera', goal: { def: 5, max: 50 } },
  { value: 'perfect_week', label: 'Semana perfecta', goal: null },
  { value: 'weekly_goal', label: 'Llegar al objetivo semanal', goal: null },
];

function ChallengeSheet({ week, data, onClose }: { week: 'current' | 'next'; data: ChallengeData; onClose: () => void }) {
  const c = week === 'current' ? data.current : data.next;
  const [kind, setKind] = useState<ChallengeKind>(c?.kind ?? 'ontime_days');
  const meta = KINDS.find((k) => k.value === kind)!;
  const [goal, setGoal] = useState(c?.goal ?? meta.goal?.def ?? 0);
  const [prize, setPrize] = useState<PrizeInput | null>((c?.prizeInput as PrizeInput | null) ?? null);
  const [repeat, setRepeat] = useState(c?.repeat ?? false);
  const [error, setError] = useState('');
  const invalidate = useInvalidateAll();
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => put('/challenge', { week, kind, ...(meta.goal ? { goal } : {}), prize: cleanPrize(prize), repeat }),
    onSuccess: () => { invalidate(); toast('Reto guardado'); onClose(); },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <Sheet open onClose={onClose} title={week === 'current' ? 'Reto de esta semana' : 'Reto de la semana que viene'} subtitle="Cada uno juega contra la meta: pueden ganar los dos"
      footer={<Button className="w-full" loading={save.isPending} onClick={() => save.mutate()}>Guardar reto</Button>}>
      <div className="space-y-4">
        <ChoiceList label="Reto" value={kind} onChange={(v) => { const k = v as ChallengeKind; setKind(k); setGoal(KINDS.find((x) => x.value === k)!.goal?.def ?? 0); }}
          options={KINDS.map((k) => ({ value: k.value, title: k.label }))} />
        {meta.goal ? (
          <Field label="Meta" hint={kind === 'ontime_days' ? 'Solo cuentan las tareas con hora límite' : undefined}>{(id) => <input id={id} className="field num w-32" type="number" min={1} max={meta.goal!.max} value={goal} onChange={(e) => setGoal(Number(e.target.value))} />}</Field>
        ) : null}
        <div>
          <p className="mb-1.5 text-sm font-semibold">Premio para quien lo consiga</p>
          <PrizePicker value={prize} onChange={setPrize} />
        </div>
        <Toggle checked={repeat} onChange={setRepeat} label="Repetir cada semana" description="Al acabar, empieza otro igual el lunes" />
        {error ? <p role="alert" className="text-sm font-semibold text-berry-deep">{error}</p> : null}
      </div>
    </Sheet>
  );
}

/** Reto de la semana visto por los adultos: el actual con el progreso de cada hijo y el de la semana que viene. */
export function ChallengeAdmin() {
  const q = useQuery({ queryKey: ['challenge'], queryFn: () => api<ChallengeData>('/challenge') });
  const [editing, setEditing] = useState<'current' | 'next' | null>(null);
  const invalidate = useInvalidateAll();
  const ask = useConfirm();
  const remove = useMutation({ mutationFn: (w: 'current' | 'next') => del(`/challenge/${w}`), onSuccess: invalidate });
  if (!q.data) return null;
  const d = q.data;
  const row = (w: 'current' | 'next') => {
    const c = w === 'current' ? d.current : d.next;
    const label = w === 'current' ? 'Esta semana' : 'La semana que viene';
    return (
      <li className="p-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm muted">{label}</p>
            <p className="font-semibold">{c ? c.title : 'Sin reto'}</p>
            {c?.prize ? <p className="text-sm text-[var(--fg-2)]">Premio: {c.prize.label.replace(/^Premio: /, '')}{c.repeat ? '. Se repite cada semana' : ''}</p> : c?.repeat ? <p className="text-sm muted">Se repite cada semana</p> : null}
          </div>
          {c ? <IconButton label={`Quitar el reto de ${label.toLowerCase()}`} onClick={async () => { if (await ask({ title: 'Quitar el reto', body: 'Se quita el reto de esta semana. Lo que ya hayan avanzado no cuenta para otro.', confirm: 'Quitar el reto', danger: true })) remove.mutate(w); }}><Trash2 size={17} /></IconButton> : null}
          <Button size="sm" variant="secondary" onClick={() => setEditing(w)}>{c ? 'Cambiar' : 'Poner reto'}</Button>
        </div>
        {w === 'current' && c ? (
          <ul className="mt-3 space-y-1 text-sm">
            {d.kids.map((k) => (
              <li key={k.id} className="flex justify-between gap-3 tabular-nums">
                <span>{k.display_name}</span>
                <span className="text-[var(--fg-2)]">{k.counts ? `${k.value} de ${k.goal} ${c.unit}` : 'No cuenta esta semana'}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </li>
    );
  };
  return (
    <>
      <ul className="card divide-y divide-[var(--line)]">
        {row('current')}
        {row('next')}
      </ul>
      {d.history.length ? (
        <p className="mt-2 text-sm muted">Últimos retos: {d.history.slice(0, 3).map((h) => `${h.title} (${h.winners?.length ? h.winners.join(' y ') : 'nadie'})`).join('; ')}</p>
      ) : null}
      {editing ? <ChallengeSheet week={editing} data={d} onClose={() => setEditing(null)} /> : null}
    </>
  );
}
