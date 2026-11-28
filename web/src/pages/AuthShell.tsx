import type { ReactNode } from 'react';
import { LegalLinks } from '../components/LegalLinks';
import { BrandHero, MadeBy } from '../components/Brand';

/**
 * Marco de las pantallas de acceso: franja índigo de Junior Inc. con el osito y el formulario debajo.
 * La marca está hecha con código, así que no hay textos dentro de imágenes.
 */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <BrandHero compact />
      <section className="relative -mt-8 flex justify-center rounded-t-[1.75rem] bg-[var(--bg)] px-5 pt-8 pb-10">
        <div className="w-full max-w-sm">
          <h1 className="text-3xl font-extrabold">{title}</h1>
          <p className="mt-1.5 mb-7 muted">{subtitle}</p>
          {children}
          <p className="mt-10 text-sm muted">Tareas de casa, puntos y paga para adolescentes y sus familias.</p>
          <LegalLinks className="mt-2 -ml-2" />
          <MadeBy className="mt-1" />
        </div>
      </section>
    </div>
  );
}
