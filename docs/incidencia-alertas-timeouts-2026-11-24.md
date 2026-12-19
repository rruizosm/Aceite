# Alertas: recurrencia de timeouts — 24 de noviembre de 2026

> Corrección desplegada esa noche: [evaluación al publicar el catálogo](alertas-por-publicacion-2026-11-24.md),
> migración 20261124213431 y worker v7. Este documento conserva el diagnóstico previo.

Diagnóstico de solo lectura de QuéFalta (`gkffvigcnsesbaihycay`). Consultados
logs, advisors, definiciones vivas, contadores agregados y planes. Horas en
Europe/Madrid salvo columnas explícitamente UTC. No se ha invocado manualmente
`claim_price_alert_deliveries`, enviado notificaciones ni desplegado cambios.

## Conclusión

La selección de candidatos de `claim_price_alert_deliveries(integer)` tiene
un plan muy costoso al comprobar entregas existentes. El optimizador estima
**39 coincidencias**, pero obtiene **17.785** antes de esa comprobación. Escoge
un `Nested Loop Anti Join` que recorre repetidamente las entregas, descartando
**176.720.734 combinaciones**. La lectura completa tardó **33.710,851 ms**, sin
encontrar ninguna entrega nueva. El plan estimado del INSERT real conserva
ese mismo anti-join; el INSERT no se ejecutó en la investigación.

El gateway corta la RPC productiva al alcanzar **8 segundos**. En la última
ventana completa analizada fallaron **70 de 94 ejecuciones HTTP visibles**
(74,5 %); 24 terminaron en 200. Existe una corrección candidata: materializar
las coincidencias y comprobar después el índice único `(rule_id, event_id)`.
El SELECT experimental tardó **5.702,534 ms**. No está desplegado y aún no
acredita margen suficiente ni equivalencia de la RPC completa con trabajo nuevo.

## Cronología y alcance

La definición viva contiene la mejora del 18-11: cinco ramas `UNION ALL`,
búsqueda por tokens y exclusión previa de parejas existentes. La Edge Function
activa es `process-price-alerts`, versión 6, y conserva la llamada con
`p_limit=100`. Su salida temprana por error de RPC ocurre antes de crear la
bandeja y antes de llamar al servicio push.

Ventanas de 24 h, de las **15:00 a las 15:00 Madrid**:

| Ventana de noviembre | Edge 200 | Edge 500 | p95 RPC de los 200 | Timeouts RPC Postgres |
|---|---:|---:|---:|---:|
| 18 → 19 | 96 | 0 | 3,82 s | 0 |
| 19 → 20 | 95 | 0 | 3,80 s | 0 |
| 20 → 21 | 93 | 1 | 3,72 s | 0 |
| 21 → 22 | 93 | 0 | 3,77 s | 0 |
| 22 → 23 | 96 | 0 | 3,83 s | 0 |
| 23 → 24 | 24 | 70 | 4,76 s | 70 |

El error aislado del 20-11 a las 15:30 Madrid corresponde a un gateway **555**
con 10.002 ms; no se ha identificado como el mismo statement timeout. En las
seis ventanas, cron registra **96/96 encolados correctos por día (576 total)**,
pero solo hay **568 resultados HTTP visibles** en los logs. No se atribuyen
los ocho ausentes a éxito ni a fallo. El éxito de cron solo acredita el encolado
HTTP asíncrono, no que el procesador ni los envíos hayan terminado.

El 23-11, la RPC aún termina a las 20:30 Madrid en **4.946 ms**. El primer
timeout de esta recurrencia aparece a las **20:45**: gateway 500 en 8.053 ms.
Los fallos posteriores se agrupan alrededor de 8,04–8,09 s. Hubo una recuperación
aislada el **24-11 a las 00:45** (4.840 ms) y nuevos cortes desde la 01:00.

