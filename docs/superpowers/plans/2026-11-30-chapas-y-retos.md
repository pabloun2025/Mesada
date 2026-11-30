# Chapas y retos · plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que las insignias sueltas pasen a ser chapas con grados (bronce, plata y oro), cada grado con un premio que pone el adulto, y añadir un reto de la semana compartido entre hermanos.

**Architecture:**
- **Catálogo de chapas:** sale de `server/src/lib/gamification.ts`, a partir de unas estadísticas por hijo.
- **Premios:** se reutilizan los `bonus_grants`. Así Validar, «Hoy» del hijo y la entrega de premios funcionan sin cambios. Cada concesión lleva `source` (`task`, `badge` o `challenge`).
- **Reto semanal:**
  - vive en `server/src/lib/challenges.ts`;
  - el progreso se calcula al vuelo;
  - el reto se cierra en `tick()`, de forma idempotente.

**Tech Stack:** Fastify 5, pg, vitest (`server/test`, base `mesada_test`); React 19, TanStack Query y Tailwind 4 (`web/`); Playwright (`e2e/`).

**Spec:** `docs/superpowers/specs/2026-11-30-chapas-y-retos-design.md`

## Global Constraints

- **Vocabulario:** en la interfaz solo «chapa». Ni «insignia» ni «pin».
- **Grados:** «Bronce», «Plata» y «Oro».
- **Hermanos:** se usa el nombre del hermano, nunca «tu hermano».
- **Lo que falta, contado:** «Te faltan 3 tareas a tiempo para la de plata.»
- **Sin raya (—) en la interfaz nueva.** Para un dato que falta, «sin dato».
- **Sin premio no se escribe nada de premio,** ni en la chapa ni en el aviso.
- **Avisos** (D74, con emoticono). Copia exacta:
  - «🏅 Chapa de {grado} en {chapa}. Premio: {premio}.»
  - Sin premio: «🏅 Chapa de {grado} en {chapa}.»
  - Reto ganado: «🏆 Has ganado el reto de la semana: {reto}. Premio: {premio}.»
  - Reto no conseguido: «Esta semana llegaste a {n} de {meta} {unidad}. El lunes empieza un reto nuevo.» No se nombra al hermano.
  - Chapa retirada: «Se ha retirado la chapa de {grado} en {chapa} porque se desmarcó la tarea «{tarea}».»
- **Claves que se conservan:** `first_task`, `tasks_10/50/100`, `streak_3/7/30`, `weekly_goal`, `first_reward`, `saver`. Ninguna se renombra ni se borra.
- **Umbrales:**
  - Puntualidad 5, 15 y 40.
  - Semana perfecta 1, 4 y 12.
  - A la primera 10, 30 y 75.
  - Objetivo semanal 1, 4 y 12.
  - Ahorrador 10, 50 y 100 € (1000, 5000 y 10000 céntimos).
- **D55:** solo se retiran las chapas que dependen de tareas, y solo si ya no se cumplen.
- **Proporción, no volumen:** ningún reto puede depender del total de tareas o de puntos.
- **Datos:** nada de datos personales en registros. Migración nueva, `server/migrations/024_badges_challenges.sql`.

## Dirección visual (skill unslop, `.claude/skills/unslop`)

Auditoría de la pantalla actual (`ChildProgress.tsx`): poca *slop*, así que es una pasada de pulido. Se conservan la marca, el color índigo y las tipografías.

Señales que hay que quitar en las pantallas que toca este plan:
- emoticonos como icono de cada insignia (`b.icon`);
- «¡Conseguido!» con exclamación;
- «—» cuando falta el objetivo;
- «pts» abreviado y «9/20»;
- pesos 800 en todas las cifras (`font-extrabold`);
- la insignia bloqueada como copia en gris al 45 %, sin decir qué falta.

Dirección:
- **Producto:** la app de la familia para tareas, puntos y paga, para hijos de 12 y 15 años y sus padres.
- **Carácter:** justo, claro, con un punto de juego.
- **Mundo:** el fajín de los scouts y el corcho del cuarto, con chapas de metal esmaltado prendidas.
- **Momento:** las chapas. Son lo único con color rico de la pantalla: metal con brillo suave, esmalte del color de la familia y el borde del grado. Se dibujan en código (SVG), sin imágenes generadas. Todo lo demás queda sobrio: superficies de la app, un acento índigo y texto en tres niveles.
- **Firma:** el borde dentado (como el de una chapa de botella) que solo lleva una chapa ganada. Se usa solo en las chapas: ni en botones ni en tarjetas.

