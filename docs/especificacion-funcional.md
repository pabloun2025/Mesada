# Especificación funcional — Mesada

Versión 0.1 · 20/11/2026 · Estado: **implementado y probado** salvo lo marcado como *pendiente* (ver `pendientes.md`).

## 1. Objetivo

PWA familiar autoalojada para organizar las tareas de casa, motivar a los hijos con puntos y gamificación, y gestionar la mesada (paga) de forma transparente, separando siempre **puntos obtenidos**, **saldo convertido en euros** e **importe realmente pagado**.

Familia de referencia: 2 adultos administradores y 2 hijos (11 y 14 años). Se puede ampliar a más miembros y a varias familias por instalación (`ALLOW_REGISTRATION`).

## 2. Roles y permisos (siempre comprobados en el servidor)

| Acción | Adulto completo | Pariente | Hijo |
|---|---|---|---|
| Crear la familia (primer arranque) | ✔ (queda como cuenta principal) | — | — |
| Añadir y editar hijos; cambiar el PIN de un hijo | ✔ | ✘ | — |
| Invitar, editar, quitar adultos y parientes; ceder la cuenta principal | solo la cuenta principal | ✘ | — |
| Ver el progreso y las metas de los niños | ✔ | ✔ | solo los suyos |
| Felicitar a un niño (mensaje de hasta 140 caracteres) | ✔ | ✔ | ✘ |
| Aportar dinero a una meta de ahorro | ✔ | ✔ (hasta 500 por aporte y 1.000 al día) | ✘ |
| Cambiar su propio nombre, correo, teléfono y contraseña | ✔ | ✔ | solo el PIN |
| Crear, editar y archivar tareas | ✔ | ✘ | — |
| Ver tareas | todas | ✘ | solo las suyas y las compartidas en las que participa |
| Marcar una tarea como hecha | ✔ (dar por hecha) | ✘ | solo si está asignada a él o ella, el día toca y no ha vencido |
| Aprobar o rechazar tareas y ajustar sus puntos | ✔ | ✘ | ✘ |
| Ajustes de puntos o euros (con motivo obligatorio) | ✔ | ✘ | ✘ |
| Cerrar periodo (convertir a €) y registrar pagos | ✔ | ✘ | ✘ |
| Crear recompensas / aprobar canjes | ✔ | ✘ | ✘ |
| Pedir recompensas | — | ✘ | ✔ |
| Ver monedero, movimientos y progreso | de todos los hijos | ✘ | solo los suyos |
| Pasar dinero a una meta de ahorro | ✔ | ✘ | ✔ (solo meter, no sacar) |
| Ver el historial de auditoría y las estadísticas familiares | ✔ | ✘ | ✘ (sus propias estadísticas sí) |
| Ver fotos de evidencia | ✔ | ✘ | solo las que ha subido |
| Usar la pantalla (temporizador), pedir tiempo extra, cumplir un reto | — | ✘ | ✔ (solo la suya, dentro de sus días y topes) |
| Encender, parar o ampliar el temporizador de un hijo; dar minutos; bloquear; validar retos; cambiar días y topes | ✔ | ✘ | ✘ |

**Parentesco y cuenta principal (I20).** Cada adulto tiene un parentesco: Madre, Padre, Pareja y Tutor/a legal son **adultos completos** con exactamente los mismos permisos (validar, pagar, ajustes, tareas, premios, metas y datos). Abuelo/a, Tío/a y Otro (con texto libre) son **parientes**: ven y animan. La única diferencia entre adultos completos es la **cuenta principal** (la que creó la familia): solo ella invita y quita adultos y parientes, cambia su parentesco y puede ceder el papel a otro adulto completo. A un pariente se le prohíbe **toda** ruta de la API que no esté en una lista cerrada (`lib/relative-gate.ts`); una prueba recorre todas las rutas registradas y comprueba que cada una devuelve 403.

**Moneda (I20).** Cada familia elige € (EUR) o $ (USD) al crearse y puede cambiarla en Ajustes. Solo cambia el símbolo y el formato (`6,00 €` / `$6.00`); no convierte importes. El formato está centralizado (`server/src/lib/currency.ts` y `web/src/lib/format.ts`) y se aplica a la app, los avisos y correos, la descarga de datos y los textos de las metas.

