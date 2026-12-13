import { useEffect, useId, useMemo, useState, type ComponentType } from 'react';
import { Link } from 'react-router-dom';
import { AlarmClock, Award, CalendarCheck, Flag, Flame, Footprints, Gift, ListChecks, PiggyBank, Target, type LucideProps } from 'lucide-react';
import { euros, fmtDate } from '../lib/format';
import type { Badge, BadgeTier, Challenge, ChallengeData, Showcase as ShowcaseData } from '../lib/types';
import { Avatar } from './ui';
import { Bar } from './Ring';

/** Chapas (D76): lo único con color rico de la pantalla. Metal según el grado y esmalte de la familia, dibujados en SVG. */
const ICONS: Record<string, ComponentType<LucideProps>> = { ListChecks, Flame, AlarmClock, CalendarCheck, Target, Flag, PiggyBank, Footprints, Gift, Award };
export const TIER_LABEL: Record<BadgeTier, string> = { bronce: 'Bronce', plata: 'Plata', oro: 'Oro' };

/** Borde dentado de chapa de botella: 21 dientes. Solo lo lleva una chapa ganada. */
function capPath(cx: number, r1: number, r2: number, teeth = 21) {
  const pts: string[] = [];
  for (let i = 0; i < teeth * 2; i++) {
    const a = (Math.PI * i) / teeth - Math.PI / 2;
    const r = i % 2 === 0 ? r1 : r2;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cx + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join('L')}Z`;
}
const CAP = capPath(36, 35, 31.5);

export function BadgePin({ icon, tier, earned, size = 72, spin = false, label }: { icon: string; tier: BadgeTier | null; earned: boolean; size?: number; spin?: boolean; label?: string }) {
  const id = useId().replace(/:/g, '');
  const Icon = ICONS[icon] ?? Award;
  const metal = tier ?? 'oro';
  const iconSize = Math.round(size * 0.36);
  return (
    <span className={`relative inline-grid shrink-0 place-items-center ${spin ? 'badge-spin' : ''}`} style={{ width: size, height: size }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <svg viewBox="0 0 72 72" width={size} height={size} className="absolute inset-0" aria-hidden>
        {earned ? (
          <>
            <defs>
              <linearGradient id={`m${id}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor={`var(--${metal}-hi)`} />
                <stop offset="0.55" stopColor={`var(--${metal})`} />
                <stop offset="1" stopColor={`var(--${metal}-hi)`} />
              </linearGradient>
              <radialGradient id={`e${id}`} cx="0.35" cy="0.3" r="0.8">
                <stop offset="0" stopColor="var(--enamel-hi)" />
                <stop offset="1" stopColor="var(--enamel)" />
              </radialGradient>
            </defs>
            <path d={CAP} fill={`url(#m${id})`} />
            <circle cx="36" cy="36" r="26.5" fill={`url(#e${id})`} stroke={`var(--${metal})`} strokeWidth="2.5" />
            <circle cx="36" cy="36" r="22.5" fill="none" stroke="rgb(255 255 255 / 0.18)" strokeWidth="1" />
          </>
        ) : (
          <circle cx="36" cy="36" r="31" fill="var(--card)" stroke="var(--line)" strokeWidth="1.5" />
        )}
      </svg>
      <Icon size={iconSize} strokeWidth={1.5} className={`relative ${earned ? 'text-white' : 'text-[var(--fg-3)]'}`} aria-hidden />
    </span>
  );
}

const singular = (unit: string) => unit.replace(/\btareas\b/, 'tarea').replace(/\bdías\b/, 'día').replace(/\bsemanas\b/, 'semana').replace(/\bperfectas\b/, 'perfecta').replace(/\baprobadas\b/, 'aprobada').replace(/\bcanjeadas\b/, 'canjeada').replace(/\brecompensas\b/, 'recompensa');
const amount = (b: Badge, n: number) => (b.family === 'ahorro' ? euros(n) : `${n} ${n === 1 ? singular(b.unit) : b.unit}`);
const prizeText = (label: string) => label.replace(/^Premio: /, '');

/** Lo que falta, contado: «Te faltan 3 tareas a tiempo para la de plata». */
function missing(b: Badge) {
  const diff = Math.max(0, b.threshold - b.value);
  if (b.family === 'first_task') return 'Llega con tu primera tarea aprobada';
  if (b.family === 'first_reward') return 'Llega con tu primera recompensa canjeada';
  if (b.family === 'custom') return `${b.value} de ${b.threshold} ${b.unit === 'seguidas' ? 'seguidas bien hechas' : 'veces'}`;
  return `Te ${diff === 1 && b.family !== 'ahorro' ? 'falta' : 'faltan'} ${amount(b, diff)} para la de ${b.tier}`;
}

const SEEN = 'mesada.badges.seen';