Reglas para las Tareas 4 y 5:
- **Sin emoticonos en la interfaz.** Los iconos son de lucide, de 18 px con trazo de 1,5, del color del texto. Los avisos (D74) conservan 🏅 y 🏆: van fuera de la interfaz.
- **Pesos 400, 500 y 600 como máximo** en todo lo nuevo. La jerarquía sale del tamaño y del color. Cifras con `tabular-nums`.
- **Sin punto final** en títulos, etiquetas, botones y pies cortos («Te faltan 3 tareas a tiempo para la de plata»). Los avisos de varias frases sí lo llevan.
- **Ni exclamaciones ni mayúsculas con espaciado.**
- **«de» en lugar de la barra:** «3 de 5 días», «9 de 20».
- **Espaciado en múltiplos de 4,** con la misma altura en todas las filas de una lista.
- **Radios anidados:** el radio interior es el exterior menos el relleno.
- **Movimiento:**
  - nada en bucle ni con `animate-pulse`, y ningún `transition-all`;
  - al ganar una chapa nueva, al abrir Mi progreso, un solo giro corto de la chapa (`transform`, 400 ms), con `prefers-reduced-motion` respetado.
- **El progreso del reto, contado:** puntos rellenos si la meta es de 7 o menos; con meta mayor, una barra de progreso.
- **Prueba de plantilla:** si se cambia «Junior Inc.» por otra app y la pantalla sigue valiendo, falta empujar la chapa y los textos.

## Review Focus

1. **Desmarcar la tarea que dio una chapa con premio.** Se anulan la chapa y el premio, y se devuelven los puntos o minutos. Volver a marcarla no da el premio dos veces. Lo pinea el test «retirar chapa con premio» (Tarea 2).
2. **El reto se cierra dos veces** (dos `tick()` seguidos o un reinicio). Un solo resultado y un solo premio por hijo. Lo pinea «cerrar es idempotente» (Tarea 3).
3. **Un hijo sin tareas con plazo en la semana del reto de puntualidad.** No gana ni pierde, y no recibe aviso. Lo pinea «reto sin tareas con plazo no cuenta» (Tarea 3).
4. **El adulto cambia el premio de una chapa que ya ganó un hijo.** Lo ya concedido no cambia. Lo pinea «cambiar premio no toca lo concedido» (Tarea 2).
5. **La familia tiene la clasificación desactivada (`leaderboard_enabled = false`).**
   - El hijo no ve las chapas ni el progreso de su hermano.
   - El reto se sigue jugando, cada uno con lo suyo.
   - Lo pinea «sin clasificación no hay vitrina» (Tarea 4).

---

### Task 1: Catálogo de chapas con grados y progreso

**Files:**
- Modify: `server/src/lib/gamification.ts`
- Modify: `server/src/routes/insights.ts` (`progressFor`)
- Test: `server/test/badges.test.ts` (nuevo, con el patrón de `undo-mark.test.ts`: `createFamily`, `resetDb`, `F.mama`, `F.luciaC`)

**Interfaces:**
- **Produces:**
  - `type BadgeStats = { approved: number; streak: number; ontimeRun: number; perfectWeeks: number; firstTry: number; goalWeeks: number; savingsCents: number; redemptions: number }`.
  - `badgeStats(db: Db, userId: string, today: string, tz: string, weeklyGoal: number): Promise<BadgeStats>`.
  - `BADGE_FAMILIES: Array<{ id: string; title: string; icon: string; unit: string; metric: keyof BadgeStats; tiers: Array<{ key: string; tier: 'bronce'|'plata'|'oro'|null; threshold: number }>; taskBased: boolean }>`.
  - `badgeLabel(key: string): { family: string; tier: string | null }`.
  - `TASK_BADGES`, derivado de `taskBased`.
  - `progressFor(...)` devuelve `badges: Array<{ key, family, title, icon, tier, threshold, value, unit, awardedAt, prize: PrizeView | null }>`. `prize` queda en `null` hasta la Tarea 2.

**Familias de chapas** (id · título · métrica · claves):

| id | Título | Métrica | Claves |
|---|---|---|---|
| `constancia` | Constancia | `approved` | `tasks_10/50/100` |
| `racha` | Racha | `streak` | `streak_3/7/30` |
| `puntualidad` | Puntualidad | `ontimeRun` | `ontime_5/15/40` |
| `semana` | Semana perfecta | `perfectWeeks` | `perfect_week_1/4/12` |
| `primera` | A la primera | `firstTry` | `first_try_10/30/75` |
| `objetivo` | Objetivo semanal | `goalWeeks` | `weekly_goal`, `weekly_goal_4`, `weekly_goal_12` |
| `ahorro` | Ahorrador | `savingsCents` | `saver`, `saver_50`, `saver_100` |

Más dos sueltas, con `tier: null`:
- `first_task`, con la métrica `approved` y umbral 1;
- `first_reward`, con la métrica `redemptions` y umbral 1.

**Reglas de las métricas:**
- **`ontimeRun`:** tareas aprobadas del hijo con `on_time IS NOT NULL`, ordenadas por `completed_at` de la más reciente a la más antigua. Se cuentan hasta la primera con `on_time = false`.
- **`perfectWeeks`:** semanas cerradas (antes de `startOfWeek(today)`, en los últimos 400 días) que tienen al menos una tarea contada y todas las contadas `approved`. «Contadas» es el mismo filtro que `COUNTED` y `ASSIGNED` de `insights.ts`. Muévelos a `gamification.ts` y expórtalos para no duplicarlos.
- **`firstTry`:** tareas aprobadas con `returned_at IS NULL` y `review_outcome IS DISTINCT FROM 'partial'`.
- **`goalWeeks`:** semanas, contando la actual, en que `pointsEarnedBetween` llegó a `weeklyGoal`. Con `weeklyGoal = 0` vale 0.

