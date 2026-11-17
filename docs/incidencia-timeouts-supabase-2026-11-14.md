# Timeouts de Postgres en QuéFalta · 14 de noviembre de 2026

Entre el 7 de noviembre a las 13:20 y el 14 a las 13:20 (Madrid), Postgres registró **361 cancelaciones por `statement_timeout`**. La RPC `public.claim_price_alert_deliveries(integer)` causó **310 (85,9 %)**. Los otros 51 eventos corresponden a consultas de catálogo, materialización del comparador de Lidl y consultas administrativas.

## El procesador de alertas concentra los fallos

| Periodo de 24 horas, hora de Madrid | RPC HTTP 200 | RPC con timeout | Edge Function HTTP 503 | Otros timeouts SQL |
|---|---:|---:|---:|---:|
| 7–8 nov., 13:20–13:20 | 86 | 10 | 0 | 7 |
| 8–9 nov., 13:20–13:20 | 88 | 8 | 0 | 12 |
| 9–10 nov., 13:20–13:20 | 37 | 59 | 0 | 30 |
| 10–11 nov., 13:20–13:20 | 23 | 73 | 0 | 0 |
| 11–12 nov., 13:20–13:20 | 33 | 62 | 1 | 2 |
| 12–13 nov., 13:20–13:20 | 42 | 53 | 1 | 0 |
| 13–14 nov., 13:20–13:20 | 50 | 45 | 1 | 0 |
| **Total** | **359** | **310** | **3** | **51** |

El cron 18, `process-price-alerts-every-15-minutes`, encola una solicitud HTTP asíncrona. `pg_cron` registró **672/672 envíos correctos**. Los logs de `process-price-alerts` registraron **359 HTTP 200, 310 HTTP 500 y 3 HTTP 503**. El horario del cron y el número de ejecuciones coinciden. Para los 503 no aparece una llamada a la RPC en esas franjas de 24 horas que explique la diferencia. El cron mide el encolado, mientras que los logs de la función muestran el resultado del procesador.

Las 310 cancelaciones aparecen como `57014` en PostgREST y comparten `query_id = 2696582738182562958`. El rol de conexión `authenticator` tiene `statement_timeout = 8s`. En las últimas 24 horas, los 45 errores SQL coinciden uno a uno con 45 solicitudes HTTP 500 distintas de `POST /rest/v1/rpc/claim_price_alert_deliveries`. Hay 46 filas de gateway por un registro duplicado. Al sumar `response.origin_time` al inicio de cada solicitud, el final estimado queda entre 12 y 183 ms después del error SQL. La mediana del gateway fue **8,07 s** para los 500 y **7,14 s** para los 200 en esa última ventana. Incluso muchas llamadas que terminan quedan cerca del límite.

## Dónde se consume el tiempo

El contexto de error sitúa los **310** cortes en el `INSERT ... SELECT ... ON CONFLICT DO NOTHING` de la línea 7 del cuerpo PL/pgSQL, que cruza eventos del catálogo con reglas activas para crear entregas. En **299** casos Postgres registró el `INSERT` como contexto inmediato. En **11** registró el trigger `price_alerts_internal.enforce_free_delivery_limit` dentro de ese mismo `INSERT`. El `p_limit = 100` que pasa la Edge Function acota los grupos que recoge después. La fase anterior de generación vuelve a evaluar hasta 90 días en cada ejecución.

En la captura había **226.001 eventos dentro de esa ventana**, **149 reglas activas** y **10.261 entregas registradas**. El último `detected_at` era del **10 de noviembre a las 19:05** y el último `catalog_sync_status.synced_at` del **10 de noviembre a las 23:36**, ambos hora de Madrid. En las 24 horas anteriores a la captura, estos campos no mostraban eventos, marcas de sincronización ni entregas nuevas, aun con llamadas que dedican más de siete segundos al ciclo. Esta observación corresponde a esas tablas y no certifica el estado de los procesos externos de catálogo.