Los datos de una familia nunca son visibles ni modificables desde otra: todas las consultas filtran por `family_id` y hay pruebas automáticas de aislamiento.

## 3. Autenticación

- Adultos: usuario y contraseña (8 caracteres como mínimo). Hijos: usuario y PIN (4 como mínimo) creados por un adulto, sin email.
- Sesión con token opaco aleatorio de 256 bits, guardado como hash SHA-256 en la base de datos, en una cookie `httpOnly` `SameSite=Lax` (`Secure` con HTTPS). Caduca a los 30 días (configurable).
- Contraseñas con scrypt (N=16384, sal aleatoria) y comparación en tiempo constante, también cuando el usuario no existe.
- Límites: 10 intentos por minuto e IP, y **bloqueo de la cuenta 15 minutos tras 5 fallos** aunque cambie la IP. Si un adulto cambia el PIN, la cuenta se desbloquea.
- Cambiar la contraseña o desactivar una cuenta cierra sus sesiones.
- Protección CSRF: toda mutación exige la cabecera `X-Mesada: 1`, que un sitio ajeno no puede enviar sin CORS.

## 4. Tareas

- **Campos:** título, descripción, icono (emoji), dificultad (fácil, media o difícil, que sugiere 10/20/40 puntos editables), puntos, recurrencia, fechas de inicio y fin, hora límite opcional, asignados, modo de reparto, «necesita validación» y «pedir foto».
- **Recurrencia:**
  - *Una vez*: en la fecha indicada.
  - *Diaria*: todos los días o solo los días de la semana elegidos.
  - *Semanal*: los días de la semana elegidos (al menos uno).
  - *Mensual*: un día del mes. Si el mes es más corto, el último día (31 → 28/30).
- **Reparto:**
  - *Individual*: una ocurrencia por cada asignado.
  - *Compartida*: una sola ocurrencia, y la primera persona que la marca se lleva los puntos (protegido con bloqueo de fila).
  - *Por turnos*: rotación determinista en el orden elegido, según el número de ocurrencias previas.
- **Ocurrencias:** se materializan de forma idempotente (índice único por tarea, fecha y persona) en una ventana de −7 a +14 días, al consultar y cada 15 minutos. Las pendientes de días pasados pasan a **vencidas**. Un hijo no puede marcar una vencida, pero un adulto sí puede darla por hecha.
- **Estados:** pendiente → enviada (si necesita validación) → aprobada / necesita repaso (rechazada, con nota) → reenviada. Si no necesita validación, se aprueba al marcarla.
- **Editar una tarea** regenera solo las ocurrencias futuras pendientes y conserva el historial. Archivar elimina las futuras pendientes.
- **Foto de evidencia:** JPG, PNG o WebP de hasta 6 MB, guardada fuera de la carpeta pública con permisos 600 y servida solo a los adultos de la familia o a quien la subió.

## 5. Puntos, mesada y recompensas

Tres magnitudes separadas, cada una con su libro de movimientos de solo inserción (inmutable también en la base de datos mediante triggers):

1. **Puntos** (`points_ledger`): tareas (+), extras (+), ajustes (±), canjes (−), devoluciones (+) y conversiones (−).
2. **Dinero** (`money_ledger`, cuenta `available` o `savings`): conversiones (+), pagos (−), ajustes (±) y traspasos a las metas.
3. **Pagos reales** (`payments`): importe, forma de pago (efectivo, Bizum, transferencia u otra), quién pagó y nota. No hay pasarela: se registra lo que se entrega.

