import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Camera, CalendarCheck, Check, ChevronRight, Database, Flame, Hammer, Hourglass, Lock, PartyPopper, PauseCircle, Smartphone, Star } from 'lucide-react';
import { api, del } from '../lib/api';
import { addDays, euros, fmtDate, weekdayLong } from '../lib/format';
import { useInvalidateAll, useUndoToast } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { ChallengeData, ExtraBoardItem, Goal, Instance, Progress, ScreenView, Wallet, BonusGrant } from '../lib/types';
import { ChallengeStrip } from '../components/Badges';
import { minutesLabel } from '../lib/deadline';
import { Button, Empty, Loading, SectionTitle, Sheet, useToast } from '../components/ui';
import { useScreenState, useRemainingMs, clock } from '../lib/screen-state';
import { WeekRing } from '../components/Ring';
import { GoldCoins } from '../components/Coins';
import { TaskRow } from '../components/TaskRow';
import { AutoSaveSheet, NewGoalSheet } from '../components/GoalSheets';
import { GoalBar, GoalVisual, weeksLeftText } from '../components/Goal';
import { MyCatalogProposals } from '../components/CatalogProposals';
import { useTaskSuggestions } from '../components/TaskSuggestions';
import { SwapBonusSheet } from '../components/SwapBonusSheet';
import { AnnouncementCards } from '../components/Announcements';