En 23-11 15:00 → 24-11 15:00, los 70 fallos HTTP de la RPC y los 70 errores
Postgres coinciden en cantidad y horario. Los 70 contextos sitúan el corte en
el INSERT de generación, línea 7 de PL/pgSQL: 66 directamente y cuatro con
`region_name` como contexto inmediato dentro de ese INSERT. No aparece el
trigger del límite gratuito como contexto inmediato en esta ventana.
El total general es 83 statement timeouts, 13 ajenos a esta RPC. La revisión
de facturación usó la ventana anterior, 14:00 → 14:00 Madrid (66 de 70), por
eso los números son distintos.

## Cuello de botella medido

Se extrajo el SELECT de la migración vigente conservando filtros y proyección;
se midió con `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`. No se hizo ANALYZE de
un INSERT ni de la RPC, ya que ambos modifican entregas.

| Etapa de la lectura original | Observado |
|---|---:|
| Reglas activas | 202, estimadas 178 |
| Filas tras ramas por regla y filtros de ubicación | 26.837 |
| Tras sincronización y región | 19.420 |
| Tras suprimir novedades masivas | 17.785, estimadas 39 |
| Tiempo acumulado hasta ese punto | 6,49 s |
| Entregas existentes | 18.911 |
| Combinaciones descartadas por el último anti-join | 176.720.734 |
| Resultado nuevo final | 0 filas |
| Tiempo total | 33,71 s |

El índice único de entregas existe, está válido y listo. El problema demostrado
no es que falte ese índice: el plan original materializa un recorrido de la tabla
y lo compara repetidamente con las coincidencias, en vez de buscar cada pareja
en el índice. La diferencia de cardinalidad explica que el plan no se comporte
como sugieren sus estimaciones. No se ha probado por qué el optimizador eligió
ese plan justo en el primer fallo histórico, ni si una invalidación/plan cacheado
o un ANALYZE concretos dispararon el cambio.

La recurrencia coincide con más actividad de catálogos: entre las 20:00–20:59
Madrid del 23-11 se detectaron **7.776 eventos de Consum** (6.496 bajadas,
1.151 ofertas y 129 novedades). Es una coincidencia temporal que aumenta el
trabajo potencial, no una prueba de que Consum sea la causa exclusiva.

Hay costes secundarios reales:

- Las ramas exactas recorren por tienda/tipo/fecha y filtran `product_id`
  después: aproximadamente 5.500 filas descartadas por búsqueda de bajadas y
  5.323 en ofertas, con 121 y 125 iteraciones respectivamente. No existe un
  índice de eventos orientado a tienda + producto + tipo + fecha.
- `profiles` se consulta **26.837 veces** y se evalúa la región por coincidencia.
- La supresión de novedades revisa **20.592 eventos**, incluso sin trabajo nuevo;
  su agregación consume 1,44 s en la primera muestra y 1,63 s en la segunda.
- La RPC sigue revisando hasta **90 días** cada 15 minutos. `p_limit=100` limita
  los grupos reclamados después, no esta fase de generación.

La muestra de sesiones posterior no mostró esperas Lock. Los advisors de salud
no devuelven avisos; no se han medido RAM/swap ni bloqueos históricos durante
cada error. La ejecución real reproduce el coste excesivo del plan sin necesitar
atribuirlo a saturación general de Small. Los contadores globales históricos de
`pg_stat_statements` no se usan como tiempo de CPU ni como latencia actual.

## Variante experimental medida

