# Chapas y retos · diseño

Fecha: 30/11/2026 · Estado: propuesta para aprobar

## Por qué

Los padres quieren premiar los buenos hábitos además de las tareas sueltas: la puntualidad, las rachas y la constancia. También quieren que los hijos tengan ganas de coleccionar «chapas» y que haya un poco de competición entre hermanos.

La familia tiene dos hijos, de 12 y 15 años. La competición no puede dejar siempre perdiendo al pequeño.

## Qué hay hoy

- `server/src/lib/gamification.ts` tiene 10 insignias sueltas, niveles y racha.
  - Se evalúan al aprobar una tarea (`evaluateBadges`).
  - Se retiran al desmarcarla, si fue esa tarea la que las dio (D55).
- Se ven en «Mi progreso» del hijo (`ChildProgress.tsx`), como una cuadrícula de iconos.
- `task_instances.on_time` ya guarda si una tarea se hizo a tiempo.
- Los premios de las tareas (`bonus.ts`) son de cuatro tipos: puntos, minutos de pantalla, texto libre o una recompensa del catálogo.
  - Puntos y minutos se abonan solos.
  - El texto y la recompensa quedan «por cumplir» en Validar.
- `index.ts` ejecuta `tick()` cada 5 minutos.

## Lo elegido

La opción 3: un álbum personal más un reto semanal compartido.

## Objetivos

1. **Álbum de chapas con grados.** Cada chapa tiene bronce, plata y oro. Las bloqueadas se ven en gris, con su progreso («12/15 a tiempo»).
2. **Premio por chapa y grado.** El adulto le pone un premio a cada chapa y grado, del mismo tipo que los premios de las tareas.
3. **Reto de la semana.** Es igual para todos los hijos y se mide sobre lo propio de cada uno. Lo pueden ganar los dos. El adulto elige el reto y su premio.
4. **Vitrina familiar.** Cada hijo ve cuántas chapas de cada grado tiene su hermano, y quién ganó el reto las últimas semanas. Es una competición sana, sin ranking de puntos.

## Fuera de alcance

- Rankings fuera de la familia.
- Restar puntos o chapas como castigo.
- Diseñar chapas a mano. El catálogo es fijo, y el adulto solo pone premios y elige retos.

## Lo que no puede pasar

- Que el reto dependa de cuánto se hace en total. El mayor ganaría siempre. Por eso todo se mide en proporción o en días sobre sus propias tareas.
- Que una chapa con premio se gane dos veces, o que siga abonada tras desmarcar la tarea que la dio.
- Que el hijo vea el premio de una chapa como deuda de los padres cuando el adulto no ha puesto premio. Sin premio, solo se ve la chapa.

## Catálogo de chapas (mi propuesta)

Las claves actuales se conservan, para no tocar los datos.

| Chapa | Bronce | Plata | Oro | Se mide con |
|---|---|---|---|---|
| Constancia | 10 tareas (`tasks_10`) | 50 (`tasks_50`) | 100 (`tasks_100`) | tareas aprobadas |
| Racha | 3 días (`streak_3`) | 7 (`streak_7`) | 30 (`streak_30`) | `computeStreak` |
| Puntualidad | 5 seguidas a tiempo | 15 | 40 | tareas aprobadas con plazo y `on_time`; una tarde reinicia la cuenta |
| Semana perfecta | 1 semana | 4 | 12 | semanas cerradas con todas sus tareas hechas |
| A la primera | 10 sin repasar | 30 | 75 | aprobadas sin devolver ni rechazar |
| Objetivo semanal | 1 vez (`weekly_goal`) | 4 | 12 | semanas en que llegó a su objetivo |
| Ahorrador | 10 € (`saver`) | 50 € | 100 € | saldo de la hucha |

`first_task` y `first_reward` siguen como chapas sueltas, sin grados.

Las chapas que dependen de tareas (todas menos Ahorrador y `first_reward`) se retiran con la regla D55.

## Premios

- Tabla `badge_prizes (family_id, badge, kind, points, minutes, text, reward_id)`, con la clave de un grado (p. ej. `ontime_15`) en `badge`.
- Al ganar una chapa con premio se crea un registro en `badge_grants`:
  - **Puntos y minutos:** se abonan al momento.
  - **Texto y recompensa:** salen en Validar como «premio por cumplir», igual que los de las tareas.
- Si la chapa se retira, el premio se anula y se devuelven los puntos o minutos.
- Si el adulto cambia el premio, solo vale para quien la gane después.

## Reto de la semana

Lista fija de retos, siempre relativos a lo de cada hijo:

- Todas las tareas a tiempo N días.
- Semana perfecta.
- Racha de N días.
- Llegar al objetivo semanal.
- N tareas a la primera, sin repasos.

Cómo funciona:

- El adulto elige el reto de la semana que viene, o deja que se repita el mismo.
- Le pone un premio del mismo tipo que los demás.
- El progreso se ve en vivo: «Tú 3/5 · Hermano 4/5».
- Se cierra al acabar la semana, con el `tick()`:
  - quien lo cumplió gana el premio y una marca en el historial;
  - pueden ganar los dos o ninguno.
- Si un hijo no tenía tareas con plazo esa semana, el reto de puntualidad no cuenta para él. Ni gana ni pierde.

## Pantallas

- **Hijo · Mi progreso:**
  - arriba, la tarjeta del reto con el progreso de los dos;
  - después, el álbum: chapas grandes estilo pin, con el color del grado, el premio debajo si lo hay y la barra hacia el siguiente grado;
  - abajo, la vitrina del hermano.
- **Hijo · Hoy:** una tira pequeña del reto, que lleva a Mi progreso.
- **Adulto · Premios:** una nueva pestaña «Chapas y retos» para:
  - poner premio a cada grado;
  - elegir el reto de la semana;
  - ver qué tiene cada hijo.
- **Panel:** en la tarjeta de cada hijo, el número de chapas.
- **Avisos:** «¡Chapa de plata: Puntualidad! Premio: 30 min de pantalla» y «Reto ganado».

## Lo que decide quien lo construya

- Los iconos y el dibujo de las chapas, con la marca de Junior Inc.
- Cómo mostrar «a la primera» con los datos que ya hay (p. ej. `reviewed_count` o el historial de revisión).
- Los textos finales.