/** Álbum: una fila por familia de chapas, con la más alta ganada y lo que falta para la siguiente. */
export function BadgeAlbum({ badges }: { badges: Badge[] }) {
  const families = useMemo(() => {
    const m = new Map<string, Badge[]>();
    for (const b of badges) m.set(b.key.startsWith('custom:') ? b.key : b.family, [...(m.get(b.key.startsWith('custom:') ? b.key : b.family) ?? []), b]);
    return [...m.values()];
  }, [badges]);
  // Las chapas que aún no había visto giran una vez.
  const [seen] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(SEEN) ?? '[]')); } catch { return new Set(); }
  });
  useEffect(() => {
    try { localStorage.setItem(SEEN, JSON.stringify(badges.filter((b) => b.awardedAt).map((b) => b.key))); } catch { /* sin almacenamiento */ }
  }, [badges]);
  const firstVisit = seen.size === 0;

  return (
    <ul className="card divide-y divide-[var(--line)]">
      {families.map((tiers) => {
        const won = tiers.filter((t) => t.awardedAt);
        const top = won[won.length - 1];
        const next = tiers.find((t) => !t.awardedAt);
        const shown = top ?? tiers[0];
        const name = shown.title;
        return (
          <li key={shown.key} className="flex items-center gap-4 p-4">
            <BadgePin icon={shown.icon} tier={shown.tier} earned={!!top} spin={!!top && !firstVisit && !seen.has(top.key)} />
            <div className="min-w-0 flex-1">
              <p className="font-display text-base font-semibold leading-tight">{name}</p>
              {top ? (
                <p className="mt-0.5 text-sm muted">{top.tier ? `${TIER_LABEL[top.tier]}, ` : ''}{fmtDate(top.awardedAt!, { day: 'numeric', month: 'long' })}</p>
              ) : null}
              {next ? (
                <>
                  {next.tier || next.family === 'custom' ? <div className="mt-2"><Bar value={next.value} max={next.threshold} label={`Progreso de ${name}`} /></div> : null}
                  <p className="mt-1.5 text-sm text-[var(--fg-2)]">{missing(next)}</p>
                  {next.prize ? <p className="mt-0.5 text-sm muted">{next.tier ? `Premio de la de ${next.tier}` : 'Premio'}: {prizeText(next.prize.label)}</p> : null}
                </>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Dots({ value, goal }: { value: number; goal: number }) {
  return (
    <span className="flex gap-1" aria-hidden>
      {Array.from({ length: goal }, (_, i) => (
        <span key={i} className={`size-3 rounded-full ${i < value ? 'bg-[var(--enamel)]' : 'border border-[var(--line)] bg-[var(--card)]'}`} />
      ))}
    </span>
  );
}

const notCounting = (c: Challenge) =>
  c.kind === 'ontime_days' ? 'no tienes tareas con hora límite' : c.kind === 'weekly_goal' ? 'no tienes objetivo semanal' : 'no tienes tareas';

/** Reto de la semana: cada uno contra la meta, el propio hijo primero como «Tú». */
export function ChallengeCard({ data, userId }: { data: ChallengeData; userId: string }) {
  const c = data.current;
  if (!c) return null;
  const kids = [...data.kids].sort((a, b) => (a.id === userId ? -1 : b.id === userId ? 1 : 0));
  return (
    <section className="panel p-5" aria-label="Reto de la semana">
      <p className="text-sm font-semibold muted">Reto de la semana</p>
      <p className="mt-1 font-display text-xl font-semibold">{c.title}</p>
      {c.prize ? <p className="mt-0.5 text-sm text-[var(--fg-2)]">Premio: {prizeText(c.prize.label)}</p> : null}
      <ul className="mt-4 space-y-3">
        {kids.map((k) => {
          const me = k.id === userId;
          const done = k.counts && k.value >= k.goal;
          return (
            <li key={k.id} className="flex items-center gap-3">
              <Avatar name={k.display_name} avatar={k.avatar} colorKey={k.color} size={32} />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold">{me ? 'Tú' : k.display_name}</span>
                  {k.counts ? <span className="num text-sm tabular-nums text-[var(--fg-2)]">{k.value} de {k.goal} {c.unit}{done ? ', conseguido' : ''}</span> : null}
                </p>
                {k.counts ? (
                  <div className="mt-1.5">{k.goal <= 7 ? <Dots value={Math.min(k.value, k.goal)} goal={k.goal} /> : <Bar value={k.value} max={k.goal} label={`Progreso de ${me ? 'ti' : k.display_name}`} />}</div>
                ) : (
                  <p className="mt-0.5 text-sm muted">{me ? `Esta semana no cuenta para ti: ${notCounting(c)}` : 'Esta semana no cuenta'}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-xs muted">Acaba el domingo a las 23:59</p>
    </section>
  );
}

/** Tira de «Hoy»: cómo va el reto, en una línea. */
export function ChallengeStrip({ data, userId }: { data: ChallengeData; userId: string }) {
  const c = data.current;
  const me = data.kids.find((k) => k.id === userId);
  if (!c || !me) return null;
  const sib = data.kids.find((k) => k.id !== userId && k.counts);
  return (
    <Link to="/progreso" className="card mb-4 flex items-center gap-3 p-3.5 text-sm hover:brightness-[0.98]">
      <Target size={18} strokeWidth={1.5} className="shrink-0 text-[var(--enamel)]" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">Reto: </span>
        {me.counts ? <span className="tabular-nums">{me.value} de {me.goal} {c.unit}</span> : <span className="muted">esta semana no cuenta para ti</span>}
        {sib ? <span className="muted">. {sib.display_name} va por {sib.value}</span> : null}
      </span>
    </Link>
  );
}

/** Vitrina: chapas y retos ganados de los hermanos (solo con la clasificación activada). */
export function Showcase({ data }: { data: ShowcaseData }) {
  if (!data.enabled || !data.siblings.length) return null;
  return (
    <ul className="card divide-y divide-[var(--line)]">
      {data.siblings.map((s) => (
        <li key={s.id} className="flex items-center gap-3 p-4">
          <Avatar name={s.display_name} avatar={s.avatar} colorKey={s.color} size={36} />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Chapas de {s.display_name}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--fg-2)]">
              {(['oro', 'plata', 'bronce'] as const).map((t) => (
                <span key={t} className="inline-flex items-center gap-1.5 tabular-nums">
                  <BadgePin icon="Award" tier={t} earned size={20} />
                  {TIER_LABEL[t]} {s[t]}
                </span>
              ))}
            </p>
            <p className="mt-1 text-sm muted">Retos ganados en las últimas 6 semanas: {s.display_name} {s.wins}, tú {data.myWins}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