- [ ] **Step 1: Escribe los tests que fallan** en `server/test/badges.test.ts`:
  - `it('5 tareas a tiempo seguidas dan la chapa de bronce en Puntualidad y una tarde reinicia la cuenta')`:
    - crea una tarea diaria con `dueTime`;
    - completa 5 a tiempo en días distintos (insertando `completed_at` con `zonedToUtc`, como en `undo-mark.test.ts`);
    - comprueba que `user_badges` contiene `ontime_5`;
    - completa una tarde y comprueba que `badgeStats(...).ontimeRun === 0`;
    - `ontime_5` sigue: ganada no se pierde salvo por D55.
  - `it('aprobada tras devolverla no cuenta para A la primera')`: `firstTry` es 1 tras aprobar una sin devolver, y sigue en 1 tras aprobar otra que se devolvió antes.
  - `it('progreso: cada chapa trae familia, grado, umbral y valor')`: `GET /api/progress/:lucia` incluye `{ key: 'ontime_15', family: 'puntualidad', tier: 'plata', threshold: 15, unit: 'tareas a tiempo' }` con `value` numérico, y no tiene claves repetidas.
  - `it('las claves antiguas siguen valiendo')`: con `user_badges(badge='weekly_goal')` insertada a mano, el progreso la marca como ganada (`awardedAt` no nulo) con `family: 'objetivo'` y `tier: 'bronce'`.
- [ ] **Step 2:** `cd server && npx vitest run test/badges.test.ts`. Esperado: FALLA (no existen `badgeStats` ni `ontime_5`).
- [ ] **Step 3:** implementa en `gamification.ts`:
  - `BADGE_FAMILIES`, `badgeStats` y `badgeLabel`;
  - `currentBadges`, para que derive de `badgeStats` y de los umbrales;
  - `TASK_BADGES = todas las de familias taskBased + first_task`. `ahorro` y `first_reward` no son taskBased.
  - Quita el objeto `BADGES` y cambia `insights.ts` y el aviso de `evaluateBadges` para que usen el catálogo nuevo.
  - Texto provisional del aviso: «🏅 Chapa de {grado} en {chapa}.». En las sueltas, «🏅 Chapa {título}.».
- [ ] **Step 4:** `npx vitest run test/badges.test.ts && npm run typecheck`. Esperado: PASA.
- [ ] **Step 5:** `npm test` (toda la suite). Ajusta las pruebas que miraban `BADGES` o el título de los avisos de insignia, sin cambiar lo que comprueban.
- [ ] **Step 6:** commit «Chapas con grados: catálogo, estadísticas y progreso».

### Task 2: Premios de las chapas

**Files:**
- Create: `server/migrations/024_badges_challenges.sql`, solo la parte de premios. La Tarea 3 añade la del reto al mismo archivo.
- Create: `server/src/lib/badge-prizes.ts`
- Create: `server/src/routes/badges.ts`, registrada en `server/src/app.ts` como las demás.
- Modify: `server/src/lib/gamification.ts` (`evaluateBadges`, `revokeBadgesFrom`)
- Test: `server/test/badges.test.ts`

**Interfaces:**
- **Consumes:** `BADGE_FAMILIES` y `badgeLabel` (Tarea 1); `addPoints` (`ledger.ts`); `addScreen` (`screen.ts`); `notify`.
- **Produces:**
  - `type PrizeInput = { kind: 'points'|'screen'|'text'|'reward'; points?: number; minutes?: number; text?: string; rewardId?: string }`.
  - `type PrizeView = { kind; label: string }`. `label` sigue el formato de `bonusLabel`.
  - `prizeFor(db, familyId, badge): Promise<PrizeView|null>`.
  - `grantPrize(db, { familyId, userId, source: 'badge'|'challenge', badge?: string, challengeId?: string, title: string, prize: PrizeInput & { label: string } }): Promise<grant>`. `title` va a `bonus_grants.task_title`.
  - `voidBadgePrize(db, { familyId, userId, badge, actorId }): Promise<void>`.
  - Rutas:
    - `GET /api/badge-prizes` (adulto): `{ prizes: Record<badgeKey, PrizeView & PrizeInput> }`;
    - `PUT /api/badge-prizes/:badge` (adulto): cuerpo `PrizeInput | { kind: null }`; `kind: null` borra el premio. Valida la clave contra el catálogo y responde 400 `unknown_badge` si no existe.

