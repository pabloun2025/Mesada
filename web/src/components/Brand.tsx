import { Check } from 'lucide-react';

/**
 * Logotipo de Junior Inc. en texto (sin imagen): se adapta al tema y al tamaño del contenedor.
 * `onDark` para usarlo sobre el campo índigo de la marca (oro en «Inc.»).
 */
export function Wordmark({ className = '', onDark = false, label = true }: { className?: string; onDark?: boolean; label?: boolean }) {
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': 'Junior Inc.' } : { 'aria-hidden': true })}
      className={`inline-flex items-baseline gap-[0.22em] font-display leading-none font-extrabold tracking-[-0.035em] whitespace-nowrap ${className}`}
    >
      <span>Junior</span>
      <span className={onDark ? 'text-sun' : 'text-tangerine dark:text-sun'}>Inc.</span>
    </span>
  );
}

const DEALS = [
  { icon: '🍽️', title: 'Poner el lavavajillas', pay: '+20 pts', done: true },
  { icon: '🐕', title: 'Pasear al perro', pay: '30 pts', done: false },
  { icon: '📚', title: 'Deberes de mates', pay: '40 pts', done: false },
];

/** Vista previa de la app en la portada: capital, curva de la semana y tareas con su pago (datos de ejemplo). */
function Preview() {
  return (
    <div aria-hidden className="relative w-full max-w-[19rem] rounded-[1.75rem] border border-white/12 bg-[#17163a]/80 p-4 text-left shadow-[0_30px_60px_-30px_rgb(0_0_0/0.7)]">
      <p className="text-xs text-[#d3d1f2]">Tu capital</p>
      <p className="num mt-0.5 text-4xl font-extrabold">18,40 <span className="text-xl text-[#a9a7d6]">€</span></p>
      <p className="mt-1 text-xs font-bold text-[#5fe0b0]">▲ +2,60 € esta semana</p>
      <svg viewBox="0 0 260 40" className="mt-2 h-10 w-full" preserveAspectRatio="none">
        <defs>
          <linearGradient id="hero-spark" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#43d39e" stopOpacity=".35" />
            <stop offset="1" stopColor="#43d39e" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d="M0 33 L37 30 L74 31 L111 24 L148 26 L185 16 L222 13 L260 5 L260 40 L0 40Z" fill="url(#hero-spark)" />
        <path d="M0 33 L37 30 L74 31 L111 24 L148 26 L185 16 L222 13 L260 5" fill="none" stroke="#43d39e" strokeWidth="2.5" strokeLinejoin="round" />
      </svg>
      <ul className="mt-2 divide-y divide-white/10">
        {DEALS.map((d) => (
          <li key={d.title} className="flex items-center gap-2.5 py-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-white/8 text-base">{d.icon}</span>
            <span className="flex-1 text-sm font-bold">{d.title}</span>
            <span className={`num text-sm font-extrabold ${d.done ? 'text-[#5fe0b0]' : ''}`}>{d.pay}</span>
            {d.done ? <Check size={16} className="text-[#5fe0b0]" /> : <span className="size-4 rounded-full border-2 border-sun" />}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Portada de la marca, hecha con código (sin imágenes con texto dentro).
 * `compact` para las pantallas de acceso: logotipo, lema y el osito, sin la vista previa.
 */
export function BrandHero({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  if (compact) {
    return (
      <div className={`brand-field relative overflow-hidden px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-14 text-white ${className}`}>
        <div className="mx-auto flex max-w-sm items-center gap-4">
          <img src="/brand/mascot.png" alt="" width={88} height={88} className="size-20 shrink-0 -rotate-3 rounded-[1.25rem] shadow-[0_14px_24px_-12px_rgb(0_0_0/0.6)]" />
          <div>
            <Wordmark onDark className="text-4xl" />
            <p className="mt-1.5 text-[#d3d1f2]">Tu empresa empieza en casa.</p>
          </div>
        </div>
      </div>
    );
  }
  return (
    <section className={`brand-field relative overflow-hidden text-white ${className}`} aria-labelledby="hero-title">
      <div className="mx-auto grid max-w-5xl items-center gap-8 px-5 pt-8 pb-12 md:grid-cols-[1.1fr_1fr] md:px-10 md:py-14">
        <div className="text-center md:text-left">
          <Wordmark onDark className="text-5xl sm:text-6xl" />
          <h1 id="hero-title" className="mx-auto mt-5 max-w-md text-3xl font-extrabold sm:text-4xl md:mx-0">Haz tus tareas, cobra y aprende a llevar tu dinero</h1>
          <p className="mx-auto mt-3 max-w-md text-lg text-[#d3d1f2] md:mx-0">Cada tarea tiene su pago en puntos. Tus padres la validan, tus puntos se convierten en euros y tú decides si ahorras o gastas.</p>
        </div>
        <div className="relative flex justify-center md:justify-end">
          <Preview />
          <img src="/brand/mascot.png" alt="El osito Junior, con gorra y sudadera, levanta el pulgar" width={256} height={256} className="absolute -top-7 right-1 size-20 rotate-[6deg] rounded-[1.3rem] shadow-[0_16px_30px_-14px_rgb(0_0_0/0.7)] sm:right-8 sm:size-24 md:-right-3" />
        </div>
      </div>
    </section>
  );
}

/** Firma del autor, discreta, para pies de página. */
export function MadeBy({ className = '' }: { className?: string }) {
  return <p className={`text-sm muted ${className}`}>Junior Inc. · fundada por DiploP</p>;
}
