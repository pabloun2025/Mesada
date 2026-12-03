import { useId, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ApiError, api, post } from '../lib/api';
import { useInvalidateAll } from '../lib/hooks';
import type { Instance, User } from '../lib/types';
import { addDays, fmtDate } from '../lib/format';
import { Button, Field, PointsPill, Segmented, Sheet, useToast } from './ui';

type When = 'today' | 'yesterday' | 'other';
/** A partir de cuántas tareas sale el buscador. */
const SEARCH_FROM = 7;

function TaskOption({ task, meta, checked, onSelect }: { task: Instance; meta: string; checked: boolean; onSelect: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={checked} onClick={onSelect}
      className={`flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 p-3 text-left transition ${checked ? 'border-tangerine bg-tangerine-soft dark:bg-tangerine/15' : 'border-[var(--line)] bg-[var(--card)] active:bg-[var(--chip)]'}`}>
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--chip)] text-xl">{task.icon || '✅'}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold leading-snug [overflow-wrap:anywhere]">{task.title}</span>
        {meta ? <span className="block text-sm muted">{meta}</span> : null}
      </span>
      {checked ? <Check size={20} className="shrink-0 text-tangerine-deep dark:text-tangerine" aria-hidden /> : <PointsPill points={task.points} />}
    </button>
  );
}

/**
 * Un adulto registra como hecha una tarea de un hijo.
 * Con `forChild` (desde la ficha del hijo) solo salen sus tareas y ya va elegido.
 */
