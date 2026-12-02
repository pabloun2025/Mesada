# «Primero las tareas» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un adulto pone a un hijo un descanso de pantalla «hasta que hagas estas tareas», que se termina solo al cumplirlas.

**Architecture:** Nuevo `kind = 'tasks'` en `screen_blocks` con su tabla `screen_block_tasks`. El progreso se calcula al leer (`listBlocks`) a partir de las ocurrencias. Hay un único punto, `settleTaskBlocks(db, userId)`, que termina los descansos cumplidos; se llama en `accessFor`/`screenState` y tras completar, revisar, desmarcar u «No aplica».

**Tech Stack:** Fastify 5, pg, zod, vitest (`mesada_test`); React, TanStack Query, Tailwind; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-02-primero-las-tareas-design.md`

## Global Constraints

- En la interfaz no aparecen «bloqueo» ni «castigo» (D72). El nombre es «Primero las tareas» y el aviso final «🔓 ¡Pantallas libres!».
- Como mucho 8 tareas por descanso y un solo descanso `tasks` abierto por hijo.
- Las tareas escritas al momento son puntuales, de hoy, sin hora límite, con 0 puntos por defecto (0–1000) y asignadas solo a ese hijo.
- Solo adultos completos. Los parientes no tienen acceso (no añadir a `relative-gate.ts`).
- Comentarios en español, breves, que expliquen el porqué.

## Review Focus

1. Una tarea del descanso se archiva o borra: deja de pedirse, y si no queda ninguna, el descanso se termina (prueba en la tarea 1).
2. Rechazar o desmarcar antes del cierre: el descanso sigue cerrado (tarea 1).
3. Dos adultos crean a la vez: el índice único parcial devuelve 409 `already_open` (tarea 1).
4. El hijo está usando la pantalla al crearlo: se para y se cobra lo usado (tarea 1).
5. «No aplica» en una tarea del descanso cuenta como hecha (tarea 1).

---

### Task 1: Servidor

**Files:**
- Create: `server/migrations/025_screen_block_tasks.sql`
- Modify: `server/src/lib/screen-sessions.ts` (`BlockRow`, `blockLabel`, `listBlocks`, `accessFor`, `canStart`, `NewBlock`, `createBlock`, nueva `settleTaskBlocks`)
- Modify: `server/src/routes/screen-sessions.ts:125` (esquema de `POST /api/screen/blocks`)
- Modify: `server/src/lib/task-actions.ts` (`completeInstance`, `reviewInstance`, `unmarkInstance`) y `server/src/lib/skip.ts`: llamar a `settleTaskBlocks` dentro de su transacción
- Modify: `server/src/lib/notify/events.ts` (si `screen_block` no cubre los textos, añadir el evento `screen_free`, 🔓, en la app y WhatsApp por defecto)
- Modify: `server/src/lib/privacy.ts` (exportar `screen_block_tasks` junto a `screen_blocks`; el borrado va en cascada)
- Test: `server/test/screen-tasks.test.ts`

**Interfaces:**
- Produces:
  - Rutas:
    - `POST /api/screen/blocks` con `{ userId, kind: 'tasks', reason?: string, taskIds?: uuid[], newTasks?: {title: string (1–80), points?: int 0–1000}[] }`. Responde `{ id, label }`; 409 `{code:'already_open'}`; 400 si no hay tareas o hay más de 8.
    - `GET /api/screen/blocks/last-tasks/:userId` responde `{ taskIds: uuid[] }` (las tareas aún activas del último descanso `tasks`, para «Repetir el anterior»).
  - En `listBlocks`, cada bloque `tasks` lleva:
    - `kind: 'tasks'`, `ends_on: null`, `label: 'Primero las tareas'`, `blocked_now: true` mientras esté activo;
    - `tasks: { id, title, state: 'done'|'waiting'|'todo' }[]`, `missing: number`.
  - `canStart` responde con `code: 'tasks'` y `reason: 'Primero las tareas: te faltan N.'`.
  - `settleTaskBlocks(db: Db, userId: string, actorId?: string | null): Promise<number>` (cuántos ha terminado).

- [ ] **Step 1: Escribir las pruebas que fallan**, en `server/test/screen-tasks.test.ts`, con el estilo de `badges.test.ts` (`createFamily`, `F.mama`, `F.luciaC`, `F.ids`):
  - `crear con una tarea existente y otra nueva: el hijo no puede empezar (409 tasks)`: `POST /api/screen/sessions` del hijo da 409 y `code === 'tasks'`. La tarea nueva existe con 0 puntos y `due_time` nulo.
  - `marcar una tarea sin aprobación la cuenta; con aprobación queda en waiting hasta aprobarla`.
  - `al cumplir todas se termina solo y avisa`: `status = 'lifted'`, `lifted_by` nulo. El hijo recibe un aviso con «Pantallas libres» y la madre otro con el nombre del hijo.
  - `rechazar antes del cierre: sigue cerrado`.
  - `No aplica cuenta como hecha`.
  - `archivar la única tarea termina el descanso`.
  - `sesión en marcha: se para con end_reason blocked`.
  - `segundo descanso de tareas abierto: 409 already_open`.
  - `más de 8 tareas o ninguna: 400`.
  - `el hijo no puede crearlo (403)`.
  - `last-tasks devuelve las del último`.
  - `la descarga de datos incluye screen_block_tasks`.

- [ ] **Step 2: Ejecutar** `cd server && npx vitest run test/screen-tasks.test.ts`. Esperado: FALLA.

- [ ] **Step 3: Escribir la migración 025** (idempotente):
  - CHECK de `kind`: `IN ('days','window','tasks')`.
  - `ends_on` admite nulo, con el CHECK `(kind = 'tasks') = (ends_on IS NULL)`.
  - Rehacer el CHECK de franja/días para admitir `tasks` sin franja.
  - Cambiar `CHECK (ends_on >= starts_on)` por `ends_on IS NULL OR ends_on >= starts_on`.
  - Índice único parcial `screen_blocks_tasks_open ON screen_blocks(user_id) WHERE kind = 'tasks' AND status = 'active'`.
  - Tabla `screen_block_tasks(block_id uuid REFERENCES screen_blocks ON DELETE CASCADE, task_id uuid REFERENCES tasks ON DELETE CASCADE, position smallint, PRIMARY KEY(block_id, task_id))`.

- [ ] **Step 4: Escribir la lógica.**
  - **Cuándo cuenta una tarea:** hay una ocurrencia de esa tarea para el hijo, con `due_date >= starts_on`, que cumple una de estas: `status = 'approved'`; `status = 'skipped'`; o `status = 'submitted'` y la tarea no pide aprobación (`requires_approval = false`). Si hay una `submitted` y la tarea pide aprobación, el estado es `waiting`.
  - **Tareas que se ignoran:** las archivadas o borradas (`tasks.archived_at` o la columna equivalente que exista).
  - **`settleTaskBlocks`:** termina los activos con `missing = 0` o sin tareas vigentes, y avisa con `dedupeKey: screen-free:${id}`.
  - **`createBlock`:** con `kind = 'tasks'`, crea las tareas nuevas reutilizando la función de alta de tareas de `routes/tasks.ts` / `lib`. Si no está exportada, extraerla sin cambiar su comportamiento. Comprueba que las `taskIds` son de la familia y están asignadas al hijo. Reutiliza la parada de la sesión en marcha. `reason` por defecto: `'Primero las tareas'`.

- [ ] **Step 5: Ejecutar** `npx vitest run test/screen-tasks.test.ts`. Esperado: PASA. Después, `npm run typecheck`.

- [ ] **Step 6: Commit** con `feat(pantalla): descanso «Primero las tareas» en el servidor`.

### Task 2: Web y E2E

**Files:**
- Modify: `web/src/components/ScreenSheets.tsx` (`BlockSheet`: tercer tipo «Primero las tareas»)
- Modify: `web/src/components/ScreenParts.tsx` (tarjeta del descanso: lista con ✅ / ⏳ «esperando a {adulto}» / ⬜ y «Te faltan N para jugar»)
- Modify: la vista del hijo «Mi pantalla» y el botón «Usar pantalla» (texto del 409 `tasks`) y `ChildToday` (aviso corto con enlace a /pantalla si hay uno activo)
- Modify: `web/src/pages/ParentDashboard.tsx` (línea «Lucía: primero las tareas (1 de 3)»)
- Test: `e2e/tests/` (nuevo `primero-tareas.spec.ts`)

**Interfaces:**
- Consumes: las rutas y la forma de `listBlocks` de la tarea 1.

- [ ] **Step 1: Escribir la prueba E2E que falla** `el adulto pone «Primero las tareas» y se abre al aprobar`:
  1. El adulto abre la hoja del descanso, elige «Primero las tareas», marca una tarea existente y escribe «Recoger los legos».
  2. El hijo ve «Te faltan 2 para jugar» y el botón «Usar pantalla» desactivado.
  3. El hijo marca las dos y el adulto aprueba en Validar.
  4. El hijo ve «Pantallas libres» y el botón activo.

- [ ] **Step 2: Ejecutar** `cd e2e && npx playwright test primero-tareas --trace off`. Esperado: FALLA.

- [ ] **Step 3: Implementar la interfaz.**
  - Selector de tareas: las de hoy del hijo primero y luego el resto activas asignadas a él, como casillas.
  - Filas para escribir tareas nuevas: título y puntos, 0 por defecto, «+ Añadir otra».
  - Botón «Repetir el anterior», solo si `last-tasks` devuelve algo.
  - Mensaje de 0 tareas y tope de 8.
  - Accesible: `fieldset` con `legend`, objetivos de 44 px. Se revisa a 375 px y en modo oscuro.

- [ ] **Step 4: Ejecutar** la prueba nueva y la suite E2E completa, y después `git checkout -- docs/capturas`. Esperado: todo pasa.

- [ ] **Step 5: Commit** con `feat(pantalla): «Primero las tareas» en la web`.

### Task 3: Documentación, manual y publicación

**Files:**
- Modify: `docs/decisiones.md` (D77), `docs/especificacion-funcional.md` (descansos), `docs/pendientes.md`, `docs/legal/privacidad.md` solo si la exportación cambia el texto (en ese caso, `npm run legal`)
- Regenerar: capturas y PDF del manual (`e2e/media/capturas-manual.mjs`, `pdf.mjs`)

- [ ] **Step 1:** Escribir D77 con las decisiones del documento de diseño.
- [ ] **Step 2:** Ejecutar la suite completa del servidor (`npm test`, una sola a la vez), `npm run typecheck`, `cd web && npm run build` y E2E. Esperado: todo pasa.
- [ ] **Step 3:** `cd web && npm run build`, después `node media/capturas-manual.mjs` y `node media/pdf.mjs`.
- [ ] **Step 4:** Commit, push, PR, merge, despliegue y comprobación de `/api/health`, según el flujo de publicación.
