import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Trash2 } from 'lucide-react';
import { api, del, post } from '../lib/api';
import { fmtDate } from '../lib/format';
import type { User } from '../lib/types';
import { Badge, Button, ChipChoice, Field, IconButton, Sheet, useArchiveWithUndo, useToast } from './ui';

/* D78: anuncios especiales de premios de los padres a los hijos. */

export interface Announcement {
  id: string; emoji: string; title: string; body: string; until: string; created_at: string;
  recipients?: { id: string; name: string; seen: boolean }[];
}

const EMOJIS = ['🎁', '🏆', '⭐', '🎮', '🍕', '🎬', '📣'];
const DAYS = [{ value: '3', label: '3 días' }, { value: '7', label: '1 semana' }, { value: '14', label: '2 semanas' }, { value: '30', label: '1 mes' }];
const until = (d: string) => `hasta el ${fmtDate(d, { weekday: 'long', day: 'numeric', month: 'short' }).replace(',', '')}`;
const useList = () => useQuery({ queryKey: ['announcements'], queryFn: () => api<{ announcements: Announcement[] }>('/announcements') });

function Composer({ onClose }: { onClose: () => void }) {
  const fam = useQuery({ queryKey: ['family'], queryFn: () => api<{ members: User[] }>('/family') });
  const kids = (fam.data?.members ?? []).filter((m) => m.role === 'child' && m.active !== false);
  const [f, setF] = useState({ emoji: '🎁', title: '', body: '', days: '7' });
  const [chosen, setChosen] = useState<string[] | null>(null); // null = todos
  const [error, setError] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const send = useMutation({
    mutationFn: () => post('/announcements', { emoji: f.emoji, title: f.title, body: f.body, days: Number(f.days), recipients: chosen ?? 'all' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['announcements'] }); toast('Anuncio enviado'); onClose(); },
    onError: (e: Error) => setError(e.message),
  });
  const toggle = (id: string) => {
    const cur = chosen ?? kids.map((k) => k.id);
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    setChosen(next.length === kids.length ? null : next);
  };
  const isOn = (id: string) => chosen === null || chosen.includes(id);
  return (
    <Sheet open onClose={onClose} title="Avisar de un premio" subtitle="Les llega un aviso y lo ven arriba en su pantalla de Hoy."
      footer={<Button className="w-full" loading={send.isPending} disabled={!f.title.trim() || chosen?.length === 0} onClick={() => send.mutate()}>Enviar anuncio</Button>}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Emoticono">
          {EMOJIS.map((e) => (
            <button key={e} type="button" role="radio" aria-checked={f.emoji === e} aria-label={e} onClick={() => setF({ ...f, emoji: e })}
              className={`flex size-11 items-center justify-center rounded-xl text-xl ${f.emoji === e ? 'bg-tangerine-soft ring-2 ring-tangerine dark:bg-tangerine/20' : 'bg-[var(--chip)]'}`}>{e}</button>
          ))}
        </div>
        <Field label="Anuncio">{(id) => <input id={id} className="field" value={f.title} maxLength={80} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Si leéis 4 libros este mes, vamos al cine" />}</Field>
        <Field label="Detalles (opcional)">{(id) => <textarea id={id} className="field min-h-20" value={f.body} maxLength={300} onChange={(e) => setF({ ...f, body: e.target.value })} />}</Field>
        {kids.length > 1 ? (
          <fieldset>
            <legend className="mb-1.5 text-sm font-bold">Para</legend>
            <div className="flex flex-wrap gap-2">
              {kids.map((k) => (
                <button key={k.id} type="button" aria-pressed={isOn(k.id)} onClick={() => toggle(k.id)}
                  className={`min-h-11 rounded-full px-4 text-sm font-bold ${isOn(k.id) ? 'bg-tangerine text-white dark:text-ink' : 'bg-[var(--chip)] text-[var(--fg-2)]'}`}>{k.display_name}</button>
              ))}
            </div>
          </fieldset>
        ) : null}
        <ChipChoice label="Se ve durante" value={f.days} onChange={(v) => setF({ ...f, days: v })} options={DAYS} />
        {error ? <p role="alert" className="text-sm font-bold text-berry-deep">{error}</p> : null}
      </div>
    </Sheet>
  );
}

