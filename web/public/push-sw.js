// Avisos push (lo carga el service worker de la PWA con importScripts). El servidor manda { title, body, link }.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: event.data ? event.data.text() : '' }; }
  const title = data.title || 'Junior Inc.';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    lang: 'es-ES',
    data: { link: data.link || '/' },
  }));
});

// Al tocar el aviso: abre la app (o la trae al frente) en la pantalla del aviso.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  const url = new URL(link, self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if ('focus' in c) { await c.focus(); if ('navigate' in c) await c.navigate(url.href).catch(() => {}); return; }
    }
    await self.clients.openWindow(url.href);
  })());
});
