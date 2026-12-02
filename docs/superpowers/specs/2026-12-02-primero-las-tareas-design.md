# «Primero las tareas»: pantalla cerrada hasta hacer unas tareas

Fecha: 02/12/2026 · Proyecto 1 de 6 de la tanda pedida el 02/12 (ver «Fuera de este documento»).

## Por qué

En casa la pantalla se controla con el temporizador de la app (no hay bloqueo físico, p. ej. la PlayStation). Los padres quieren poder decir, cuando haga falta, «no hay pantalla hasta que recojas la habitación, hagas la cama y saques la basura», y que la app lo haga cumplir: el botón «Usar pantalla» no funciona hasta que esas tareas están hechas, y se abre solo al terminar.

## Objetivos

- Un adulto pone, para un hijo, un descanso «hasta que hagas estas tareas».
- El hijo ve qué le falta y cómo se va tachando; al cumplir se abre solo, con aviso.
- Se pone y se quita según las circunstancias, en pocos toques.

## No objetivos

- No bloquea aparatos de verdad (una web no puede, ver D67): cierra el temporizador de la app.
- No es un horario: los días y topes permitidos (D66) siguen aparte y sin cambios.
- No se repite solo cada día (decisión del dueño: es de un solo uso).

## Antiobjetivos

- Que el hijo no pueda abrirlo nunca (una tarea que ya no existe o caducó y deja el candado para siempre).
- Hablar de «castigo» o «bloqueo» en la interfaz (D72).
- Que un rechazo o un desmarcado deje la pantalla abierta.

## Decisiones del dueño (02/12)

1. **Cuándo cuenta una tarea:** según la propia tarea. Si pide aprobación, cuenta al aprobarla; si no, al marcarla.
2. **De un solo uso:** al cumplir todas, el descanso se termina del todo. Para volver a ponerlo, «Repetir el anterior» en un toque.
3. **Tareas:** se eligen entre las que el hijo ya tiene, o se escriben al momento. Las escritas al momento se crean como tarea puntual de ese hijo, con **0 puntos por defecto** (el adulto puede ponerle puntos).
4. **Por hijo.**
5. **Si está usando la pantalla** al ponerlo: se para ya y se cobra lo usado (igual que los descansos).
6. **Terminar a mano:** el adulto puede abrirlo cuando quiera («Terminar ya», p. ej. cumpleaños), con aviso al hijo.
7. **Nombre:** «Primero las tareas». Al cumplir: «🔓 ¡Pantallas libres!».

## Enfoques considerados

- **Nuevo tipo de descanso (elegido).** `screen_blocks.kind = 'tasks'`. Reutiliza: parar la sesión al crearlo, `accessFor`/`canStart`, avisos, vista en las dos apps, «Terminar ya» y el historial. Menos código y menos riesgo.
- Módulo aparte: más libertad, pero duplica las reglas de parar la pantalla y los avisos, y hay dos sitios que mirar.
- Ampliar el reto del descanso: lo más corto, pero el descanso seguiría necesitando fecha de fin y no se abriría solo.

## Cómo funciona

### Datos (migración 025)

- `screen_blocks.kind` admite `'tasks'`. Para este tipo `ends_on` es nulo (no tiene fecha de fin) y no hay franja ni reto; el CHECK se amplía.
- Solo **uno abierto por hijo** de este tipo (índice único parcial); para cambiarlo se termina y se pone otro (decisión mía: evita dos listas a la vez).
- Las tareas escritas al momento son puntuales con fecha de hoy y sin hora límite, para que no caduquen antes de tiempo (decisión mía).
- Nueva tabla `screen_block_tasks(block_id, task_id, position)`, con PK `(block_id, task_id)`, entre 1 y 8 tareas. Se guarda la **tarea**, no una ocurrencia concreta.

### Cuándo se da por hecha una tarea

Una tarea del descanso está hecha si hay una ocurrencia de esa tarea **asignada al hijo**, con fecha a partir del día en que se puso el descanso, que:

- esté `approved`; o
- esté `submitted` y la tarea **no** pida aprobación; o
- esté en «No aplica» (`skipped`): el padre ha dicho que hoy no toca, así que no puede dejar el candado cerrado.

Si se rechaza, se devuelve o se desmarca, deja de contar. Se comprueba **al leer el estado y al intentar empezar**: no hace falta guardar nada más y nunca queda desfasado.

### Cuándo se termina

- **Al cumplir todas:** en el mismo momento en que se aprueba o marca la última, o cuando la siguiente lectura lo detecta, el descanso pasa a `lifted` con `lifted_by` nulo. Avisos: al hijo «🔓 ¡Pantallas libres! Ya has hecho todo.», a los adultos «Lucía ha terminado sus tareas: pantallas libres».
  - Se cierra de verdad (no se vuelve a abrir aunque luego rechaces una). Antiobjetivo 3: si el adulto rechaza **antes** de que se cierre, sigue cerrado.
- **«Terminar ya»** del adulto: igual que hoy.
- **Salvaguarda:** si una tarea del descanso se archiva o se borra, deja de pedirse; si no queda ninguna, el descanso se termina solo.

### Interfaz

- **Adulto, en la pantalla de descansos:** nuevo tipo «Primero las tareas». Marcas tareas del hijo (las de hoy primero) y/o escribes nuevas (título y puntos, 0 por defecto); motivo opcional. Botón «Repetir el anterior» si ya hubo uno.
- **Hijo, en «Mi pantalla» y en Hoy:**

```
🔒 Primero las tareas
Te faltan 2 para jugar:
  ✅ Hacer la cama
  ⬜ Recoger la habitación
  ⏳ Sacar la basura (esperando a mamá)
[ Usar pantalla ]  (desactivado)
```

  El botón desactivado dice «Primero las tareas: te faltan 2». `canStart` responde 409 con el código `tasks`.
- **Panel del adulto:** «Lucía: primero las tareas (1 de 3)».

### Reglas que se mantienen

- Un adulto que enciende el temporizador o da minutos también respeta los descansos (D66).
- La descarga de datos y el borrado del hijo incluyen la nueva tabla (`privacy.ts`).
- El pariente no tiene estas rutas (`relative-gate.ts`).
- Avisos con el catálogo de `events.ts`: emoticono 🔒 al ponerlo y 🔓 al terminar. Por defecto, en la app y WhatsApp como los descansos.

## Lo que decide quien lo construya

- Nombres exactos de rutas y componentes. La propuesta es ampliar `POST /api/screen/blocks` con `kind: 'tasks'`, `taskIds` y `newTasks`.
- Cómo se muestran las tareas escritas al momento en la lista normal de Tareas. Propuesta: como tarea puntual normal.
- Orden visual de la lista.

## Pruebas mínimas

- Servidor: crear el descanso para la sesión en marcha; 409 `tasks`; se termina con aprobada, con marcada sin aprobación y con «No aplica»; un rechazo antes del cierre no lo abre; tarea archivada; un hijo no puede crearlo; un pariente tampoco.
- E2E: el adulto lo pone y el hijo ve el candado; el hijo marca, el adulto aprueba y se abren las pantallas.

## Fuera de este documento (siguientes proyectos, en este orden)

2. Avisos de premios y promociones de los padres a los hijos.
3. Mejoras cortas: confirmación propia con deshacer, cierre automático, CSV, no convertir puntos, plantillas de tareas.
4. Turnos según quién la hizo la última vez y tareas «cada X días».
5. Especificación v1.0: categorías, «cancelada», mesada fija o mixta, quincenal, tasa por hijo, calendario.
6. Avisos push en el móvil.