**Migración:**
- `CREATE TABLE badge_prizes (family_id uuid REFERENCES families ON DELETE CASCADE, badge text, kind text CHECK (kind IN ('points','screen','text','reward')), points int NOT NULL DEFAULT 0, minutes int NOT NULL DEFAULT 0, text text, reward_id uuid REFERENCES rewards(id) ON DELETE SET NULL, updated_by uuid, updated_at timestamptz DEFAULT now(), PRIMARY KEY (family_id, badge))`.
- `ALTER TABLE bonus_grants ALTER COLUMN instance_id DROP NOT NULL, ADD COLUMN source text NOT NULL DEFAULT 'task' CHECK (source IN ('task','badge','challenge')), ADD COLUMN badge text, ADD COLUMN challenge_id uuid`.
- `CREATE UNIQUE INDEX bonus_grants_badge_once ON bonus_grants (user_id, badge) WHERE badge IS NOT NULL AND voided_at IS NULL`.
- Si la tabla de borrado de privacidad o los disparadores de la migración 013 nombran `bonus_grants`, comprueba que siguen valiendo con `instance_id` nulo.

**Comportamiento:**
- **Al ganar una chapa** (`evaluateBadges`, las `fresh`):
  - sin premio, el aviso «🏅 Chapa de {grado} en {chapa}.»;
  - con premio, `grantPrize` y el aviso con «Premio: {label sin el prefijo "Premio: "}.»;
  - claves de idempotencia: `badge:{userId}:{badge}` y `badge-min:{userId}:{badge}`, con `refId` nulo.
- **Aviso a los adultos** si el premio es de texto o del catálogo: «{Hijo} ha ganado la chapa de {grado} en {chapa}. Premio por cumplir: {premio}.», enlazado a Validar. Añade su test a `it('premio de texto: sale en Validar como por cumplir')`.
- **Título de la concesión:** «Chapa de {grado} en {chapa}». En Validar se lee «por «Chapa de plata en Puntualidad»».
- **Al retirar una chapa** (`revokeBadgesFrom`, las `revoked`):
  - `voidBadgePrize` devuelve los puntos o minutos, con `kind: 'adjustment'` y `reversesEarning: true`, y anula la concesión;
  - aviso de retirada con la copia de Global Constraints. El nombre de la tarea se lee de `task_instances`/`tasks` con `instanceId`.
- **Si la vuelve a ganar:** la clave de idempotencia lleva un número de vez (`badge:{userId}:{badge}:{n}`, con `n` = concesiones previas + 1), para que los puntos vuelvan a entrar.

- [ ] **Step 1: Escribe los tests que fallan:**
  - `it('premio de puntos en la chapa: se abona al ganarla y el aviso lo dice')`:
    - `PUT /api/badge-prizes/first_task {kind:'points', points:15}`;
    - Lucía completa y se aprueba su primera tarea;
    - los puntos suben 15 más los de la tarea;
    - la notificación tiene el título «🏅 Chapa Primera tarea. Premio: +15 puntos extra.».
  - `it('premio de texto: sale en Validar como por cumplir')`: `GET /api/bonus-grants` (adulto) trae `{ task_title: 'Chapa de bronce en Constancia', kind: 'text', source: 'badge' }` tras 10 aprobadas.
  - `it('retirar chapa con premio')`:
    - premio de 20 minutos en `first_task`;
    - Lucía marca, sin validación, y luego desmarca;
    - los minutos vuelven a 0, la concesión queda `voided_at` y llega el aviso de retirada;
    - al volver a marcar, los minutos son 20, no 40.
  - `it('cambiar premio no toca lo concedido')`: la concesión de antes mantiene su `label` y sus `points` tras el `PUT` con otro premio.
  - `it('un hijo no puede poner premios')`: 403 con `F.luciaC`. Y `PUT /api/badge-prizes/no_existe` da 400.
- [ ] **Step 2:** `npx vitest run test/badges.test.ts`. Esperado: FALLA.
- [ ] **Step 3:** implementa la migración, `badge-prizes.ts`, `routes/badges.ts` y los cambios en `evaluateBadges` y `revokeBadgesFrom`. Añade `prize` a `progressFor`.
- [ ] **Step 4:** `npx vitest run test/badges.test.ts && npm run typecheck && npm test`. Esperado: PASA.
- [ ] **Step 5:** commit «Premios en las chapas: se conceden al ganarlas y se anulan al retirarlas».

### Task 2b: Chapas propias (la crea el adulto, con su premio)

Ejemplo que pidió la familia: «10 salidas a tiempo seguidas = el juego F27».

**Files:**
- Modify: `server/migrations/024_badges_challenges.sql`
- Create: `server/src/lib/custom-badges.ts`
- Modify: `server/src/routes/badges.ts`, `server/src/lib/gamification.ts` (`evaluateBadges`, `revokeBadgesFrom`, `progressFor` vía `insights.ts`)
- Test: `server/test/custom-badges.test.ts`

**Interfaces:**
- **Consumes:** `grantPrize`, `voidBadgePrize`, `PrizeInput` y la tabla `badge_prizes` (Tarea 2).
- **Produces:**
  - `type CustomBadge = { id: string; title: string; taskId: string; taskTitle: string; rule: 'ontime_run'|'done_count'; goal: number; prize: PrizeView|null; archivedAt: string|null }`.
  - Clave en `user_badges` y en `badge_prizes`: `custom:{id}`. El premio se guarda en `badge_prizes`, como el de cualquier chapa.
  - `customBadgeValue(db, userId, badge): Promise<number>`.
  - Rutas (solo adultos):
    - `GET /api/custom-badges`: `{ badges: CustomBadge[] }`;
    - `POST /api/custom-badges`: `{ title (1..40), taskId, rule, goal (1..365), prize: PrizeInput|null }`;
    - `PATCH /api/custom-badges/:id`: los mismos campos, opcionales;
    - `DELETE /api/custom-badges/:id`: la archiva (`archived_at`). Quien ya la ganó la conserva, con su premio.