`EXPLAIN (FORMAT JSON)` del `INSERT` de producción muestra un bucle sobre las reglas y las tiendas, con búsquedas repetidas de eventos por `price_alert_events_store_type_idx`. Parte de los filtros de texto, región y ubicación se aplica sobre las filas recuperadas. La supresión de novedades masivas agrupa por separado unas 19.524 filas estimadas. La deduplicación de entregas ocurre al insertar, después de buscar coincidencias. Para candidatos que llegan al trigger puede repetirse la evaluación de permisos del plan gratuito. El plan es estimado. El estudio no midió tiempos por nodo ni constató la contribución de bloqueos, RAM o E/S a un fallo individual.

Al agotarse el tiempo se revierte la llamada y la función HTTP retorna antes de preparar las notificaciones. Ese ciclo pierde la oportunidad de materializar y procesar entregas. El número de notificaciones demoradas o perdidas no se conoce a partir de estos logs. Un HTTP 200 acredita que la función terminó, no cuántas notificaciones entregó.

## Las otras consultas

| Consulta o grupo | Timeouts | Concentración |
|---|---:|---|
| Lecturas de catálogo con `ean = ANY (...)` | 29 | 9 nov., entre las 13:01 y las 14:13. BonÀrea (7), Carrefour (7), Eroski (3), Alcampo, Consum y Sorli (2 cada uno), y Lidl por tienda, Mercadona, BM, Caprabo, Condis e HiperDino (1 cada uno). |
| Otras lecturas directas de catálogo | 11 | Carrefour (10) y Alcampo (1), el 9 nov. |
| RPC de búsqueda de Bonpreu y escritura de catálogo Carrefour | 2 | Una de cada tipo el 9 nov. El upsert de Carrefour expiró en `price_alerts_internal.capture_catalog_change`. |
| Lecturas paginadas de `lidl_comparator_products` | 6 | 7 nov., entre las 19:46 y las 19:48. GET de `service_role`, orden con paginación y 500 próximos a 8 s. El patrón coincide con el materializador de catálogo del comparador. |
| Agregaciones SQL administrativas sobre `lidl_store_products` | 3 | 7 nov. (1) y 12 nov. (2). Identificadores `-7038090926488978803`, `-2654879689782477870` y `5058878473770611814`. |

El 9 de noviembre se observan peticiones anónimas de catálogo que fallan en torno a 3 s, coherentes con el límite de ese rol. Los clientes del gateway incluyen navegador y Android. La concurrencia de errores de varias tiendas permite acotar un episodio, pero los logs revisados no permiten asignar todo el episodio a una sola versión de la app, a un sync ni a saturación de infraestructura. Lidl usa una vista que busca metadatos de una tienda por producto maestro. Queda por medir cuánto aporta esa búsqueda al coste de las páginas que fallaron.

## Prioridad de corrección y comprobación

1. Acotar el trabajo repetido de `claim_price_alert_deliveries`. Comparar en staging una evaluación por lotes publicados, con progreso transaccional y reintentos, frente a la revisión global actual. Cubrir eventos que se publican tarde o fuera de orden, activación de reglas, filtro regional, lotes masivos, límites gratuitos, deduplicación y reintentos. Medir un ciclo sin novedades y otro con un lote realista.
2. Contar los resultados HTTP de `process-price-alerts` y sus `57014` además del estado de `pg_cron`. Verificar que el percentil 95 de la RPC deja margen frente a 8 s y que una repetición del mismo lote no duplica entregas.
3. Revisar el episodio de EAN del 9 de noviembre y las seis páginas de Lidl como problemas independientes. Capturar cardinalidad, concurrencia y planes representativos antes de decidir cambios de índices o paginación.

Revisión en producción de solo lectura usando logs de Postgres, gateway y Edge Functions, definiciones e índices vivos, estadísticas acumuladas y `EXPLAIN` sin `ANALYZE`. La ventana de siete días se consultó por bloques contiguos de 24 horas. Los conteos describen los eventos visibles en la retención consultada. No se ejecutó la RPC que modifica entregas ni se cambió producción.

- [Logs del proyecto](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/logs/explorer)
- [RPC vigente en migraciones](../supabase/migrations/20261012191308_filter_new_arrival_alerts_by_keywords.sql#L125)
- [Edge Function que invoca la RPC](../supabase/functions/process-price-alerts/index.ts#L120)
- [Vista del comparador de Lidl](../supabase/migrations/20260905175806_lidl_comparator_multistore.sql#L23)