- **Equivalencia** configurable por familia: `X puntos = Y €` (por defecto 100 pts = 5 €). En el cierre y el canje manual se redondea hacia abajo al céntimo. En los gastos compartidos, el abono de puntos se redondea a favor del hijo.
- **Puntos = dinero al momento (D84):** cada punto que gana un hijo pasa a dinero en el mismo instante (asiento `conversion`), así que hay **un solo saldo**. Si hay **tope por periodo** (semana o mes), lo que lo supera se queda en puntos «guardados» y pasa solo al periodo siguiente. Los puntos negativos (un ajuste, por ejemplo) bajan el dinero. No hay cierre, canje, adelanto ni retiros pedidos por el hijo: el dinero se pide en persona. Las familias anteriores con `points_instant = false` conservan el modelo de cierres (D79).
- **Dar o descontar dinero (D84):** un solo botón del adulto con tres motivos: «Le doy dinero» (pago, puede dejar el saldo en negativo), «Pagué algo por él» (gasto compartido) y «Corrección» (suma o resta con motivo, también hasta negativo). Un saldo negativo se muestra como «debe» y se descuenta de lo que gane después.
- **Canjes:** el hijo pide una recompensa, los puntos se reservan al momento (no puede gastar dos veces) y, si se rechaza, se devuelven. Estados: pedida → aprobada → entregada, o rechazada.
- **Metas:** el ahorro va siempre a metas; la antigua hucha pasó a una meta «Ahorro» (migración 028). Para sacar dinero de una meta hace falta un adulto.
- **Gastos compartidos:** un adulto registra el motivo y el precio en Mesada y elige la aportación familiar en dinero o en porcentaje. La fracción de céntimo del reparto la cubre la familia. La parte del hijo se aplica primero al saldo disponible. En el modelo anterior, si el canje está habilitado, se convierten los puntos necesarios hasta el tope de la familia. Si sobra dinero al convertir el último punto entero, se abona al saldo del hijo. Lo que falte queda como saldo negativo. Antes de confirmar, el adulto ve el desglose que aparecerá en el aviso y en el extracto del hijo.
- **Meta de ahorro visible (I19):** la tarjeta «¿Para qué ahorras?» de Hoy invita a crear una meta. El hijo la **propone** (nombre, precio, emoji o foto); un adulto la aprueba, ajusta nombre o precio, o la rechaza con un motivo obligatorio; aparece en Validar y avisa. Con meta activa se ve la barra y «Te faltan X semanas» (media de lo ganado en las últimas 4 semanas; sin datos, no se muestra). **Ahorro automático:** % de lo que gana que va solo a la meta (lo pide el hijo y lo aprueba un adulto; entre todas las metas, 100 % como mucho). **Aporte de los padres:** regla «X por cada Y ahorrados, hasta un tope» y aportes puntuales (también de parientes). Todo va en el libro de dinero con asientos propios (`goal_auto`, `goal_match`, `goal_gift`) y se anula con un asiento contrario (`goal_reversal`), nunca editando. La foto de una meta no caduca mientras la meta esté abierta.
- **Idempotencia:** pagos, ajustes y traspasos aceptan la cabecera `Idempotency-Key`. La interfaz genera una por formulario, de modo que un doble toque o un reintento por red no duplica. Las aprobaciones y los canjes son idempotentes por diseño (clave `task:<id>`, `refund:<id>`).
- **Concurrencia:** las operaciones de saldo bloquean la fila del usuario (`SELECT … FOR UPDATE`). Hay pruebas de aprobaciones y canjes simultáneos.
- **Potencial del periodo:** «Si lo haces todo, esta semana puedes ganar X €», junto con lo ganado, lo que espera validación y lo perdido.

### Tiempo de pantalla (I21)