**Migración:** `CREATE TABLE custom_badges (id uuid PK DEFAULT gen_random_uuid(), family_id uuid REFERENCES families ON DELETE CASCADE, title text NOT NULL, task_id uuid NOT NULL REFERENCES tasks ON DELETE CASCADE, rule text NOT NULL CHECK (rule IN ('ontime_run','done_count')), goal int NOT NULL CHECK (goal BETWEEN 1 AND 365), created_by uuid, created_at timestamptz DEFAULT now(), archived_at timestamptz)`.

**Reglas:**
- **`ontime_run`:** las tareas aprobadas de esa tarea y ese hijo con `on_time IS NOT NULL`, de la más reciente a la más antigua por `completed_at`. Se cuentan hasta la primera tarde.
  - La tarea debe tener hora límite (`due_time` o `due_time_weekend`). Si no, 400 `task_without_due_time`, con el mensaje «Esa tarea no tiene hora límite. Ponle una para contar las veces a tiempo».
- **`done_count`:** las tareas aprobadas de esa tarea y ese hijo.
- **Para quién:** cuenta para cada hijo asignado a la tarea. Cada hijo la gana una vez.
- **Al ganarla:** como cualquier chapa de la Tarea 2:
  - concesión con el título «Chapa {título}»;
  - aviso al hijo «🏅 Chapa {título}. Premio: {premio}.»;
  - aviso a los adultos si el premio es de texto o del catálogo.
- **Se retira con D55,** como las demás chapas de tareas.
- **En el álbum:** una fila más con la chapa sin grado (borde de oro) y «{valor} de {meta} seguidas a tiempo», o «{valor} de {meta} veces».

- [ ] **Step 1: Escribe los tests que fallan:**
  - `it('10 salidas a tiempo seguidas dan el juego')`:
    - crea la tarea diaria «Salir de casa a tiempo» con `dueTime: '08:00'` para Lucía;
    - crea la chapa «Salir a tiempo», `ontime_run`, meta 10, con el premio `{kind:'text', text:'Juego F27'}`;
    - 9 a tiempo y 1 tarde no dan la chapa, y el valor queda en 0;
    - 10 a tiempo más dan `user_badges` con `custom:{id}`;
    - `GET /api/bonus-grants` (adulto) trae `{ kind:'text', label que contiene 'Juego F27', task_title:'Chapa Salir a tiempo', source:'badge' }`;
    - hay un aviso para Lucía y otro para mamá.
  - `it('una chapa a tiempo pide tarea con hora límite')`: 400 `task_without_due_time`.
  - `it('archivar no quita lo ganado')`: tras el `DELETE`, la chapa de Lucía y su concesión siguen. `GET /api/custom-badges` ya no la lista.
  - `it('desmarcar la décima retira la chapa y el premio')`: la concesión queda `voided_at` y llega el aviso de retirada.
  - `it('un hijo no puede crear chapas')`: 403.
- [ ] **Step 2:** `npx vitest run test/custom-badges.test.ts`. Esperado: FALLA.
- [ ] **Step 3:** implementa la migración, `custom-badges.ts`, las rutas y el paso extra en `evaluateBadges`/`revokeBadgesFrom`: las chapas propias de la familia sin archivar cuya tarea sea la de la instancia. Añade las chapas propias a `progressFor`.
- [ ] **Step 4:** `npx vitest run test/custom-badges.test.ts && npm run typecheck && npm test`. Esperado: PASA.
- [ ] **Step 5:** commit «Chapas propias: el adulto elige tarea, meta y premio».

### Task 3: Reto de la semana

**Files:**
- Modify: `server/migrations/024_badges_challenges.sql`
- Create: `server/src/lib/challenges.ts`
- Modify: `server/src/routes/badges.ts`
- Modify: `server/src/index.ts`: `await closeChallenges(getPool(), f.id)` dentro del bucle de `tick()`, después de `runWeeklyBank`.
- Test: `server/test/challenges.test.ts`

