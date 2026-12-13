import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { post } from '../lib/api';
import { useSession } from '../lib/session';
import { LEGAL_LINKS } from './LegalLinks';
import { Button } from './ui';

/** Textos legales nuevos (G): un adulto que aceptó una versión anterior los vuelve a aceptar. Visible en todas las páginas hasta que lo haga. */
export function TermsUpdate() {
  const me = useSession();
  const qc = useQueryClient();
  const accept = useMutation({
    mutationFn: () => post('/me/terms', { termsVersion: me.legalVersion }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }),
  });
  if (!me.termsOutdated) return null;
  return (
    <section aria-labelledby="terms-update" className="card mb-5 border-2 border-tangerine p-4">
      <h2 id="terms-update" className="text-lg font-bold">Hemos actualizado los textos legales</h2>
      <p className="mt-1 text-sm text-[var(--fg-2)]">Léelos y acéptalos para seguir usando Junior Inc. con tu familia.</p>
      <ul className="mt-1 flex flex-wrap gap-x-1">
        {LEGAL_LINKS.map((l) => (
          <li key={l.doc}><Link to={l.to} className="inline-flex min-h-11 items-center px-2 text-sm font-bold underline underline-offset-2">{l.title}</Link></li>
        ))}
      </ul>
      {accept.error ? <p role="alert" className="mt-1 text-sm font-bold text-berry-deep">{(accept.error as Error).message}</p> : null}
      <Button className="mt-2" loading={accept.isPending} onClick={() => accept.mutate()}>He leído y acepto</Button>
    </section>
  );
}
