# Alertas al publicar el catálogo — 24 de noviembre de 2026

Implementación en producción de QuéFalta (`gkffvigcnsesbaihycay`).
Migración **20261124213431**, `evaluate_price_alerts_on_catalog_publication`;
Edge Function **process-price-alerts v7**, activa desde aproximadamente las
**22:34:45 Madrid**. No requiere publicar la aplicación móvil.

## Comportamiento

1. Los triggers existentes conservan eventos de bajadas, ofertas y novedades
   durante las escrituras de productos. Esos eventos todavía no se evalúan.
2. Cuando el sync escribe su marcador explícito en `catalog_sync_status`, un
   trigger encola ese supermercado y el límite de publicación confirmado.
3. La base solicita al worker una ejecución HTTP asíncrona, tras el commit.
   El sync no ejecuta la búsqueda de alertas ni espera su resultado.
4. El worker evalúa los eventos sin procesar de ese supermercado, hasta el
   marcador confirmado. Trabaja por lotes completos, conservando la agrupación
   por actualización. Inserta las coincidencias nuevas y marca los eventos
   evaluados en la misma transacción.
5. Otra fase reserva/envía la outbox. Su RPC ya no consulta el histórico de
   coincidencias. Las repeticiones y los reintentos solo procesan trabajo pendiente.

El antiguo cron **process-price-alerts-every-15-minutes se ha retirado**.
`recover-price-alert-work` comprueba cada minuto si queda cola o entregas
reintentables mediante índices. No lee productos ni busca coincidencias y no
invoca la Edge Function cuando no hay trabajo. También permite recuperar una
solicitud HTTP perdida o una caída del worker.

Se usa la finalización explícita, no un contador de muchos productos escritos:
un sync interrumpido a mitad de publicación no confirma el lote. La semántica
del marcador actual se conserva: Carrefour lo registra tras publicar todas las
filas validadas de esa ejecución, también si el alcance del crawl era parcial,
antes de su fase larga de fichas nutricionales. Lidl lo registra tras cada
publicación de tienda. No se han cambiado los scrapers ni sus guardas.

## Estado duradero y límites

- `catalog_events.alerts_evaluated_at` marca exactamente qué eventos se han
  evaluado; índice parcial por supermercado/fecha/ID para los pendientes.
- `price_alerts_internal.sync_evaluations` guarda supermercado, marcador, progreso,
  eventos evaluados, entregas creadas y tiempo SQL acumulado. Un marcador repetido
  sin novedades no vuelve a evaluar. Si una reanudación publica eventos tardíos
  con la misma fecha, se recuperan sin depender de un cursor temporal que pudiera
  saltárselos.
- Cada llamada evalúa un lote completo. El worker procesa como máximo ocho
  lotes o unos 15 s de evaluación antes de atender envíos y solicitar continuidad.
  No se divide la creación de una notificación de regla/lote en trozos.
- `FOR UPDATE SKIP LOCKED` reclama trabajos/entregas; un advisory lock por
  supermercado serializa publicaciones solapadas. La restricción única y
  `ON CONFLICT` protegen frente a carreras. No se ha simulado concurrencia con
  dos conexiones PostgreSQL locales: el motor de regresión PGlite usa una.
- Evaluación y marcador se confirman atómicamente. Un error revierte ambos y
  deja el trabajo pendiente. Un fallo al encolar HTTP conserva la publicación
  y su trabajo para la recuperación.
- La ventana de 90 días, región, ubicación, tipo de regla, palabras, porcentaje,
  activación, plan y supresión de más de 400 altas se conservan. Las reglas nuevas
  se aplican a cambios posteriores; no se vuelve a examinar un evento ya evaluado
  al modificar preferencias de perfil.
- Las tablas nuevas están en el esquema interno, con RLS y acceso de service_role.
  Las RPC públicas nuevas son invokers, solo ejecutables por el worker. El secreto
  HTTP se lee de Vault dentro del servidor; no se copia al repositorio ni al cron.

La migración encola una recuperación inicial de los eventos ya publicados de
18 supermercados, con la misma elegibilidad y deduplicación. Es una recuperación
única de la incidencia previa, no un nuevo recorrido periódico del histórico.

## Pruebas antes del despliegue

- Regresión SQL de la migración real con **1.901 eventos sintéticos y 30 reglas**:
  equivalencia no vacía con la RPC anterior en Free y Plus; filtros de región,
  tienda, ubicación, palabras/nulos/espacios/comodines, fechas y 90 días;
  supresión masiva; deduplicación; claims caducados y privilegios.
