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

## Chapas propias

El adulto también puede crear sus propias chapas, con su premio. Ejemplo de la familia: «10 salidas a tiempo seguidas = el juego F27».

- Se elige el nombre, una tarea, qué se cuenta («veces seguidas a tiempo» o «veces hecha»), cuántas y el premio.
- «Seguidas a tiempo» solo vale para tareas con hora límite; una tarde reinicia la cuenta.
- Cada hijo asignado a la tarea la puede ganar una vez. Se retira con D55, como las demás.
- Quitar la chapa no quita lo que ya se ganó.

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

Una sola palabra en toda la app: «chapa». Ni «pin» ni «insignia» (la sección «Insignias» de Mi progreso pasa a llamarse «Chapas»). Se usa el nombre del hermano, nunca «tu hermano».

### Hijo · Mi progreso

```
┌ Reto de la semana ─────────────────────┐
│ Todas tus tareas a tiempo 5 días       │
│ Premio: 30 min de pantalla             │
│ Tú      ●●●○○  3 de 5 días             │
│ Pablo   ●●●●○  4 de 5 días             │
│ Acaba el domingo a las 23:59.          │
└────────────────────────────────────────┘
Chapas  9 de 20
[Puntualidad ●plata]  [Racha ●bronce]  [Semana perfecta ○]
  Te faltan 3 tareas a tiempo para la de oro.
  Premio del oro: elegir la cena del sábado.
Chapas de Pablo
  Oro 1 · Plata 3 · Bronce 5
  Retos ganados: Pablo 3 · Tú 2 (últimas 6 semanas)
```

- **Chapa ganada:** a todo color, con el grado y la fecha («Plata · 12/11»).
- **Chapa bloqueada:** en gris, con lo que falta, contado en tareas, días o euros: «Te faltan 3 tareas a tiempo para la de plata.»
- **Premio:** solo sale si el adulto lo puso. Sin premio no se escribe nada.
- **Sin ninguna chapa todavía:** «Aún no tienes chapas. La primera llega con tu primera tarea aprobada.»

### Hijo · Hoy

Una línea que lleva a Mi progreso: «Reto: 3 de 5 días a tiempo. Pablo va por 4.»

### Adulto · Premios › Chapas y retos

- **Lista de chapas por grado,** cada una con su regla y un campo «Premio al ganarla». Por defecto, «Sin premio».
- **«Reto de la semana que viene»:**
  - selector de reto y su número;
  - el premio;
  - la casilla «Repetir cada semana».
- **Tabla de quién tiene qué,** con un hijo por columna.

### Panel

En la tarjeta de cada hijo: «9 chapas · 2 de oro».

## Textos de la interfaz (repasados con unslop)

Avisos (con emoticono, según D74):

- «🏅 Chapa de plata en Puntualidad. Premio: 30 min de pantalla.»
- Sin premio, el aviso acaba en la chapa: «🏅 Chapa de oro en Racha.»
- «🏆 Has ganado el reto de la semana: 5 días a tiempo. Premio: elegir la cena del sábado.»
- Al perder el reto: «Esta semana llegaste a 3 de 5 días. El lunes empieza un reto nuevo.»
  - No se nombra al hermano.
  - No se dice «has perdido».
- Al retirar una chapa porque se desmarcó la tarea: «Se ha retirado la chapa de bronce en Puntualidad porque se desmarcó la tarea «Poner la mesa».»
- Al adulto, cuando un premio es de texto o del catálogo: «Lucía ha ganado la chapa de plata en Puntualidad. Premio por cumplir: elegir la cena del sábado.» Sale en Validar.

Reglas de escritura para este trabajo:

- **Lo que falta, contado:** «Te faltan 3 tareas a tiempo», nunca «¡Ya casi lo tienes!» (unslop 27).
- **Frases enteras, sin flechas ni abreviaturas:** «3 de 5 días», no «3/5 d» (unslop 33).
- **Ni raya (—) ni guion como separador:** se usa punto o coma. Para un dato que falta, «sin dato» (unslop 13).
- **Sin «¡Increíble!» ni «¡Enhorabuena, campeón!»:** con el grado y el premio basta (unslop 20 y 22).
- **Voz activa y el nombre de quien actúa:** «Mamá ha cambiado el premio», no «El premio ha sido cambiado» (unslop 29).
- **Encabezados en minúscula inicial:** «Reto de la semana», no «Reto De La Semana» (unslop 17).

## Lo que decide quien lo construya

- Los iconos y el dibujo de las chapas, con la marca de Junior Inc.
- Cómo mostrar «a la primera» con los datos que ya hay (p. ej. `reviewed_count` o el historial de revisión).
- Los textos que no aparecen arriba, con las mismas reglas.
