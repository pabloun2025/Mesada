# Pendientes y mejoras

Estado: ✅ hecho y probado · 🟡 parcial · ⬜ pendiente

## Hecho en la versión 0.1

- ✅ Investigación de referencias con capturas (Nipto, KidTask, GrowTide y Homey), distinguiendo lo verificado de lo secundario
- ✅ Autenticación con roles, sesiones revocables, CSRF, límite por IP y bloqueo por cuenta
- ✅ Familias, miembros (adultos e hijos), avatares, objetivos semanales y desactivación
- ✅ Tareas puntuales, diarias, semanales y mensuales con días concretos; reparto individual, compartido o por turnos
- ✅ Aprobación parental, rechazo con nota, ajuste de puntos al aprobar y foto de evidencia privada
- ✅ Vencimientos y control de pendientes de validar
- ✅ Puntos, cierres con tasa y límite, pagos reales, ajustes, hucha y metas
- ✅ Recompensas no monetarias con reserva y devolución de puntos
- ✅ Gamificación: niveles, insignias, rachas, objetivo semanal y clasificación opcional
- ✅ Panel parental, estadísticas semanales y mensuales, e historial inmutable
- ✅ Avisos dentro de la app (recordatorio diario y eventos)
- ✅ PWA instalable, modo oscuro, móvil y escritorio
- ✅ Docker Compose con copias diarias y restauración verificada
- ✅ Notificaciones multicanal (aplicación, correo y WhatsApp) con preferencias, horario de silencio, recordatorios, topes, reintentos y deduplicación; recuperación de contraseña e invitaciones por correo (en simulado)
- ✅ Análisis de reutilización de la infraestructura de TEINVITO y artefactos de despliegue en la VM compartida
- ✅ Administración de la instalación con verificación en dos pasos (D23) y WhatsApp en los perfiles (D24)
- ✅ Pruebas: 61 unitarias y de integración (API + PostgreSQL) y 15 E2E (Playwright)

## Pendiente (por prioridad)

| # | Tarea | Motivo |
|---|---|---|
| P1 | 🟡 **Activar correo y WhatsApp reales**: hecho y probado en simulado. Faltan las acciones del usuario en `infraestructura-compartida.md` §4 (clave de Resend propia, teléfono familiar, token de Cloudflare, secreto SSH) y la prueba controlada | Requiere secretos y decisiones del usuario |
| P2 | ✅ Web Push (VAPID) como canal adicional del módulo de notificaciones (D92) | Avisos del sistema sin WhatsApp |
| P2b | ✅ Ampliaciones de la especificación v1.0: categorías, mesada fija o mixta, calendario mensual y reasignación (D93). «Cancelada» ya es «No aplica»; cierre quincenal no aplica desde D84; tasa por hijo aplazada | Especificación recibida el 21/11 (su apartado 11.4 llegó cortado) |
| P3 | ✅ **Confirmación propia** (D86) en lugar de `confirm()` del navegador al archivar tareas y recompensas, con opción de deshacer | Auditoría de interfaz (estética y coherencia) |
| P4 | ✅ Rotación (D89) «según quién la hizo la última vez» y repetición «cada X días tras completarla» | Funciones vistas en Nipto; la rotación actual es secuencial |
| P5 | ✅ Plantillas (D88) de tareas comunes al crear la familia | Arranque más rápido (como GrowTide) |
| P7 | ✅ Cierre automático programado (por defecto lunes 08:00) con aviso a los adultos (D79) | Se puede cambiar de día o apagar en Ajustes; el botón manual sigue |
| P8 | ✅ Exportación CSV (D87) de movimientos y pagos | Transparencia y archivo |
| P9 | ⬜ Revisar los avisos de `npm audit` de `workbox-build` cuando haya versión corregida | Decisión D14 |
| P10 | ⬜ Bloqueo de cuenta persistente (en la base de datos) si se despliegan varias instancias | Decisión D15 |
| P12 | ⬜ Inspeccionar por dentro play.nipto.app y la app web de KidTask con una cuenta autorizada | No había cuenta autorizada; ver `research/investigacion.md` |
| P13 | ✅ Pruebas E2E en Firefox/WebKit y de accesibilidad automatizada (axe) (D91) | En GitHub Actions |
| P14 | ⬜ Traducciones (la base ya usa `Intl`) | Fuera del alcance inicial |

## Pendiente tras las ideas I9–I15 y el repaso de calidad (22/11)

- ✅ Botones de los días de la semana en el formulario de tareas: a 320 px miden unos 40 px de ancho (el resto cumple 44 px).
- ✅ Aviso propio cuando una pantalla falla al dibujarse (límite de errores de React).
- ✅ `Field`: enlazar pistas y errores con `aria-describedby` para lectores de pantalla.
- ✅ Revisar a mano el modo oscuro sobre fondos con degradado (tarjeta grande del hijo y tarjetas de cuenta), que la auditoría automática no mide.
- ✅ Captura del recibo (`docs/capturas/e2e/81-recibo-canje-monedas-375.png`) de canje con las monedas doradas.
- ✅ Pendientes anteriores: la hoja «Dar pantalla» y la tabla «Cierres anteriores» con el estilo viejo; la actividad sin las operaciones del banco; los puntos de toda la vida no bajan al anular los de honestidad.

## Pendiente tras I16 e I17 (22/11)