- Casos nuevos: captura sin publicar, marcador anterior al evento, publicación
  completada, repetición, reanudación con eventos tardíos, separación de reintentos,
  recuperación en reposo sin HTTP y sustitución del cron.
- Cuatro pruebas del worker: autenticación, reposo, límite/continuación y error de
  evaluación. Otras siete regresiones de alertas existentes pasan. TypeScript correcto.
- Preflight SELECT del mayor lote histórico: **9.161 eventos**, **657,659 ms**,
  cero entregas nuevas. Es una lectura medida, no la duración de enviar pushes.

Comandos:

```sh
node scripts/test-event-driven-price-alerts-sql-local.mjs /ruta/absoluta/pglite/dist/index.js
node --test scripts/tests/price-alert-worker.test.mjs scripts/tests/price-alerts-ui.test.mjs
npx tsc --noEmit
```

## Verificación productiva

[Contadores, logs agregados y plan de preflight en JSON](alertas-por-publicacion-2026-11-24-verificacion.json).

La primera recuperación automática comenzó a las **22:35 Madrid**. A las
22:36:26 había 16 supermercados completados y dos en curso; **250.179 eventos**
evaluados y cero entregas duplicadas/nuevas. Los 36 resultados del worker
disponibles eran HTTP 200 sin timeout de transporte. Las primeras 294 RPC de
evaluación registraban **116,25 ms de media** y **2.254,68 ms máximos**, incluyendo
el marcado de eventos, frente al límite existente de 8 s.

Son muestras iniciales, no un p95 prolongado ni prueba de recepción en cada
dispositivo. Los advisors conservan sus avisos previos de seguridad/rendimiento,
sin nuevos tipos ni incrementos; salud sin avisos. Permisos verificados en vivo:
anon/authenticated sin acceso a evaluación o dispatch, service_role con acceso.
La definición viva de claim ya no contiene la selección histórica de candidatos.

Recuperación terminada a las **22:36:40 Madrid**: **18/18 supermercados y
268.910 eventos**, cero nuevas entregas, cero cambios en la outbox y cero eventos
publicados pendientes. En 368 RPC, media **98,78 ms**, máximo **2.254,68 ms**.
Los 46 workers terminaron HTTP 200. Logs de 22:34:31 → 22:39:07: cero statement
timeouts; las 363 RPC visibles de gateway fueron 200, con p95 **383,9 ms**. Los
contadores SQL y logs tienen distinta cobertura; no se inventan cinco resultados
HTTP adicionales para hacerlos coincidir.

A las 22:38:57, la RPC de evaluación devolvió `processed=false` y dispatch
devolvió NULL: no se solicitó ninguna ejecución HTTP en reposo. También se probó
el trigger real dentro de una transacción revertida: un evento sintético y la
repetición del marcador encolaron el supermercado; dispatch dejó su petición en
`net.http_request_queue` hasta el commit. Se hizo ROLLBACK, por lo que esa petición
no salió. Lectura independiente posterior: cero eventos sintéticos y cero trabajos
pendientes. No se ejecutó la evaluación de ese evento ni se creó un aviso de prueba.

## Archivos y reversión

- [Migración](../supabase/migrations/20261124213431_evaluate_price_alerts_on_catalog_publication.sql).
- [Worker](../supabase/functions/process-price-alerts/index.ts).
- [Regresión SQL](../scripts/test-event-driven-price-alerts-sql-local.mjs).
- [Rollback](../supabase/ops/rollback_event_driven_price_alerts.sql): retira el trigger
  y el cron nuevos, neutraliza las RPC de evaluación/continuación para mantener
  compatibilidad con v7, y restaura la claim y el timer anteriores. Conserva los
  marcadores/cola para diagnóstico. Solo usarlo ante una regresión: reintroduce
  el recorrido histórico que causaba los timeouts.
- El script legacy `schedule_price_alerts.sql` rechaza reinstalar el cron antiguo
  sobre un despliegue por publicación.

La tarifa y el tamaño Small permanecen iguales. No se ha enviado ningún push de
prueba ni ejecutado manualmente el procesador HTTP.

Referencia: [pg_net](https://supabase.com/docs/guides/database/extensions/pg_net)
confirma que las solicitudes HTTP se inician después del commit. Diagnóstico
anterior: [recurrencia de timeouts](incidencia-alertas-timeouts-2026-11-24.md).