export function TaskRegistrationSheet({ today, children, forChild, onClose }: { today: string; children: User[]; forChild?: User; onClose: () => void }) {
  const formId = useId();
  const [day, setDay] = useState(today);
  const [when, setWhen] = useState<When>('today');
  const [search, setSearch] = useState('');
  const [instanceId, setInstanceId] = useState('');
  const [selectedChild, setSelectedChild] = useState(forChild?.id ?? '');
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const toast = useToast();
  const invalidate = useInvalidateAll();
  const query = useQuery({
    queryKey: ['instances', 'register', day, forChild?.id ?? null],
    queryFn: () => api<{ instances: Instance[] }>(`/instances?from=${day}&registration=1${forChild ? `&userId=${forChild.id}` : ''}`),
    enabled: !!day && day <= today,
  });
  const tasks = (query.data?.instances ?? []).filter((i) => (forChild ? i.registration_children?.includes(forChild.id) : i.registration_children?.length) && (i.max_per_day == null || i.done_count < i.max_per_day));
  const submitted = (query.data?.instances ?? []).filter((i) => i.status === 'submitted');
  const task = tasks.find((i) => i.id === instanceId);
  const eligible = children.filter((child) => task?.registration_children?.includes(child.id));
  const childId = task?.assignee_id ?? selectedChild;
  const child = eligible.find((value) => value.id === childId);
  const meta = (i: Instance) => [
    forChild ? (i.assignee_id ? '' : 'Compartida') : i.assignee_name ?? 'Compartida',
    i.repeat_no > 1 ? `${i.repeat_no}.ª vez` : '',
    i.deadline_time ? `antes de las ${i.deadline_time}` : '',
  ].filter(Boolean).join(' · ');
  const needle = search.trim().toLocaleLowerCase('es');
  const shown = needle ? tasks.filter((i) => i.title.toLocaleLowerCase('es').includes(needle)) : tasks;
  const pickWhen = (w: When) => {
    setWhen(w);
    if (w !== 'other') setDay(w === 'today' ? today : addDays(today, -1));
    chooseTask('');
  };
  const save = useMutation({
    mutationFn: (value: { instanceId: string; childId: string }) => post(`/instances/${value.instanceId}/register`, {
      childId: value.childId, completedTime: time || undefined, note: note.trim() || undefined,
    }),
    onSuccess: () => {
      toast(`Tarea registrada para ${child?.display_name ?? 'el hijo'}`);
      invalidate();
      onClose();
    },
    onError: () => invalidate(),
  });

  function chooseTask(id: string) {
    setInstanceId(id);
    setSearch('');
    setSelectedChild(forChild?.id ?? '');
    setTime('');
    setNote('');
    save.reset();
  }

  return (
    <Sheet open onClose={onClose} title={forChild ? `Marcar tarea hecha · ${forChild.display_name}` : 'Registrar tarea hecha'} footer={
      <Button type="submit" form={formId} className="w-full" loading={save.isPending} disabled={!task || !child || (!!(task.deadline_time || task.promotion) && !time) || (task.requires_photo && !note.trim())}>Registrar tarea</Button>
    }>
      <form id={formId} className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (task && child) save.mutate({ instanceId: task.id, childId: child.id });
      }}>
        <fieldset className="space-y-4" disabled={save.isPending}>
          <div>
            <p className="mb-1.5 text-sm font-bold">¿Cuándo la hizo?</p>
            <Segmented label="Cuándo la hizo" value={when} onChange={pickWhen} options={[{ value: 'today', label: 'Hoy' }, { value: 'yesterday', label: 'Ayer' }, { value: 'other', label: 'Otro día' }]} />
          </div>
          {when === 'other' ? <Field label="Día de la tarea">{(id) => <input id={id} type="date" className="field" required max={today} value={day} onChange={(event) => { setDay(event.target.value); chooseTask(''); }} />}</Field> : null}
          {query.isFetching && !query.data ? <p role="status" className="text-sm muted">Buscando tareas…</p> : query.error ? <p role="alert" className="text-sm text-berry-deep">{query.error.message}</p> : query.data && !tasks.length ? <p className="text-sm muted">No hay tareas pendientes que se puedan registrar en este día.</p> : null}
          {tasks.length ? (
            <div>
              <p id={`${formId}-tasks`} className="mb-1.5 text-sm font-bold">{task ? 'Tarea' : `¿Qué tarea? (${tasks.length})`}</p>
              {task ? (
                <div className="space-y-1.5">
                  <div role="radiogroup" aria-labelledby={`${formId}-tasks`}><TaskOption task={task} meta={meta(task)} checked onSelect={() => chooseTask('')} /></div>
                  <button type="button" className="min-h-11 text-sm font-bold text-tangerine-deep underline underline-offset-4 dark:text-tangerine" onClick={() => chooseTask('')}>Cambiar de tarea</button>
                </div>
              ) : (
                <>
                  {tasks.length >= SEARCH_FROM ? (
                    <label className="relative mb-2 block">
                      <span className="sr-only">Buscar tarea</span>
                      <Search size={18} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--fg-3)]" />
                      <input type="search" className="field pl-10" placeholder="Buscar tarea" value={search} onChange={(e) => setSearch(e.target.value)} />
                    </label>
                  ) : null}
                  <div role="radiogroup" aria-labelledby={`${formId}-tasks`} className="space-y-2">
                    {shown.map((i) => <TaskOption key={i.id} task={i} meta={meta(i)} checked={false} onSelect={() => chooseTask(i.id)} />)}
                    {!shown.length ? <p className="text-sm muted">Ninguna tarea se llama así.</p> : null}
                  </div>
                </>
              )}
            </div>
          ) : null}
          {task && task.assignee_id === null && !forChild ? (
            <div>
              <p className="mb-1.5 text-sm font-bold">¿Quién la hizo?</p>
              <div role="radiogroup" aria-label="Quién la hizo" className="flex flex-wrap gap-2">
                {eligible.map((value) => (
                  <button key={value.id} type="button" role="radio" aria-checked={selectedChild === value.id} onClick={() => setSelectedChild(value.id)}
                    className={`min-h-11 rounded-full px-4 text-sm font-bold ${selectedChild === value.id ? 'bg-tangerine text-white dark:text-ink' : 'bg-[var(--chip)] text-[var(--fg-2)]'}`}>{value.display_name}</button>
                ))}
              </div>
            </div>
          ) : task && child ? <p className="text-sm">La hizo <strong>{child.display_name}</strong>{day !== today ? ` el ${fmtDate(day, { weekday: 'long', day: 'numeric', month: 'short' }).replace(',', '')}` : ''}</p> : null}
          {task?.deadline_time ? <Field label="Hora a la que se hizo" hint={`Hora límite de la tarea: ${task.deadline_time}.`}>{(id) => <input id={id} type="time" className="field" required value={time} onChange={(event) => setTime(event.target.value)} />}</Field> : null}
          {task?.promotion && !task.deadline_time ? <Field label="Hora a la que se hizo" hint="La promoción solo se acredita si se hizo después de activarla.">{(id) => <input id={id} type="time" step={1} className="field" required value={time} onChange={(event) => setTime(event.target.value)} />}</Field> : null}
          {task ? <Field label={task.requires_photo ? 'Cómo has comprobado la tarea' : 'Nota (opcional)'}>{(id) => (
            <textarea id={id} className="field" rows={2} maxLength={500} required={task.requires_photo} value={note} onChange={(event) => setNote(event.target.value)} />
          )}</Field> : null}
        </fieldset>
        {save.error ? <p role="alert" className="text-sm font-bold text-berry-deep">{save.error.message}</p> : null}
        {submitted.length || (save.error instanceof ApiError && save.error.code === 'review_required') ? (
          <div className="rounded-2xl bg-[var(--chip)] px-3 py-2 text-sm">
            {submitted.length ? <ul className="space-y-1">{submitted.map((i) => <li key={i.id}>{i.completed_by_name ?? i.assignee_name} envió «{i.title}».</li>)}</ul> : null}
            <Link to="/validar" onClick={onClose} className="inline-flex min-h-11 items-center font-bold text-tangerine-deep underline underline-offset-4">Ir a Validar</Link>
          </div>
        ) : null}
      </form>
    </Sheet>
  );
}