**Interfaces:**
- **Consumes:** `grantPrize` (Tarea 2); `computeStreak`, `pointsEarnedBetween` y `COUNTED`/`ASSIGNED` (Tarea 1); `startOfWeek` y `addDays`.
- **Produces:**
  - `CHALLENGE_KINDS: Record<'ontime_days'|'perfect_week'|'streak'|'weekly_goal'|'first_try', { label(goal: number): string; unit: string; defaultGoal: number; maxGoal: number }>`.
  - Textos: «Todas tus tareas a tiempo {n} días», «Semana perfecta», «Racha de {n} días», «Llegar a tu objetivo semanal», «{n} tareas a la primera».
  - `challengeProgress(db, fam, challenge, userId): Promise<{ value: number; goal: number; counts: boolean }>`.
  - `closeChallenges(db, familyId): Promise<number>`.
  - Rutas:
    - `GET /api/challenge`: `{ current: Challenge|null, next: Challenge|null, kids: [{ id, display_name, avatar, color, value, goal, counts }], history: [{ week_start, title, winners: string[] }] }`. Las 6 últimas semanas cerradas.
    - `PUT /api/challenge` (adulto): `{ week: 'current'|'next', kind, goal?, prize: PrizeInput|null, repeat: boolean }`. Crea o sustituye el reto de esa semana mientras no esté cerrado.
    - `DELETE /api/challenge/:week` (adulto, `current`/`next`): quita el reto si no está cerrado.

**Migración:**
- `CREATE TABLE challenges (id uuid PK DEFAULT gen_random_uuid(), family_id uuid REFERENCES families ON DELETE CASCADE, week_start date NOT NULL, kind text NOT NULL CHECK (kind IN (...)), goal int NOT NULL, prize_kind text, prize_points int NOT NULL DEFAULT 0, prize_minutes int NOT NULL DEFAULT 0, prize_text text, prize_reward_id uuid REFERENCES rewards(id) ON DELETE SET NULL, repeat boolean NOT NULL DEFAULT false, created_by uuid, closed_at timestamptz, UNIQUE (family_id, week_start))`.
- `CREATE TABLE challenge_results (challenge_id uuid REFERENCES challenges ON DELETE CASCADE, user_id uuid REFERENCES users ON DELETE CASCADE, value int NOT NULL, goal int NOT NULL, counted boolean NOT NULL, won boolean NOT NULL, PRIMARY KEY (challenge_id, user_id))`.

**Cómo se mide cada reto** (de lunes a domingo, días hasta hoy o hasta el domingo si ya cerró):

| Reto | value | goal | No cuenta si |
|---|---|---|---|
| `ontime_days` | días en que el hijo tuvo al menos una tarea contada con plazo, todas hechas a tiempo (`on_time = true`) | N | no tuvo ningún día con tareas con plazo |
| `perfect_week` | días completos (todas las contadas aprobadas o enviadas) | días con tareas de la semana | no tuvo tareas |
| `streak` | `computeStreak` en el último día de la semana | N | nunca: siempre cuenta |
| `weekly_goal` | puntos de la semana | su `weekly_goal_points` | el objetivo es 0 |
| `first_try` | tareas aprobadas esa semana a la primera (regla de la Tarea 1) | N | nunca: siempre cuenta |

- **Gana** si `counts && value >= goal`.

**`closeChallenges`:**
- Para cada reto sin cerrar con `week_start + 7 <= hoy de la familia`, en una transacción con `SELECT … FOR UPDATE`:
  1. calcula el progreso de cada hijo activo;
  2. inserta los resultados con `ON CONFLICT DO NOTHING`;
  3. a los ganadores, `grantPrize(source 'challenge', title 'Reto de la semana: {label}')` y el aviso «🏆 Has ganado…»;
  4. a quien contaba y no ganó, el aviso «Esta semana llegaste a…»;
  5. a quien no contaba, nada;
  6. `closed_at = now()`.
- Si `repeat` y no hay reto en la semana siguiente, la crea con el mismo tipo, meta y premio.
- Devuelve los retos cerrados.

- [ ] **Step 1: Escribe los tests que fallan** (simulan la semana pasada con `week_start = startOfWeek(today) - 7` e instancias con `due_date` de esa semana insertadas como en `undo-mark.test.ts`):
  - `it('ganan los dos: cada uno con lo suyo')`: `ontime_days` meta 2. Lucía con 2 días a tiempo y Hugo con 2 días a tiempo, con distinto número de tareas. `closeChallenges` da los dos `won` y dos concesiones.
  - `it('reto sin tareas con plazo no cuenta')`: Hugo sin tareas con plazo da `counted=false`, `won=false`, sin aviso a Hugo.
  - `it('cerrar es idempotente')`: llamar dos veces da 2 resultados y 2 concesiones, no 4. El segundo devuelve 0.
  - `it('aviso al no conseguirlo, sin nombrar al hermano')`: el título del aviso es exactamente «Esta semana llegaste a 1 de 2 días. El lunes empieza un reto nuevo.».
  - `it('repetir crea el de la semana siguiente')`: con `repeat: true`, tras cerrar existe el reto de `week_start + 7`, mismo tipo y meta.
  - `it('GET /api/challenge enseña el progreso en vivo')`: reto `current` `first_try` meta 3; Lucía con 1 aprobada da `kids` con `{ value: 1, goal: 3, counts: true }` para Lucía.
  - `it('un hijo no puede crear retos')`: 403.
- [ ] **Step 2:** `npx vitest run test/challenges.test.ts`. Esperado: FALLA.
- [ ] **Step 3:** implementa la migración, `challenges.ts`, las rutas y la llamada en `tick()`.
- [ ] **Step 4:** `npx vitest run test/challenges.test.ts && npm run typecheck && npm test`. Esperado: PASA.
- [ ] **Step 5:** commit «Reto de la semana: progreso en vivo, cierre semanal y premio».

