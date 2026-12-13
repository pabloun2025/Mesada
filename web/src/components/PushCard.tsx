import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BellRing } from 'lucide-react';
import { api, post } from '../lib/api';
import { Button, SectionTitle, useToast } from './ui';

/** Clave VAPID (base64url) al formato que pide el navegador. */
function keyBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** Tarjeta «Avisos en este móvil»: solo aparece si el servidor tiene los avisos push activados. */
export function PushCard() {
  const key = useQuery({ queryKey: ['push-key'], queryFn: () => api<{ enabled: boolean; publicKey: string | null }>('/push/key') });
  const [sub, setSub] = useState<PushSubscription | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (!supported()) return;
    let alive = true;
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => { if (alive) setSub(s); }).catch(() => { if (alive) setSub(null); });
    return () => { alive = false; };
  }, []);

  if (!key.data?.enabled || !key.data.publicKey) return null;

  async function activate() {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        toast('Los avisos están desactivados para esta web en los ajustes del móvil o del navegador.', 'error');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key.data!.publicKey!) });
      await post('/push/subscribe', s.toJSON());
      setSub(s);
      toast('Avisos activados en este móvil');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se han podido activar los avisos', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deactivate() {
    if (!sub) return;
    setBusy(true);
    try {
      await post('/push/unsubscribe', { endpoint: sub.endpoint });
      await sub.unsubscribe();
      setSub(null);
      toast('Avisos desactivados en este móvil');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mb-6 p-5">
      <SectionTitle>Avisos en este móvil</SectionTitle>
      {!supported() ? (
        <p className="muted">
          {isIos() && !standalone()
            ? 'En iPhone, primero añade Junior Inc. a la pantalla de inicio (botón Compartir y «Añadir a pantalla de inicio») y ábrela desde allí.'
            : 'Este navegador no admite avisos. Prueba con Chrome, Edge, Firefox o Safari al día.'}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <BellRing className="text-tangerine" size={24} aria-hidden />
          <p className="min-w-0 flex-1">
            {sub ? 'Activados: los avisos de la campana también llegan a este móvil, fuera del horario de silencio.' : 'Recibe los avisos de la campana en este móvil aunque la app esté cerrada.'}
          </p>
          {sub ? (
            <Button variant="secondary" loading={busy} onClick={deactivate}>Desactivar</Button>
          ) : (
            <Button loading={busy} onClick={activate}>Activar avisos</Button>
          )}
        </div>
      )}
    </section>
  );
}