export default function ChildToday() {
  const { user, family } = useSession();
  const toast = useToast();
  const undoToast = useUndoToast();
  const invalidate = useInvalidateAll();
  const list = useQuery({ queryKey: ['instances', 'mine', 'today'], queryFn: () => api<{ today: string; instances: Instance[] }>('/instances') });
  const suggestions = useTaskSuggestions();
  const today = list.data?.today;
  const upcoming = useQuery({
    queryKey: ['instances', 'mine', 'upcoming', today],
    queryFn: () => api<{ instances: Instance[] }>(`/instances?from=${addDays(today!, 1)}&to=${addDays(today!, 3)}`),
    enabled: !!today,
  });
  const wallet = useQuery({ queryKey: ['wallet', user.id], queryFn: () => api<{ wallet: Wallet }>(`/wallet/${user.id}`) });
  const grants = useQuery({ queryKey: ['bonus-grants', 'mine'], queryFn: () => api<{ grants: BonusGrant[] }>('/bonus-grants') });
  const progress = useQuery({ queryKey: ['progress', user.id], queryFn: () => api<Progress>(`/progress/${user.id}`) });
  const screen = useQuery({ queryKey: ['screen', user.id], queryFn: () => api<ScreenView>(`/screen/${user.id}`) });
  const challenge = useQuery({ queryKey: ['challenge'], queryFn: () => api<ChallengeData>('/challenge') });
  const extras = useQuery({ queryKey: ['extras'], queryFn: () => api<{ board: ExtraBoardItem[] }>('/extras') });
  const screenState = useScreenState(user.id);
  // «Primero las tareas» (D77): se recuerda arriba, con enlace a Mi pantalla.
  const firstTasks = screenState.data?.blocks.find((b) => b.kind === 'tasks' && b.state === 'active');
  const running = screenState.data?.session?.status === 'running' ? screenState.data.session : null;
  const runningMs = useRemainingMs(screenState.data, running);
  const [photoFor, setPhotoFor] = useState<Instance | null>(null);
  const [changingReward, setChangingReward] = useState<BonusGrant | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const complete = useMutation({
    mutationFn: async ({ inst, photo }: { inst: Instance; photo?: File | null }) => {
      if (photo) {
        const fd = new FormData();
        fd.append('photo', photo);
        return api(`/instances/${inst.id}/complete`, { method: 'POST', form: fd });
      }
      return api(`/instances/${inst.id}/complete`, { method: 'POST', body: {} });
    },
    onSuccess: (r, { inst }) => {
      undoToast(inst.id, r.status === 'approved' ? `Hecha · ¡+${r.points} puntos!` : r.onTime === false ? `Hecha · «${inst.title}» enviada, con retraso. Falta que la validen.` : `Hecha · «${inst.title}» enviada. Falta que la validen.`);
      setPhotoFor(null);
      setFile(null);
      invalidate();
    },
    onError: (e: Error) => {
      toast(e.message, 'error');
      invalidate();
    },
  });

  if (list.isLoading) return <Loading />;
  const raw = list.data?.instances ?? [];
  // Tareas repetibles: de cada grupo se muestra la abierta o, si ya no queda, la última hecha («Hecha 2 de 3 hoy»).
  const shown = new Map<string, Instance>();
  for (const i of [...raw].sort((a, b) => a.repeat_no - b.repeat_no)) {
    const k = `${i.task_id}|${i.assignee_id}|${i.due_date}`;
    const cur = shown.get(k);
    const isOpen = i.status === 'pending' || i.status === 'rejected';
    if (!cur || isOpen || !(cur.status === 'pending' || cur.status === 'rejected')) shown.set(k, i);
  }
  const all = raw.filter((i) => shown.get(`${i.task_id}|${i.assignee_id}|${i.due_date}`) === i);
  // «Cuando haga falta» va aparte: es opcional y no cuenta en lo que te queda.
  const optional = all.filter((i) => i.recurrence === 'as_needed');
  const suggestedIds = new Set((suggestions.data?.suggestions ?? []).map((i) => i.instance_id));
  const suggested = optional.filter((i) => suggestedIds.has(i.id));
  const otherOptional = optional.filter((i) => !suggestedIds.has(i.id));
  const items = all.filter((i) => i.recurrence !== 'as_needed');
  const firsts = raw.filter((i) => i.repeat_no === 1 && i.recurrence !== 'as_needed' && i.status !== 'skipped'); // «No aplica» no cuenta // el día cuenta una vez, repita o no
  const boardCount = extras.data?.board.length ?? 0;
  const hasOptional = optional.length > 0 || boardCount > 0; // «Cuando haga falta» o trabajos extra a la vista
  const freeExtras = (extras.data?.board ?? []).filter((e) => !e.assignee_id && e.status === 'pending').length;
  const open = items.filter((i) => (i.status === 'pending' || i.status === 'rejected') && !i.check_mode && i.repeat_no === 1);
  const doneCount = firsts.filter((i) => i.status === 'approved' || i.status === 'submitted').length;
  const screenMin = wallet.data?.wallet.screen_today ?? wallet.data?.wallet.screen_minutes;
  const pendingGrants = grants.data?.grants ?? [];
  const p = progress.data;

  const onComplete = (inst: Instance) => (inst.requires_photo ? setPhotoFor(inst) : complete.mutate({ inst }));

  return (
    <div className="mx-auto max-w-2xl">
      {/* Franja de marca: el osito Junior se asoma por el borde inferior, como en el banner. */}
      <section className="relative mb-6 flex flex-col items-center gap-5 overflow-hidden rounded-[var(--radius-panel)] brand-field p-6 pb-28 text-white shadow-[0_18px_40px_-24px_rgb(28_26_71/0.9)] [--card:#2a2670] [--chip:#36318a] [--line:#4a44a3] [--fg:#fff] [--fg-3:#d3d1f2] sm:flex-row sm:items-center sm:gap-8 sm:pr-48 sm:pb-6">
        <img src="/brand/peek.png" alt="" width={230} height={113} className="pointer-events-none absolute right-2 bottom-0 w-44 [mask-image:linear-gradient(to_right,transparent,black_22%,black_85%,transparent)] sm:w-52" />
        <WeekRing points={p?.week.points ?? 0} goal={p?.week.goal ?? 0} cents={p?.week.cents ?? 0} />
        <div className="text-center sm:text-left">
          <p className="text-sm font-bold muted first-letter:uppercase">{today ? weekdayLong(today) : ''}</p>
          <h1 className="mt-1 text-3xl font-extrabold">
            {firsts.length === 0 ? (hasOptional ? 'Sin tareas fijas hoy' : 'Hoy tienes el día libre') : open.length === 0 ? 'Todo hecho por hoy' : open.length === 1 ? 'Te queda 1 tarea' : `Te quedan ${open.length} tareas`}
          </h1>
          <div className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--chip)] px-3 py-1 text-sm font-bold">
              <Flame size={16} className={p?.streak ? 'text-sun' : 'text-[var(--fg-3)]'} aria-hidden /> {p?.streak ?? 0} {p?.streak === 1 ? 'día' : 'días'} de racha
            </span>
            {screenMin != null ? (
              <Link to="/pantalla" data-minutes-target className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--chip)] px-3 py-1 text-sm font-bold">
                <Smartphone size={16} aria-hidden /> {minutesLabel(screenMin)} de pantalla hoy
              </Link>
            ) : null}
            {screen.data?.pause ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-sun px-3 py-1 text-sm font-bold text-ink">
                <PauseCircle size={16} aria-hidden /> {screen.data.pause.label}
              </span>
            ) : null}
            {screenMin != null ? (
              <Link to="/pantalla" className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-sun px-4 py-1 text-sm font-bold text-ink">
                {running && runningMs != null ? <>Pantalla en marcha · <span className="num">{clock(runningMs)}</span></> : 'Usar pantalla'}
              </Link>
            ) : null}
            {p ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--chip)] px-3 py-1 text-sm font-bold">
                Nivel {p.level.level} · {p.level.title}
              </span>
            ) : null}
          </div>
          {firsts.length === 0 && hasOptional ? (
            <p className="mt-2 text-sm muted">Mira abajo: hay {optional.length ? 'tareas «Cuando haga falta»' : 'trabajos extra'} por si quieres ayudar.</p>
          ) : null}
          {p && p.period.maxPoints > 0 ? (
            <p className="mt-3 text-sm muted">
              Si lo haces todo, est{family.settlement_period === 'week' ? 'a semana' : 'e mes'} puedes ganar <strong className="num text-[var(--fg)]">{euros(p.period.maxCents)}</strong>. Llevas {euros(p.period.earnedCents)}.
            </p>
          ) : null}
        </div>
      </section>
      <AnnouncementCards />
      {firstTasks && firstTasks.missing ? (
        <Link to="/pantalla" className="card mb-6 flex min-h-11 items-center gap-2.5 border-berry/40 p-3.5 font-bold text-berry-deep dark:text-[#ff9dbf]">
          <Lock size={18} className="shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">Primero las tareas: te faltan {firstTasks.missing}</span>
          <ChevronRight size={18} className="shrink-0" aria-hidden />
        </Link>
      ) : null}
      {challenge.data?.current ? <ChallengeStrip data={challenge.data} userId={user.id} /> : null}

      <MiMesada points={wallet.data ? Math.max(wallet.data.wallet.points_available, wallet.data.wallet.points_total ?? 0) : undefined} cents={wallet.data ? wallet.data.wallet.cents_pending + wallet.data.wallet.points_value_cents : undefined} />

      <SavingsGoalCard />

      {firsts.length === 0 && hasOptional ? null : <section id="para-hoy" className="mb-8 scroll-mt-20">
        <SectionTitle>Para hoy {firsts.length ? <span className="num ml-1 text-base muted">{doneCount}/{firsts.length}</span> : null}</SectionTitle>
        {items.length ? (
          <ul className="space-y-2.5">
            {items.map((i) => (
              <TaskRow key={i.id} inst={i} canComplete onComplete={onComplete} busy={complete.isPending} celebrate={family.celebrations_enabled && !i.requires_approval} />
            ))}
          </ul>
        ) : (
          <div className="card"><Empty mascot icon={<PartyPopper />} title="Nada por aquí">Disfruta del día.</Empty></div>
        )}
      </section>}

      <MyCatalogProposals kind="task" />

      {suggested.length ? (
        <section className="mb-8" aria-label="Sugerencias para hoy">
          <SectionTitle>Sugerencias para hoy</SectionTitle>
          <ul className="space-y-2.5">
            {suggested.map((i) => <TaskRow key={i.id} inst={i} canComplete onComplete={onComplete} busy={complete.isPending} celebrate={family.celebrations_enabled && !i.requires_approval} />)}
          </ul>
        </section>
      ) : null}

      {otherOptional.length ? (
        <section className="mb-8">
          <SectionTitle>Cuando haga falta</SectionTitle>
          <ul className="space-y-2.5">
            {otherOptional.map((i) => (
              <TaskRow key={i.id} inst={i} canComplete onComplete={onComplete} busy={complete.isPending} celebrate={family.celebrations_enabled && !i.requires_approval} />
            ))}
          </ul>
        </section>
      ) : null}

      {extras.data?.board.length ? (
        <section className="mb-8">
          <Link to="/extras" className="card flex min-h-14 items-center gap-3 p-3.5 font-bold">
            <Hammer size={22} className="text-tangerine" aria-hidden />
            <span className="flex-1">Trabajos extra{freeExtras ? ` · ${freeExtras} libre${freeExtras === 1 ? '' : 's'}` : ''}</span>
            <ChevronRight size={20} className="muted" aria-hidden />
          </Link>
        </section>
      ) : null}

      {pendingGrants.length ? (
        <section className="mb-8">
          <SectionTitle>Premios por llegar</SectionTitle>
          <ul className="space-y-2">
            {pendingGrants.map((g) => (
              <li key={g.id} className="card flex flex-wrap items-center gap-3 p-3.5">
                <Hourglass size={18} className="shrink-0 text-sun-ink" aria-hidden />
                <span className="min-w-0 flex-[1_1_12rem]"><span className="block font-bold">{g.label}</span><span className="block text-sm muted">Por «{g.task_title}». Un adulto te lo dará.</span></span>
                {g.can_swap ? <Button size="sm" variant="secondary" onClick={() => setChangingReward(g)}>Cambiar premio</Button> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {changingReward ? <SwapBonusSheet grant={changingReward} onClose={() => setChangingReward(null)} /> : null}

      {upcoming.data?.instances.length ? (
        <section>
          <SectionTitle>Próximos días</SectionTitle>
          <ul className="space-y-2">
            {upcoming.data.instances.map((i) => (
              <li key={i.id} className="flex items-center gap-3 rounded-2xl px-2 py-1.5">
                <span aria-hidden className="text-xl">{i.icon}</span>
                <span className="flex-1 font-bold">{i.title}</span>
                <span className="text-sm muted">{fmtDate(i.due_date, { weekday: 'short', day: 'numeric' })}</span>
                <span className="num text-sm font-bold text-tangerine">+{i.points}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Sheet
        open={!!photoFor}
        onClose={() => { setPhotoFor(null); setFile(null); }}
        title="Añade una foto"
        footer={<Button className="w-full" disabled={!file} loading={complete.isPending} onClick={() => photoFor && complete.mutate({ inst: photoFor, photo: file })}>Enviar</Button>}
      >
        <p className="mb-4 muted">«{photoFor?.title}» necesita una foto. Solo la verán los adultos de tu familia.</p>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="Foto" />
        {preview ? (
          <img src={preview} alt="Vista previa" className="mb-3 max-h-72 w-full rounded-2xl object-cover" />
        ) : null}
        <Button variant="secondary" className="w-full" onClick={() => fileRef.current?.click()}><Camera size={18} /> {file ? 'Hacer otra' : 'Hacer foto'}</Button>
      </Sheet>
      {firsts.length > 0 && open.length === 0 ? <p className="mt-6 flex items-center justify-center gap-2 text-sm muted"><CalendarCheck size={16} aria-hidden /> Mañana más.</p> : null}
    </div>
  );
}

/**
 * «¿Para qué ahorras?» (I19): la meta de ahorro con presencia propia en Hoy, bajo «Mi mesada».
 * Sin meta, invita a crear una; con meta, enseña foto o emoji, la barra y «Te faltan X semanas» (solo si hay datos de lo que gana).
 */
function SavingsGoalCard() {
  const { user } = useSession();
  const toast = useToast();
  const invalidate = useInvalidateAll();
  const goalsQ = useQuery({ queryKey: ['goals', user.id], queryFn: () => api<{ goals: Goal[] }>(`/goals/${user.id}`) });
  const [creating, setCreating] = useState(false);
  const [auto, setAuto] = useState<Goal | null>(null);
  const dismiss = useMutation({ mutationFn: (id: string) => del(`/goals/${id}`), onSuccess: invalidate, onError: (e: Error) => toast(e.message, 'error') });
  if (!goalsQ.data) return null;
  const goals = goalsQ.data.goals;
  const active = goals.filter((g) => g.status === 'active');
  const proposed = goals.filter((g) => g.status === 'proposed');
  const rejected = goals.filter((g) => g.status === 'rejected');
  const main = active[0];
  const weeks = main ? weeksLeftText(main, true) : null;
  return (
    <section aria-label="¿Para qué ahorras?" className="mb-8 rounded-[var(--radius-panel)] border border-[var(--line)] bg-[var(--card)] p-4 shadow-[var(--shadow-lift)]">
      <h2 className="mb-3 text-xl font-extrabold">¿Para qué ahorras?</h2>
      {main ? (
        <div>
          <div className="flex items-center gap-3">
            <GoalVisual goal={main} size={64} />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-lg font-bold [overflow-wrap:anywhere]">{main.title}</p>
              {weeks ? <p className="font-bold text-leaf-text dark:text-[#7fe0b2]">{weeks}</p> : null}
            </div>
          </div>
          <div className="mt-3"><GoalBar goal={main} label={`Meta ${main.title}`} /></div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/mesada" className="inline-flex h-11 items-center gap-1.5 rounded-full bg-[var(--chip)] px-4 text-sm font-bold">Ir a mi banco <ChevronRight size={16} aria-hidden /></Link>
            <button type="button" onClick={() => setAuto(main)} className="inline-flex h-11 items-center gap-1.5 rounded-full bg-[var(--chip)] px-4 text-sm font-bold">
              {main.auto_pending_percent ? `Ahorro automático: esperando el ${main.auto_pending_percent} %` : main.auto_percent ? `Ahorro automático ${main.auto_percent} %` : 'Ahorro automático'}
            </button>
          </div>
          {active.length > 1 ? <p className="mt-2 text-sm muted">y {active.length - 1} meta{active.length > 2 ? 's' : ''} más en Mi banco</p> : null}
        </div>
      ) : proposed.length ? null : (
        <div>
          <p className="mb-3 muted">Elige algo que quieras y ve guardando para conseguirlo. Tus padres te ayudan a aprobarlo.</p>
          <Button size="lg" className="w-full" onClick={() => setCreating(true)}>Crear meta de ahorro</Button>
        </div>
      )}
      {proposed.map((g) => (
        <p key={g.id} role="status" className="mt-3 flex items-center gap-3 rounded-2xl bg-sun-soft p-3 font-bold text-[#7a5600] dark:bg-sun/15 dark:text-[#ffd979]">
          <Hourglass size={18} className="shrink-0" aria-hidden /> <span className="min-w-0 flex-1">«{g.title}»: tus padres tienen que aprobarla.</span>
        </p>
      ))}
      {rejected.map((g) => (
        <div key={g.id} role="status" className="mt-3 rounded-2xl bg-berry-soft p-3 text-berry-deep dark:bg-berry/15 dark:text-[#ff9dbf]">
          <p className="font-bold">«{g.title}» no se ha aprobado.</p>
          {g.decision_note ? <p className="text-sm">Motivo: {g.decision_note}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>Proponer otra</Button>
            <Button size="sm" variant="ghost" onClick={() => dismiss.mutate(g.id)}>Quitar aviso</Button>
          </div>
        </div>
      ))}
      {main && active.length < 3 ? <Button size="sm" variant="ghost" className="mt-2" onClick={() => setCreating(true)}>Crear otra meta de ahorro</Button> : null}
      {creating ? <NewGoalSheet userId={user.id} onClose={() => setCreating(false)} /> : null}
      {auto ? <AutoSaveSheet goal={auto} onClose={() => setAuto(null)} /> : null}
    </section>
  );
}

/** Tarjeta «Mi mesada» (como en la imagen de marca): puntos → euros y tres accesos grandes con ✓ verde. */
function MiMesada({ points, cents }: { points?: number; cents?: number }) {
  const links = [
    { href: '#para-hoy', label: 'Mis tareas', anchor: true },
    { to: '/progreso', label: 'Mis puntos' },
    { to: '/premios', label: 'Mis recompensas' },
  ] as const;
  return (
    <section aria-label="Mi mesada" className="mb-8 overflow-hidden rounded-[var(--radius-panel)] border border-[var(--line)] bg-[var(--card)] shadow-[var(--shadow-lift)]">
      <div className="flex items-center gap-2.5 bg-[#17356b] px-4 py-2.5 text-white">
        <Database size={22} aria-hidden />
        <h2 className="text-xl font-extrabold">Mi mesada</h2>
      </div>
      <div className="relative p-3.5">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-[var(--chip)] px-3.5 py-3" aria-label={`${points ?? 0} puntos equivalen a ${euros(cents ?? 0)}`}>
          <span className="num inline-flex items-center gap-1.5 text-2xl font-extrabold"><Star size={24} className="fill-sun text-sun" aria-hidden />{points ?? 0}</span>
          <span aria-hidden className="text-xl muted">→</span>
          <span className="num rounded-xl bg-sun-soft px-3 py-0.5 text-2xl font-extrabold text-ink dark:bg-sun/20 dark:text-[#ffd979]">{euros(cents ?? 0)}</span>
        </p>
        <GoldCoins size={52} className="pointer-events-none absolute -top-5 right-2 hidden min-[400px]:block" />
        <ul className="mt-3 grid gap-2">
          {links.map((l) => {
            const inner = (
              <>
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg border-2 border-leaf text-leaf"><Check size={22} strokeWidth={3.5} /></span>
                <span className="flex-1 text-lg font-bold">{l.label}</span>
                <ChevronRight size={20} className="muted" aria-hidden />
              </>
            );
            const cls = 'flex min-h-14 items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] px-3 transition active:scale-[0.98] hover:bg-[var(--chip)]';
            return (
              <li key={l.label}>
                {'anchor' in l ? <a href={l.href} className={cls}>{inner}</a> : <Link to={l.to} className={cls}>{inner}</Link>}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