### Task 4: Pantallas del hijo (álbum, reto y vitrina)

**Files:**
- Create: `web/src/components/Badges.tsx`, con `BadgePin`, `BadgeAlbum`, `ChallengeCard`, `ChallengeStrip` y `Showcase`.
- Modify: `web/src/pages/ChildProgress.tsx`: sustituye la sección «Insignias» por el reto, el álbum y la vitrina, en ese orden.
- Modify: `web/src/pages/ChildToday.tsx`: `ChallengeStrip` debajo de la cabecera, solo si hay reto `current`.
- Modify: `web/src/lib/types.ts`: añade a `Progress['badges']` y a los tipos nuevos los campos de las Tareas 1 a 3.
- Modify: `server/src/routes/badges.ts`: añade `GET /api/badges/showcase`.
  - Responde `{ enabled: boolean, siblings: [{ id, display_name, avatar, color, oro, plata, bronce, wins }], myWins: number }`, con los retos ganados en las últimas 6 semanas.
  - Con `leaderboard_enabled = false`, `{ enabled: false, siblings: [], myWins }`, y `GET /api/challenge` solo devuelve al propio hijo en `kids`.
- Test: `server/test/challenges.test.ts` (vitrina) y `e2e/tests/familia.spec.ts`.

**Diseño:**
- **`BadgePin`:** una chapa en SVG de unos 72 px, según «Dirección visual»:
  - borde dentado y metálico según el grado, con un degradado suave dentro del mismo metal;
  - esmalte del color de la familia;
  - el icono de lucide de la familia en el centro.
  - Colores en tokens nuevos de `styles.css`, `--bronce`, `--plata` y `--oro`, con variante oscura.
  - Bloqueada: un círculo liso con un trazo fino de la línea y el icono en el texto apagado, sin borde dentado ni copia en gris.
  - El texto que acompaña cumple el contraste 4.5:1.
  - Iconos por familia: Constancia `ListChecks`, Racha `Flame`, Puntualidad `AlarmClock`, Semana perfecta `CalendarCheck`, A la primera `Target`, Objetivo semanal `Flag`, Ahorrador `PiggyBank`, Primera tarea `Footprints`, Primera recompensa `Gift`.
- **`BadgeAlbum`:** una fila por familia.
  - Si ya ganó el grado más alto, la chapa más alta ganada, a color, con «Plata, 12 de noviembre».
  - Si no, el siguiente grado en gris, con la barra y «Te faltan {threshold-value} {unit} para la de {grado}».
  - Debajo, «Premio de la de {grado}: {label}», solo si hay premio.
- **`ChallengeCard`:** «Reto de la semana», el texto del reto y «Premio: …», solo si hay premio.
  - Una fila por hijo con puntos rellenos y «{value} de {goal} {unit}». El propio hijo va primero, como «Tú».
  - Si no cuenta: «Esta semana no cuenta para ti: no tienes tareas con hora límite.»
  - Pie: «Acaba el domingo a las 23:59»
- **`ChallengeStrip`:** «Reto: {value} de {goal} {unit}.» más «{Hermano} va por {n}.» si hay vitrina. Enlaza a `/progreso`.
- **`Showcase`:** «Chapas de {nombre}», con «Oro {n} · Plata {n} · Bronce {n}», más «Retos ganados: {nombre} {n} · Tú {n} (últimas 6 semanas)».
- **Sin ninguna chapa:** «Aún no tienes chapas. La primera llega con tu primera tarea aprobada.»
- **Contador de la sección:** «Chapas» con «{ganadas} de {total}».

- [ ] **Step 1:** test de servidor `it('sin clasificación no hay vitrina')`:
  - con `PATCH /api/family { leaderboardEnabled: false }`, `GET /api/badges/showcase` (Lucía) da `enabled:false` y `siblings: []`;
  - `GET /api/challenge` da `kids.length === 1`.
  - Ejecuta: FALLA. Implementa: PASA.
- [ ] **Step 2:** prueba E2E nueva en `familia.spec.ts`, «chapas: el hijo ve su álbum, el reto y las chapas de su hermano»:
  - el adulto pone un reto `first_try` meta 2 con premio de 10 minutos;
  - en la vista del hijo, la región «Reto de la semana» contiene «Premio: +10 min de pantalla» y «Tú»;
  - el álbum contiene «Te faltan»;
  - no aparece la palabra «Insignias»;
  - a 375 px no hay desbordamiento horizontal (mismo control que la prueba de error con código).
- [ ] **Step 3:** implementa los componentes y las páginas.
- [ ] **Step 4:** `cd web && npx tsc --noEmit -p . && npm run build`, y `cd ../e2e && npx playwright test --trace off`. Esperado: todo PASA. Revierte `docs/capturas` con `git checkout -- docs/capturas`.
- [ ] **Step 5:** captura a 375 px de Mi progreso, en claro y en oscuro. Revísala con la regla de un solo elemento llamativo del skill frontend-design: las chapas son lo memorable y el resto queda sobrio.
- [ ] **Step 6:** commit «Chapas y reto en Mi progreso y en Hoy».