- **Dos baterías (D98).** «Hoy» (azul): los minutos gratis del día, que se cargan a las 00:00 de cada día de pantalla; «Extra» (dorado): minutos ganados hoy con tareas. Nada se acumula: todo se pierde a medianoche. Se gastan primero los minutos de hoy.
- **Temporizador.** Un solo botón, «Usar pantalla» (15/30/60 min o a medida), enciende una cuenta atrás grande guardada en el servidor (inicio, fin previsto, quién la encendió y quién la paró). Al parar se descuenta lo usado de verdad; al acabarse, lo previsto. Si la familia lo exige, antes lo aprueba un adulto. Un adulto puede encender, parar y ampliar el temporizador de un hijo. Los padres reciben aviso (solo en la app) cuando el hijo empieza o para.
- **Días de uso.** El plan indica los minutos por día, los días permitidos (L–D) y, si se quiere, minutos distintos según el día. Fuera de ellos el botón no arranca y explica por qué.
- **Fin del tiempo.** Aviso a los 5 min y, al llegar a 0, alarma en la app del hijo (sonido, vibración y pantalla «Se acabó el tiempo») y aviso al hijo y a los padres (app y WhatsApp por defecto). Un proceso del servidor cierra las sesiones vencidas aunque nadie tenga la app abierta. Lo que se pasa del tiempo se descuenta de los minutos de mañana.
- **Descansos de pantalla** (no se llaman «castigos»). Reservar días o una franja horaria sin pantalla con motivo y fin, visible en las dos apps, con un reto opcional (texto y foto si se pide): el hijo lo cumple, un adulto lo valida y el bloqueo se levanta o se acorta.
- **Primero las tareas** (D77). Un descanso sin fecha de fin que dura hasta que el hijo hace entre 1 y 8 tareas, elegidas o escritas al momento (0 puntos por defecto). El hijo ve la lista con lo hecho, lo que espera a un adulto y lo que falta; al cumplirlas se abre solo con el aviso «¡Pantallas libres!». Uno abierto por hijo, con «Repetir el anterior».
- **Descontar minutos y pedir tiempo extra.** Un adulto puede usar «Descontar minutos» para registrar tiempo de pantalla y descontarlo al instante, sin temporizador. El hijo puede usar «Pedir tiempo extra» y el descuento se aplica tras la aprobación. Lo que no cubra el saldo se cobra con puntos, dinero o como deuda para mañana (por defecto 15 min = 10 puntos o 0,25, configurable en Ajustes de pantalla).
- **Historial** de sesiones (quién, cuándo, cuánto y cómo se pagó) para padres e hijo; «+N min» en cada tarea que da minutos.

## 6. Gamificación

- **Niveles** según los puntos ganados de por vida: el nivel *n* requiere 25·(n−1)² puntos. Títulos: Novato, Aprendiz, Colaborador, Constante, Fiable, Experto, Crack, Maestro, Referente y Leyenda.
- **Racha:** días seguidos con al menos una tarea hecha. Los días sin tareas asignadas son neutros y hoy solo suma cuando ya hay algo hecho.
- **Chapas (D76):** sustituyen a las insignias. Familias con grados bronce, plata y oro: constancia (10/50/100 tareas), racha (3/7/30 días), puntualidad (5/15/40 a tiempo seguidas), semana perfecta (1/4/12), a la primera (10/30/75), objetivo semanal (1/4/12 semanas) y ahorro (10/50/100); más «Primera tarea» y «Primera recompensa». Los adultos pueden poner premio a cada chapa (puntos, minutos de pantalla, algo a cumplir o una recompensa) y crear chapas propias sobre una tarea («10 salidas a tiempo seguidas = juego F27»). Desmarcar la tarea que la dio retira la chapa y su premio.
- **Reto de la semana (D76):** lo eligen los adultos (días con todo a tiempo, racha, tareas a la primera, semana perfecta u objetivo semanal), con premio opcional y la opción de repetirlo cada semana. Cada hijo juega contra la meta y pueden ganar los dos. Se cierra el domingo; quien no tiene tareas que cuenten no participa. Con la clasificación activada, los hijos ven el progreso del hermano y una vitrina con sus chapas y retos ganados.
- **Objetivo semanal** por hijo, mostrado en el anillo de la semana.
- **Clasificación familiar** semanal, **desactivable** por la familia.
- **Celebración discreta** al completar (el check se rellena y los puntos suben), desactivable y respetando `prefers-reduced-motion`.

## 7. Panel parental y estadísticas

- Tres cifras: por validar, € ganados esta semana y pendiente de pagar.
- Tarjeta por hijo: anillo semanal, racha, progreso de hoy, saldo (o «debe») y ahorros.
- Validación rápida (aprobar o devolver con nota, ajustar puntos, ver foto) y recompensas pedidas.
- Tareas de hoy de toda la familia y actividad reciente.
- Estadísticas: barras por semana (8) o mes (6) y por hijo, más una tabla con los totales (ganado, convertido, pagado y racha).
- Historial completo e inmutable de acciones (auditoría).

## 8. Notificaciones (módulo común multicanal)

