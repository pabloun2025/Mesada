import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banknote, CircleCheck, CircleCheckBig, MessageCircle, Flame, Gift, Hourglass, Lock, PartyPopper, TriangleAlert } from 'lucide-react';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import { euros, relative, weekdayLong } from '../lib/format';
import { minutesLabel } from '../lib/deadline';
import { describeEntry } from '../lib/activity';
import type { Instance, User, Wallet } from '../lib/types';
import { Avatar, Button, buttonClass, Empty, Loading, PageHeader, SectionTitle, color } from '../components/ui';
import { BadgePin } from '../components/Badges';
import { Bar, WeekRing } from '../components/Ring';
import { ApprovalCard } from '../components/ApprovalCard';
import { TaskRow } from '../components/TaskRow';
import { CorrectionSheet, MoneyActionSheet, PaySheet } from '../components/MoneySheets';
import { DeductMinutesSheet } from '../components/ScreenSheets';
import { TaskRegistrationSheet } from '../components/TaskRegistrationSheet';
import { ExpenseSheet } from '../components/ExpenseSheet';
import { ParentTaskSuggestions } from '../components/TaskSuggestions';

export default function ParentDashboard() {
  const { user } = useSession();
  const [sheet, setSheet] = useState<{ kind: 'money' | 'pay' | 'correct' | 'screen' | 'expense'; child: User; wallet: Wallet } | { kind: 'task'; child?: User } | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api('/dashboard') });
  const today = useQuery({
    queryKey: ['instances', 'today-all'],
    queryFn: () => api<{ instances: Instance[] }>('/instances'),
  });
  if (isLoading || !data) return <Loading />;

  const pending = data.pendingApprovals.length;
  const toDo = pending + data.pendingChecks + data.pendingGrants + data.pendingRequests + data.pendingUsage + data.pendingProposals;
  return (
    <div>
      <PageHeader title="Panel familiar" subtitle={<span className="inline-block first-letter:uppercase">{weekdayLong(data.today)}</span>} />

      {!user.phone || !user.whatsapp_consent_at ? (
        <Link to="/perfil" className="card mb-5 flex items-center gap-3 border-sun/60 bg-sun-soft/70 p-3.5 dark:bg-sun/10">
          <MessageCircle size={22} className="shrink-0 text-sun-ink dark:text-sun" aria-hidden />
          <span className="text-sm"><strong>Recibe por WhatsApp lo que hay que validar.</strong> Añade tu número en Mi perfil.</span>
        </Link>
      ) : null}

      {/* Resumen: tres cifras que importan */}
      <section className="mb-6 grid grid-cols-3 gap-2.5 sm:gap-4">
        <Link to="/validar" className={`card flex flex-col p-3.5 sm:p-5 ${toDo ? 'border-tangerine/50 bg-tangerine-soft/60 dark:bg-tangerine/10' : ''}`}>
          <span className="text-sm font-bold text-[var(--fg-2)]">Por validar</span>
          <span className="num mt-auto pt-2 text-3xl font-extrabold sm:text-4xl">{toDo + data.pendingRedemptions}</span>
        </Link>
        <div className="card flex flex-col p-3.5 sm:p-5">
          <span className="text-sm font-bold text-[var(--fg-2)]">Esta semana</span>
          <span className="num mt-auto pt-2 text-2xl font-extrabold text-leaf-text sm:text-4xl">{euros(data.totals.weekCents)}</span>
        </div>
        <Link to="/mesada" className="card flex flex-col p-3.5 sm:p-5">
          <span className="text-sm font-bold text-[var(--fg-2)]">Pendiente de dar</span>
          <span className="num mt-auto pt-2 text-2xl font-extrabold sm:text-4xl">{euros(data.totals.pendingCents)}</span>
        </Link>
      </section>

      {/* Hijos */}
      <section className="mb-8">
        <SectionTitle>Cómo va cada uno</SectionTitle>
        {data.kids.length ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {data.kids.map((k: any) => {
              const c = color(k.color);
              const doneToday = k.today.approved + k.today.submitted;
              return (
                <article key={k.id} className="panel overflow-hidden">
                  <div className="flex items-center gap-4 p-5" style={{ background: `linear-gradient(135deg, ${c.soft}66, transparent 70%)` }}>
                    <WeekRing points={k.weekPoints} goal={k.weekly_goal_points} cents={k.weekCents} size={112} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <Avatar name={k.display_name} avatar={k.avatar} colorKey={k.color} size={30} />
                        <h3 className="truncate text-xl font-extrabold">{k.display_name}</h3>
                      </div>
                      <p className="mt-2 flex items-center gap-1.5 text-sm font-bold">
                        <Flame size={16} className={k.streak ? 'text-tangerine' : 'text-[var(--fg-3)]'} aria-hidden />
                        {k.streak ? `${k.streak} ${k.streak === 1 ? 'día' : 'días'} de racha` : 'Sin racha todavía'}
                      </p>
                      {k.badges ? (
                        <p className="mt-1 flex items-center gap-1.5 text-sm text-[var(--fg-2)]">
                          <BadgePin icon="Award" tier="oro" earned={k.badges.total > 0} size={16} />
                          {k.badges.total ? `${k.badges.total} ${k.badges.total === 1 ? 'chapa' : 'chapas'}${k.badges.oro ? `, ${k.badges.oro} de oro` : ''}` : 'Sin chapas todavía'}
                        </p>
                      ) : null}
                      {k.taskBlock ? (
                        <Link to={`/pantalla?hijo=${k.id}`} className="mt-1 flex min-h-11 items-center gap-1.5 text-sm font-bold text-berry-deep dark:text-[#ff9dbf]">
                          <Lock size={16} aria-hidden /> {k.display_name}: primero las tareas ({k.taskBlock.done} de {k.taskBlock.total})
                        </Link>
                      ) : null}
                      <div className="mt-3">
                        <div className="mb-1 flex justify-between text-sm">
                          <span className="muted">Hoy</span>
                          <span className="num font-bold">{doneToday}/{k.today.total}</span>
                        </div>
                        <Bar value={doneToday} max={k.today.total} tone="leaf" label={`Tareas de hoy de ${k.display_name}`} />
                      </div>
                    </div>
                  </div>
                  <dl className="grid grid-cols-3 divide-x divide-[var(--line)] border-t border-[var(--line)] text-center">
                    <div className="p-3">
                      <dt className="text-xs muted">{k.wallet.cents_pending < 0 ? 'Debe' : 'Saldo'}</dt>
                      <dd className={`num text-lg font-extrabold ${k.wallet.cents_pending < 0 ? 'text-berry-deep' : ''}`}>{euros(k.wallet.cents_pending)}</dd>
                      {k.wallet.points_total != null ? <dd className="num text-xs muted">{k.wallet.points_total} pts</dd> : null}
                    </div>
                    <div className="p-3">
                      <dt className="text-xs muted">Ahorros</dt>
                      <dd className="num text-lg font-extrabold">{euros(k.wallet.cents_savings)}</dd>
                    </div>
                    <div className="p-3">
                      <dt className="text-xs muted">Pantalla hoy</dt>
                      <dd className="num text-lg font-extrabold">{minutesLabel(k.wallet.screen_today ?? k.wallet.screen_minutes)}</dd>
                      {k.wallet.screen_today != null && k.wallet.screen_today !== k.wallet.screen_minutes ? <dd className="num text-xs muted">{minutesLabel(k.wallet.screen_minutes)} en total</dd> : null}
                    </div>
                  </dl>
                  <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] p-3">
                    <Button size="sm" className="col-span-2" onClick={() => setSheet({ kind: 'task', child: k })}><CircleCheck size={16} aria-hidden /> Marcar tarea hecha</Button>
                    <Button variant="success" size="sm" className="col-span-2 min-w-0 !px-2 leading-tight !whitespace-normal" onClick={() => setSheet({ kind: 'money', child: k, wallet: k.wallet })}><Banknote size={16} className="shrink-0" aria-hidden /> Dar o descontar dinero</Button>
                    <Button variant="secondary" size="sm" className="min-w-0 !px-2 text-center leading-tight !whitespace-normal" onClick={() => setSheet({ kind: 'screen', child: k, wallet: k.wallet })}>Descontar minutos</Button>
                    <Link to={`/pantalla?hijo=${k.id}`} className={`${buttonClass('secondary', 'sm')} !px-2`} aria-label={`Pantalla de ${k.display_name}`}>Pantalla</Link>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="card"><Empty mascot icon={<PartyPopper />} title="Añade a tus hijos">Ve a <Link to="/familia" className="inline-flex min-h-11 items-center font-bold text-tangerine-deep underline underline-offset-2">Familia</Link> para crear sus perfiles.</Empty></div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1.2fr_1fr]">
        <section>
          <SectionTitle action={pending > 3 ? <Link to="/validar" className="inline-flex min-h-11 items-center text-sm font-bold text-tangerine-deep underline underline-offset-2">Ver las {pending}</Link> : undefined}>Para validar</SectionTitle>
          {pending ? (
            <ul className="space-y-2.5">
              {data.pendingApprovals.slice(0, 3).map((p: any) => <ApprovalCard key={p.id} p={p} compact />)}
            </ul>
          ) : (
            <div className="card"><Empty mascot icon={<CircleCheckBig />} title="Todo validado">Cuando terminen una tarea, aparecerá aquí.</Empty></div>
          )}
          {data.pendingChecks || data.pendingGrants || data.pendingRequests || data.pendingUsage || data.pendingProposals ? (
            <Link to="/validar" className="card mt-3 flex items-center gap-3 p-4 font-bold">
              <CircleCheckBig className="text-leaf" size={22} aria-hidden />
              {[
                data.pendingChecks ? `${data.pendingChecks} por comprobar` : '',
                data.pendingGrants ? `${data.pendingGrants} ${data.pendingGrants === 1 ? 'premio' : 'premios'} por cumplir` : '',
                data.pendingRequests ? `${data.pendingRequests} ${data.pendingRequests === 1 ? 'petición' : 'peticiones'}` : '',
                data.pendingUsage ? `${data.pendingUsage} de pantalla por confirmar` : '',
                data.pendingProposals ? `${data.pendingProposals} ${data.pendingProposals === 1 ? 'propuesta' : 'propuestas'}` : '',
              ].filter(Boolean).join(' · ')}
            </Link>
          ) : null}
          {data.pendingRedemptions ? (
            <Link to="/premios" className="card mt-3 flex items-center gap-3 p-4 font-bold">
              <Gift className="text-tangerine" size={22} aria-hidden />
              {data.pendingRedemptions === 1 ? '1 recompensa pedida' : `${data.pendingRedemptions} recompensas pedidas`}
            </Link>
          ) : null}
          {data.overdueLastWeek ? (
            <p className="mt-3 flex items-center gap-2 text-sm muted"><TriangleAlert size={16} className="text-sun" aria-hidden /> {data.overdueLastWeek} tareas vencidas en los últimos 7 días</p>
          ) : null}

          <div className="mt-8">
            <SectionTitle action={data.kids.length ? <Button size="sm" variant="secondary" onClick={() => setSheet({ kind: 'task' })}>Registrar tarea hecha</Button> : undefined}>Tareas de hoy</SectionTitle>
            {today.data?.instances.length ? (
              <ul className="space-y-2">
                {today.data.instances.map((i) => <TaskRow key={i.id} inst={i} showAssignee />)}
              </ul>
            ) : (
              <div className="card"><Empty icon={<Hourglass />} title="Hoy no hay tareas">Crea tareas en la sección Tareas.</Empty></div>
            )}
          </div>
          <ParentTaskSuggestions />
        </section>

        <section>
          <SectionTitle action={<Link to="/actividad" className="inline-flex min-h-11 items-center text-sm font-bold text-tangerine-deep underline underline-offset-2">Historial</Link>}>Actividad reciente</SectionTitle>
          <ol className="card divide-y divide-[var(--line)]">
            {data.activity.slice(0, 8).map((a: any) => (
              <li key={a.id} className="flex items-start gap-3 p-3.5">
                <Avatar name={a.actor_name ?? '·'} avatar={a.actor_avatar} colorKey={a.actor_color} size={30} />
                <p className="min-w-0 flex-1 text-sm"><span className="font-bold">{a.actor_name ?? 'Sistema'}</span> {describeEntry(a)}</p>
                <span className="shrink-0 text-xs muted">{relative(a.created_at)}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
      {sheet?.kind === 'money' ? <MoneyActionSheet child={sheet.child} wallet={sheet.wallet} onClose={() => setSheet(null)} onPick={(m) => setSheet({ ...sheet, kind: m })} /> : null}
      {sheet?.kind === 'correct' ? <CorrectionSheet child={sheet.child} wallet={sheet.wallet} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'pay' ? <PaySheet child={sheet.child} wallet={sheet.wallet} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'screen' ? <DeductMinutesSheet child={sheet.child} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'expense' ? <ExpenseSheet child={sheet.child} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'task' ? <TaskRegistrationSheet today={data.today} children={data.kids} forChild={sheet.child} onClose={() => setSheet(null)} /> : null}
    </div>
  );
}
