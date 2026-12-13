import { useQuery } from '@tanstack/react-query';
import { CalendarClock, PauseCircle, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { minutesHM } from '../lib/deadline';
import type { ScreenView } from '../lib/types';

/** Saldo de pantalla del hijo con su desglose (D98): minutos de hoy y extra de hoy, y la pausa si la hay. */
export function ScreenBalance({ userId, view }: { userId: string; view?: ScreenView }) {
  const q = useQuery({ queryKey: ['screen', userId], queryFn: () => api<ScreenView>(`/screen/${userId}`), enabled: !view });
  const v = view ?? q.data;
  if (!v) return null;
  const { plan, earned } = v.buckets;
  return (
    <div>
      <p className="mb-1 text-sm font-bold muted">Te quedan</p>
      <p className="num text-3xl font-extrabold" data-testid="screen-total">{minutesHM(v.balance)}</p>
      <ul className="mt-3 space-y-2" aria-label="Desglose del saldo de pantalla">
        {plan.minutes > 0 || v.plan.enabled ? (
          <li className="flex items-start gap-2.5 rounded-2xl bg-[var(--chip)] px-3 py-2.5 text-sm">
            <CalendarClock size={18} className="mt-0.5 shrink-0 text-tangerine" aria-hidden />
            <span>
              <b>Minutos de hoy: <span className="num">{minutesHM(plan.minutes)}</span></b>
              <span className="muted"> · {plan.minutes > 0 ? 'se pierden a medianoche' : 'mañana se recargan'}</span>
            </span>
          </li>
        ) : null}
        {earned.minutes > 0 ? (
          <li className="flex items-start gap-2.5 rounded-2xl bg-[var(--chip)] px-3 py-2.5 text-sm">
            <Sparkles size={18} className="mt-0.5 shrink-0 text-sun-ink dark:text-sun" aria-hidden />
            <span>
              <b>Extra de hoy: <span className="num">{minutesHM(earned.minutes)}</span></b>
              <span className="muted"> · se pierden a medianoche</span>
            </span>
          </li>
        ) : null}
        {v.pause ? (
          <li className="flex items-start gap-2.5 rounded-2xl bg-sun-soft px-3 py-2.5 text-sm text-sun-ink dark:bg-sun/15 dark:text-[#ffd979]">
            <PauseCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
            <span><b>{v.pause.label}</b> · {v.pause.reason}. Mientras dure no se cargan los minutos del día.</span>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
