# Avisos de premios y promociones (D78) — diseño

Fecha: 02/12/2026. Pedido del responsable: «incluir también la habilidad de los padres de enviar notificaciones de premios o promociones especiales, por ejemplo si pongo un premio de 10 salidas a tiempo al coche un videojuego, o algo así». Hecho sin supervisión: las decisiones son mías y quedan aquí y en D78.

## Qué ya existía
- Chapas propias con premio (`custom_badges` + `badge_prizes`, D76), premios de las chapas del catálogo, reto de la semana con premio y promoción de tarea («solo hoy, +30 % / +50 %», migración 022).
- Ninguna de esas acciones avisaba a los hijos: se enteraban al abrir Progreso o la tarea. El aviso llegaba solo al ganar.

## Qué se añade

### 1. Evento nuevo `promo`
`promo: { label: 'Premios y promociones especiales', audience: 'child', emoji: '📣', defaults: ['whatsapp'] }`.
Va siempre a la campana; WhatsApp (13+ con consentimiento) y correo según preferencias, con horario de silencio.

### 2. Avisos automáticos a los hijos
Cuando un adulto completo:
- **pone o cambia el premio de una chapa** (del catálogo o propia; también al crear una chapa propia con premio): «🎁 Nuevo premio: «10 salidas a tiempo» → videojuego». Enlace `/progreso`. Solo si el premio es nuevo o distinto del anterior (quitarlo no avisa). Dedupe por chapa + premio, para que guardar dos veces lo mismo no repita.
- **pone el reto de la semana en curso**: «🏆 Reto de la semana: … Premio: …». Dedupe por reto. El reto de la semana que viene no avisa al crearlo (aún no cuenta); queda para otra tanda avisarlo el lunes.
- **activa una promoción de tarea**: «⚡ Solo hoy: «Regar las plantas» vale 13 puntos». A los hijos asignados a la tarea. Dedupe por promoción e hijo.

Destinatarios de chapas y retos: hijos activos de la familia (`activeKids`).

### 3. Anuncio especial (texto libre)
Para lo que no encaja en lo anterior («Si este mes leéis 4 libros, vamos al cine»).
- Lo crea un adulto completo (no parientes) desde **Premios › «Avisar de un premio»**.
- Campos: emoji (🎁 🏆 ⭐ 🎮 🍕 🎬 📣), título (1–80), mensaje opcional (≤ 300), para quién (todos los hijos o los marcados), cuántos días se ve (1–30, 7 por defecto).
- Al hijo le llega un aviso `promo` (campana + canales) y una **tarjeta fija arriba en Hoy** hasta que caduca o pulsa «Entendido».
- El adulto ve los anuncios vivos en la misma tarjeta, con «visto» por hijo, y puede **retirarlos** (dejan de verse; el aviso ya enviado no se borra).
- Tope: 20 anuncios vivos por familia (abuso, D52).

### Datos (migración 026)
```
announcements(id, family_id → families CASCADE, created_by → users SET NULL, emoji, title, body, until timestamptz, created_at, removed_at)
announcement_recipients(announcement_id → CASCADE, user_id → users CASCADE, dismissed_at, PK(announcement_id, user_id))
```
- Exportación familiar: en `recompensas.json` (`anuncios`, `destinatarios_de_anuncios`).
- Borrado de hijo/familia: cae en cascada. Limpieza: los anuncios caducados o retirados hace más de 90 días se borran en el mantenimiento.

### API
- `GET /api/announcements` — hijo: los suyos vivos sin descartar; adulto completo: los vivos de la familia con destinatarios y visto; los parientes reciben 403 (no gestionan premios).
- `POST /api/announcements` (adulto) `{ emoji, title, body?, recipients: 'all' | uuid[], days }`.
- `POST /api/announcements/:id/dismiss` (hijo destinatario).
- `DELETE /api/announcements/:id` (adulto) → `removed_at`.

### Interfaz
- Adulto, Premios: tarjeta «Avisar de un premio» con botón que abre el formulario en una hoja; debajo, lista de anuncios vivos (título, hasta cuándo, «Visto por Lucía» / «Sin ver: Hugo», botón de icono Retirar).
- Hijo, Hoy: tarjetas de anuncio arriba (emoji grande, título, mensaje, «hasta el lunes 8»), botón «Entendido».
- Textos en tuteo, alegres, sin «bloqueo» ni «castigo».

## Fuera de alcance
Programar anuncios para el futuro, imágenes, anuncios a parientes, repetir un anuncio.

## Pruebas
Servidor (vitest): evento en catálogo; aviso al poner premio (y no al quitar ni al repetir); aviso al crear chapa propia con premio; aviso del reto de la semana actual y no de la siguiente; aviso de promoción a los asignados; anuncio: crear, ver el hijo destinatario y no el otro, descartar, retirar, caducar, permisos (hijo y pariente no crean), tope, exportación. E2E: el adulto crea un anuncio y el hijo lo ve en Hoy y lo descarta, a 375 px.
