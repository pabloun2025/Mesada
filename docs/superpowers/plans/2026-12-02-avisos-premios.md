# Avisos de premios y promociones — plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** que los hijos se enteren al momento de los premios y promociones que ponen los padres, y que los padres puedan mandar un anuncio libre.
**Architecture:** evento `promo` en el catálogo; llamadas a `notify` desde las rutas de chapas, reto y promoción; tablas `announcements` + `announcement_recipients` con su ruta y una tarjeta en Premios (adulto) y en Hoy (hijo).
**Tech Stack:** Fastify + PostgreSQL + vitest; React + Tailwind; Playwright.
**Spec:** `docs/superpowers/specs/2026-12-02-avisos-premios-design.md`

## Global Constraints
- Tuteo, tono alegre; nunca «bloqueo» ni «castigo» (D72).
- Avisos solo con `notify` (outbox); pruebas con proveedores simulados.
- Parientes no gestionan (`requireAdult`).
- Nada de datos personales en registros.

## Review Focus
- Guardar el mismo premio dos veces no repite el aviso.
- Quitar un premio no avisa.
- Un hijo no ve anuncios de otro hijo ni de otra familia.
- Un anuncio caducado o retirado no sale en Hoy.
- Hijo inactivo no recibe nada (`notify` ya lo filtra).

### Task 1: Evento `promo` y avisos automáticos
**Files:** `server/src/lib/notify/events.ts`, `server/src/lib/promo-notices.ts` (nuevo), `server/src/routes/badges.ts`, `server/src/lib/task-promotions.ts`, test `server/test/promo-notices.test.ts`.
**Produces:** `noticePrize(db, familyId, badgeKey, badgeTitle, prize: StoredPrize)`, `noticeChallenge(db, familyId, challenge)`, `noticePromotion(db, familyId, taskId, title, points, promotionId)`.
- [ ] Test: poner premio a chapa del catálogo → notificación `promo` a lucia y hugo con el nombre y el premio; repetir el mismo → sin duplicado; quitar → nada; crear chapa propia con premio → aviso; reto semana actual → aviso; promoción → aviso solo a asignados. Ver fallar.
- [ ] Implementar; dedupe `promo:prize:{badge}:{label}`, `promo:challenge:{id}`, `promo:task:{promotionId}` (+ id del hijo).
- [ ] `npm test` verde; commit.

### Task 2: Anuncios
**Files:** `server/migrations/026_announcements.sql`, `server/src/routes/announcements.ts`, registro en `server/src/app.ts`, `server/src/lib/privacy.ts` (exportación), `server/src/lib/cleanup.ts`, test `server/test/announcements.test.ts`.
- [ ] Test: crear (todos / elegidos), GET del hijo destinatario y no del otro, dismiss, DELETE, caducado oculto, 403 a hijo y pariente al crear, tope 20, aparece en la exportación. Ver fallar.
- [ ] Implementar; `npm test` y `npm run typecheck` verdes; commit.

### Task 3: Interfaz y E2E
**Files:** `web/src/components/Announcements.tsx` (nuevo: `AnnouncementComposer` para adulto y `AnnouncementCards` para hijo), `web/src/pages/Rewards.tsx`, `web/src/pages/ChildToday.tsx`, `e2e/tests/familia.spec.ts`.
- [ ] E2E: ana crea «Si leéis 4 libros, cine» para lucia; lucia lo ve en Hoy a 375 px y pulsa «Entendido»; desaparece. Ver fallar.
- [ ] Implementar; build, typecheck, E2E verde; revisar captura a 375 px claro/oscuro; commit.

### Task 4: Documentación
- [ ] D78 en `docs/decisiones.md`, `docs/pendientes.md`, `docs/especificacion-funcional.md` (sección de avisos). Commit y publicar.