/** Adultos, en Premios: botón para crear y lista de anuncios a la vista con quién los ha visto. */
export function AnnouncementAdmin() {
  const list = useList();
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const undoable = useArchiveWithUndo();
  const refresh = () => qc.invalidateQueries({ queryKey: ['announcements'] });
  const remove = useMutation({
    mutationFn: (a: { id: string; title: string }) => del(`/announcements/${a.id}`),
    onSuccess: (_x, a) => { undoable(`«${a.title}» retirado de Hoy`, () => post(`/announcements/${a.id}/restore`).then(refresh)); refresh(); },
  });
  const items = list.data?.announcements ?? [];
  return (
    <div className="card p-4" data-testid="announcement-admin">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-tangerine-soft text-tangerine-deep dark:bg-tangerine/20"><Megaphone size={22} /></span>
        <p className="min-w-0 flex-[1_1_12rem] text-sm muted">¿Un premio especial? Avisa a tus hijos: les llega al momento y lo ven en Hoy.</p>
        <Button size="sm" onClick={() => setOpen(true)}>Avisar de un premio</Button>
      </div>
      {items.length ? (
        <ul className="mt-3 divide-y divide-[var(--line)] border-t border-[var(--line)]">
          {items.map((a) => (
            <li key={a.id} className="flex items-start gap-3 py-3" data-testid="announcement-row">
              <span aria-hidden className="text-2xl leading-none">{a.emoji}</span>
              <div className="min-w-0 flex-1">
                <p className="font-bold [overflow-wrap:anywhere]">{a.title}</p>
                <p className="text-sm muted first-letter:uppercase">{until(a.until)}</p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {(a.recipients ?? []).map((r) => <Badge key={r.id} tone={r.seen ? 'leaf' : 'muted'}>{r.seen ? `Visto por ${r.name}` : `Sin ver: ${r.name}`}</Badge>)}
                </div>
              </div>
              <IconButton label={`Retirar «${a.title}»`} onClick={() => remove.mutate(a)}><Trash2 size={17} /></IconButton>
            </li>
          ))}
        </ul>
      ) : null}
      {open ? <Composer onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** Hijos, arriba en Hoy: los anuncios vivos, cada uno con «Entendido». */
export function AnnouncementCards() {
  const list = useList();
  const qc = useQueryClient();
  const dismiss = useMutation({
    mutationFn: (id: string) => post(`/announcements/${id}/dismiss`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['announcements'] }),
  });
  const items = list.data?.announcements ?? [];
  if (!items.length) return null;
  return (
    <section aria-label="Premios especiales" className="mb-6 space-y-3">
      {items.map((a) => (
        <article key={a.id} className="card flex items-start gap-3 border-2 border-tangerine/40 p-4" data-testid="announcement-card">
          <span aria-hidden className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-tangerine-soft text-3xl dark:bg-tangerine/20">{a.emoji}</span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-tangerine-deep dark:text-tangerine">Premio especial</p>
            <h2 className="text-lg leading-snug font-bold [overflow-wrap:anywhere]">{a.title}</h2>
            {a.body ? <p className="mt-0.5 text-sm text-[var(--fg-2)] [overflow-wrap:anywhere]">{a.body}</p> : null}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm muted first-letter:uppercase">{until(a.until)}</span>
              <Button size="sm" variant="secondary" loading={dismiss.isPending && dismiss.variables === a.id} onClick={() => dismiss.mutate(a.id)}>Entendido</Button>
            </div>
          </div>
        </article>
      ))}
    </section>
  );
}