- ⬜ Revisar en una prueba de uso real si «Pausa» debe bloquear también que el hijo anote su uso (hoy no, ver D44).
- ✅ Las insignias concedidas por una tarea que luego se desmarca se retiran (D55; cambia D42).
- ✅ Auditoría de contraste automática de las tarjetas del banco en el carrusel, dentro de la prueba E2E de calidad (D53).

## Uso masivo: privacidad, abusos, vigilancia y copias (22/11)

- ✅ Páginas públicas de privacidad, aviso legal y condiciones; casilla obligatoria con versión y fecha (D48).
- ✅ Descargar todos los datos de la familia y borrar un hijo o la familia entera (D49).
- ✅ Límites por IP, campo trampa y topes (D50).
- ✅ `/api/health` con la base, aviso de caída cada 15 min y errores con código (D51).
- ✅ Copia cifrada en Cloudflare R2 con retención y restauración (D52): **falta que el dueño la active** (despliegue.md §0.b).
- ✅ Vídeos y manual al día (D54).
- ✅ Fotos reducidas, sin EXIF/GPS y con caducidad de 7 días tras validar (D56); limpieza nocturna y manual (D57); Administración › Sistema con disco, copias y familias inactivas (D58).
- 👤 **Del dueño (a mano):** activar R2 y la contraseña de cifrado (§0.b), notificaciones de Actions por correo, buzón `privacidad@veryfacil.org`, confirmar la región del servidor de Oracle y las garantías de Resend y Cloudflare citadas en la política, y completar el aviso legal con nombre, domicilio y NIF si el servicio llega a tener actividad económica.
- ⬜ Pedir de nuevo la aceptación a las cuentas anteriores y a todas cuando suba `LEGAL_VERSION`.
- ⬜ Borrado automático (con aviso previo) de familias inactivas; hoy la administración las ve y las borra a mano.
- ⬜ Límites compartidos entre instancias (hoy en memoria, una sola instancia; ver P10).
- ⬜ Pantalla en Administración para consultar los errores con código (hoy: `GET /api/admin/errors?id=` o el registro del contenedor).
- ⬜ La app no avisa por correo si las copias llevan más de 26 h sin hacerse (hoy solo se ve en Administración › Sistema).
- ⬜ Alta de adultos añadidos por otro adulto (no por invitación): hoy no aceptan los textos ellos mismos; usar la invitación por correo lo resuelve.

## Chapas y retos (01/12)

- ✅ Opción «No aplica» para un día en que una tarea fija no toca: neutra para rachas y retos.
- ✅ Chapas con grados bronce, plata y oro, premio por chapa y chapas propias («10 salidas a tiempo seguidas = juego F27») (D76).
- ✅ Reto de la semana entre hermanos, cada uno contra la meta, con vitrina si la clasificación está activada (D76).
- ⬜ Ver con la familia tras dos o tres semanas si las metas por defecto de los retos son justas para los dos hijos.

## Tanda del 02/12 (en este orden)

- ✅ «Primero las tareas»: pantalla cerrada hasta hacer unas tareas, que se abre sola al cumplirlas (D77).
- ✅ Avisos de premios y promociones de los padres a los hijos: avisos automáticos de premios, reto y promociones, y anuncio especial en Premios que el hijo ve en Hoy (D78). Manual y capturas al día (apartados «Avisar de un premio especial» y «Marcar tú una tarea como hecha»); los vídeos no muestran estas pantallas y no hace falta regrabarlos.
- ✅ Mejoras cortas: confirmación propia con deshacer (P3), CSV (P8), plantillas de tareas (P5). «No convertir puntos» (P6) desaparece con D84.
- ✅ Turnos según quién la hizo la última vez y tareas «cada X días» (P4).
- ✅ Especificación v1.0 (P2b).
- ✅ Avisos push en el móvil (P2).
- ✅ Fuera las ruedas del móvil: las listas con nombres (tareas, premios, metas, reglas, retos) se eligen tocando tarjetas, con buscador desde 7; las opciones cortas (parentesco, tipo de bono, categoría, préstamo) son botones a la vista.
- ✅ Cierre automático de la semana: por defecto el lunes a las 8:00 (día de pago), con aviso a los padres de lo que toca pagar; se cambia el día o se apaga en Ajustes (D79, P7).

## Dinero más simple (D84, 12/12)
- ✅ Puntos = dinero al momento, un solo saldo; sin cierre, canje, adelanto ni retiros del hijo. Tope por periodo con puntos guardados.
- ✅ Un botón «Dar o descontar dinero» (Le doy dinero · Pagué algo por él · Corrección); saldo negativo = «debe».
- ✅ Ahorro solo en metas (la hucha pasó a la meta «Ahorro»).
- ✅ Vídeo de presentación, tutorial y vídeos de Remotion (v2) rehechos con el modelo nuevo; la tarjeta final dice juniorinc.app.
- ✅ Revisión con las skills del proyecto (13/12): la acción se llama igual en todo el recorrido («Dar dinero» → «Dinero entregado», «Pendiente de dar»); la corrección enseña cómo queda el saldo antes de guardar; campos con nombre y sin autocompletar; sin `transition-all` ni exclamaciones en Mi banco.

## Tanda del 13/12
- ✅ Mantenimiento diario: aviso si las copias se atrasan, borrado de familias inactivas con aviso previo, aceptar de nuevo los textos al cambiar (D90).
- ⬜ Lo que solo puede comprobar la familia (D94): avisos push en el iPhone real, mesada fija y categorías, correo de la cuenta de administración para el aviso de copias.