### Task 5: Pantallas del adulto (premios, reto y Panel)

**Files:**
- Create: `web/src/components/BadgeAdmin.tsx`, con `CustomBadgeEditor`, `BadgePrizesList`, `ChallengeEditor` y `BadgeTable`.
- Modify: `web/src/pages/Rewards.tsx`: para adultos, una sección «Chapas y retos» con el editor del reto, la lista de premios y la tabla de quién tiene qué. Ningún cambio para hijos.
- Modify: `server/src/routes/insights.ts` (`/api/dashboard`): cada `kid` añade `badges: { total: number; oro: number }`.
- Modify: `web/src/pages/ParentDashboard.tsx`: en la tarjeta del hijo, «{total} chapas · {oro} de oro», o «Sin chapas todavía».
- Test: `e2e/tests/familia.spec.ts`

**Diseño:**
- **`BadgePrizesList`:** cada grado en una fila: chapa pequeña, «{Chapa} · {Grado}», la regla («15 tareas a tiempo seguidas») y el campo «Premio al ganarla».
  - Opciones: «Sin premio», «Puntos», «Minutos de pantalla», «Texto» y «Del catálogo».
  - Reutiliza los campos del editor de bono de tareas si existen como componente. Si no, haz uno pequeño en `BadgeAdmin.tsx` con los mismos campos.
  - Guarda con `PUT /api/badge-prizes/:badge` y muestra el aviso «Premio guardado».
- **`CustomBadgeEditor`** (sección «Chapas propias», encima de la lista de premios):
  - botón «Crear chapa»;
  - campos: «Nombre de la chapa» (ejemplo: «Salir a tiempo»), «Tarea», «Cuenta» («Veces seguidas a tiempo» o «Veces hecha»), «Cuántas» y «Premio al ganarla»;
  - con «Veces seguidas a tiempo», el selector «Tarea» solo lista tareas con hora límite;
  - cada chapa creada en una fila con su regla y su premio, más «Editar» y «Quitar».
- **`ChallengeEditor`:** «Reto de esta semana», o el botón «Poner reto» si no hay, y «Reto de la semana que viene».
  - Cada uno con selector de reto, número (si el tipo lo usa), premio y casilla «Repetir cada semana».
  - Botones «Guardar reto» y «Quitar reto».
- **`BadgeTable`:** una fila por familia de chapas y una columna por hijo, con el grado más alto ganado o «sin chapa».

- [ ] **Step 1:** prueba E2E «chapas: el adulto pone premio y reto»:
  - en «Chapas propias», crea «Salir a tiempo» con una tarea con hora límite, «Veces seguidas a tiempo», 10 y el premio de texto «Juego F27»; la fila muestra «10 seguidas a tiempo» y «Juego F27»;
  - en `/premios`, en la sección «Chapas y retos», pone «Minutos de pantalla» 15 a «Constancia · Bronce» y guarda;
  - aparece «Premio guardado»;
  - pone el reto «N tareas a la primera», 3, sin premio, y guarda;
  - `GET /api/challenge` tiene `current.kind === 'first_try'`;
  - en el Panel, la tarjeta del hijo contiene «chapas».
- [ ] **Step 2:** implementa. Después, `cd web && npx tsc --noEmit -p . && npm run build`, `cd ../server && npm test` y `cd ../e2e && npx playwright test --trace off`. Esperado: todo PASA.
- [ ] **Step 3:** commit «Chapas y retos para los padres: premios, reto semanal y resumen en el Panel».

### Task 6: Documentación, manual y vídeos

**Files:**
- Modify: `docs/decisiones.md`: añade **D76 · Chapas con grados, premios y reto de la semana (30/11)**, con lo decidido en la spec y las llamadas de este plan:
  - la reutilización de `bonus_grants`;
  - la vitrina, que depende de `leaderboard_enabled`;
  - el reto, que se cierra en `tick()`.
- Modify: `docs/especificacion-funcional.md`, en la sección de insignias si existe. Usa el vocabulario «chapa».
- Modify: `docs/superpowers/specs/2026-11-30-chapas-y-retos-design.md`: pon «Estado: aprobado».
- Regenerate: capturas, vídeos y PDF con los scripts de `e2e/media/` (ver CLAUDE.md, «Vídeos y manual»).

- [ ] **Step 1:** escribe D76 y actualiza la especificación.
- [ ] **Step 2:** regenera los medios, desde `e2e/` y en segundo plano:
  - `MEDIA_PORT=3201 MEDIA_DB=mesada_video node media/video-presentacion.mjs`;
  - lo mismo con `video-tutorial.mjs`;
  - `node media/capturas-manual.mjs`;
  - `node media/pdf.mjs`.
  - Esperado: «MEDIA-OK». La captura «anadir-resto» ya fallaba antes y no bloquea.
- [ ] **Step 3:** revisa `docs/manual/img/` de Mi progreso y haz commit «Documentación y manual con las chapas».