- **Canales:** en la aplicación (campana, siempre), **correo** (Resend por API con idempotencia, como firmador; o cualquier relé SMTP) y **WhatsApp** (Evolution API, con una instancia propia de Mesada en el servidor compartido). *Pendiente:* Web Push.
- **Eventos (12 + los de pantalla de I21):** nueva tarea asignada, recordatorio diario, tarea a punto de vencer, tarea enviada para validar (adultos), aprobada (con puntos), devuelta para repasar, ajuste de puntos, recompensa pedida (adultos), recompensa decidida, cierre de mesada, pago registrado, chapa o reto conseguido y premio de chapa por cumplir (adultos). Además, **premios y promociones especiales** (D78): los hijos reciben un aviso cuando un adulto pone o cambia el premio de una chapa, pone el reto de la semana o activa una promoción de tarea, y cuando manda un anuncio especial desde Premios, que ven arriba en Hoy hasta que caduca o pulsan «Entendido». Cada evento tiene canales por defecto, pensados para ahorrar el cupo de correo: lo frecuente va por WhatsApp y el correo se reserva para lo importante.
- **Preferencias:** por persona, evento y canal. **Solo los adultos** las cambian: las suyas y las de los hijos, nunca las de otro adulto. Los hijos las ven en solo lectura. Datos de contacto (correo de los adultos, teléfono y consentimiento de WhatsApp) gestionados por un adulto.
- **Reglas de protección:** WhatsApp solo con teléfono, consentimiento registrado y **13 años como mínimo** (condiciones de WhatsApp en la UE). Con solo el año de nacimiento se toma la edad mínima posible, y sin año no hay WhatsApp. El correo solo se usa para adultos.
- **Recordatorios configurables por familia:** hora del recordatorio diario, aviso X minutos antes de la hora límite y **horario de silencio** (lo que se genere durante el silencio espera a que termine, salvo los correos críticos).
- **Sin duplicados:** cada aviso tiene una clave única por canal (`reminder:<hijo>:<fecha>`, `duesoon:<ocurrencia>:<hijo>`, `approved:<ocurrencia>`…). La base de datos impide repetirlo aunque el programador corra varias veces o haya varias instancias.
- **Outbox transaccional:** el aviso se encola en la misma transacción que la acción. Si la acción falla (por ejemplo, una aprobación duplicada), no sale nada.
- **Envío:** un worker procesa la cola cada 30 s con `FOR UPDATE SKIP LOCKED`. Los fallos temporales se reintentan con espera creciente (hasta 5 intentos). Un resultado **incierto** (tiempo agotado tras enviar) no se reintenta, para no duplicar; queda marcado. Topes de la instalación: 100 correos al mes y 40 WhatsApp al día (configurables), con 4 s como mínimo entre WhatsApp.
- **Modo simulado por defecto** (`NOTIFY_REAL_SEND=false`): los avisos se registran y se ven en «Últimos envíos», pero no salen. Las pruebas usan siempre proveedores simulados.
- **Recuperar la contraseña** (adultos con correo): enlace de un solo uso, válido 30 minutos. La respuesta es la misma exista o no la cuenta, y cambiarla cierra todas las sesiones. Los hijos recuperan el PIN a través de un adulto.
- **Invitar a otro adulto o pariente por correo** (solo la cuenta principal): nombre, parentesco, correo y teléfono (opcional); enlace válido 7 días y de un solo uso, con el que crea su usuario y su contraseña y queda dentro de la familia con ese parentesco. Después cambia su nombre, correo y teléfono en Mi perfil.

## 9. Experiencia de usuario

- En español de España, € con `Intl.NumberFormat('es-ES')` y fechas con `Intl.DateTimeFormat`.
- Responsive y pensada primero para móvil: barra inferior en el teléfono y raíl lateral en escritorio. Modo claro y oscuro sin parpadeo.
- PWA instalable: manifest, iconos (también *maskable*) y un service worker que precachea la interfaz y **nunca cachea la API**, para que los saldos vengan siempre del servidor.
- Accesibilidad: foco visible, enlace «Saltar al contenido», etiquetas en todos los controles, `aria-live` en los avisos, objetivos táctiles de 44 px como mínimo y tipografía Atkinson Hyperlegible.

## 10. Datos de demostración

`npm run seed` (en `server/`) crea la Familia García con Ana y Carlos (`demo-mesada`), Lucía (PIN `1414`) y Hugo (PIN `1111`), 9 tareas, 5 recompensas y 3 semanas de historial.