El [SELECT de diagnóstico](alertas-candidatos-materializados-2026-11-24.sql)
mantiene los filtros y coloca las coincidencias en `matched_candidates AS
MATERIALIZED`, desplazando el `NOT EXISTS` de entregas a la lectura de ese CTE.
Esto impide que se integre otra vez esa fase en el plan anterior.
La [documentación de PostgreSQL 17](https://www.postgresql.org/docs/17/queries-with.html#QUERIES-WITH-CTE-MATERIALIZATION)
describe la materialización y su efecto sobre la planificación.

La variante hace **17.785 búsquedas por el índice único** en lugar de repetir
el barrido de entregas. Devuelve cero filas en **5,70 s**, frente a 33,71 s.
Las muestras son secuenciales, bajo carga real, con diferencias de caché y E/S;
no son un benchmark controlado ni un p95. El cambio estructural del plan sí se
observa directamente. La segunda medición usó un límite de 15 s solo en la
sesión diagnóstica; no se alteraron límites de roles ni del servidor.

No basta con afirmar «corregido»: falta validar con candidatos nuevos, perfiles
gratuitos/premium, filtros regionales/ubicación, reglas activadas tarde,
supresión de lotes, deduplicación, triggers, concurrencia y la reserva/envío
completos. Los tests del 18-11 sirven como base, pero no se han modificado ni
ejecutado contra esta variante. Tampoco se ha medido el coste de INSERT/triggers.

## Efecto sobre las alertas

En la instantánea hay **18.241 entregas marcadas `sent`**, **291 `paused`** y
**379 `failed`**. Cero `pending` y cero `processing`. Las 379 fallidas agotaron
cinco intentos y proceden de agosto, no de esta recaída. La lectura actual no
encuentra coincidencias nuevas; no se demuestra una cola oculta de candidatos
elegibles en esta instantánea.

Sí hay demoras observables: la ejecución correcta aislada de las 00:45 del 24-11
creó **825 entregas de eventos, agrupadas en 32 parejas regla/lote**, marcadas
`sent` a continuación. No equivalen a 825 pushes distintos.

| Tienda | Entregas de eventos | Detección → marcado `sent` |
|---|---:|---:|
| Aldi | 634 | ~94 min |
| HiperDino | 92 | ~52 min |
| Condis | 85 | ~109 min |
| Ametller | 14 | ~100 min |

La diferencia incluye el tiempo de publicación/sincronización del catálogo y
la espera del procesador; no se atribuye íntegra al timeout sin conocer el instante
histórico en que cada lote quedó listo. Marcar `sent` acredita el estado de la
outbox, no la recepción en el dispositivo. El código no verifica los recibos
individuales de Expo. No hay evidencia para afirmar pérdida definitiva de estas
825 entregas ni para asegurar que no hubo otras alertas afectadas históricamente.

## Corrección recomendada y criterios de aceptación

1. Separar materialización de coincidencias y deduplicación en la RPC, conservando
   la restricción única y `ON CONFLICT` para carreras. Usar la variante medida
   como punto de partida, con pruebas de equivalencia sobre casos no vacíos.
2. Reducir trabajo restante antes del despliegue: preparar región/condición de
   plan por regla o perfil, y evaluar el índice de eventos para reglas exactas.
   Confirmar beneficio y coste de escritura con planes, no crearlo a ciegas.
3. Medir RPC completa bajo carga y lotes nuevos: p95 con margen frente a 8 s,
   sin duplicados y respetando todos los permisos/límites. No subir el timeout
   global: permitiría prolongar un plan que hoy tarda 33,7 s aun sin novedades.
4. Tras corregir, observar al menos un ciclo de catálogos: HTTP reales de la
   función, fallos parciales, outbox y timeouts. Cron `succeeded` no basta.
5. Como mejora de arquitectura, sustituir el barrido reiterado de 90 días por
   lotes con progreso transaccional y recuperación, contemplando eventos tardíos
   y reactivación de reglas. Es un cambio mayor que requiere pruebas propias.

No hace falta ampliar Small para abordar el plan demostrado. La incidencia no
cambia la tarifa horaria de Compute mientras se mantenga el mismo tamaño.

## Evidencias y verificación

- [Planes y logs agregados en JSON](alertas-timeouts-2026-11-24-evidencias.json).
- [Corrección anterior](computo-supabase-2026-11-18.md) y
  [diagnóstico del 14-11](incidencia-timeouts-supabase-2026-11-14.md).
- [Logs del proyecto](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/logs/explorer).
- [Timeouts de Supabase](https://supabase.com/docs/guides/database/postgres/timeouts).

Solo documentación y SELECT experimental local. Sin migración, despliegue,
cambios persistentes de configuración ni envíos manuales. `npx tsc --noEmit`
correcto (salida 0); JSON de evidencias válido y diff sin errores de whitespace.
