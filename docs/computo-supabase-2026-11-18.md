# Cómputo Supabase: revisión y correcciones del 18 de noviembre de 2026

> Actualización del 19-11: facturación comprobada. Small acumula 14,50 USD,
> con 10 USD de créditos: **4,50 USD netos de Compute** en el ciclo actual.
> Desglose, origen del upgrade y límites en
> [el análisis de facturación](facturacion-supabase-2026-11-19.md).

Proyecto `gkffvigcnsesbaihycay`, organización Pro. Revisión del documento
`ANALISIS-COMPUTO-SUPABASE.md` del 16 de noviembre, contrastada con código,
políticas y funciones vivas, planes autenticados y logs. Las dos correcciones
descritas aquí están aplicadas en producción; no requieren publicar la app.

## Carga de la base y factura son medidas distintas

Supabase factura Compute por tamaño de instancia y horas encendida,
independientemente del número de consultas. Los planes de pago incluyen créditos
de Compute por organización. Optimizar SQL reduce carga y latencia, pero no
reduce por sí solo esas horas. En la revisión inicial del 18-11 no se había
consultado la factura ni confirmado el tamaño contratado; la actualización
del 19-11 enlazada arriba resuelve esa atribución.
Fuente: [facturación de Compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute).

El tiempo acumulado de `pg_stat_statements` tampoco equivale a tiempo de CPU:
incluye esperas y `pg_sleep`. Una base mayor que `shared_buffers` no prueba que
cada acceso restante lea disco; también intervienen la caché del sistema y el
conjunto de datos realmente consultado.

## 1. Membresías resueltas una vez por lectura

La fase de agosto ya envolvió `auth.uid()` en las policies, pero quedó el helper
`is_group_member(id)` correlacionado por fila. Un `EXPLAIN ANALYZE` autenticado
con identidad sintética sin membresías descartó **26.690 grupos** mediante ese
helper, consumiendo 83.162 bloques de caché y unos 394 ms para devolver cero filas.

Migración aplicada: `20261118134356_cache_group_membership_in_read_policies.sql`.
El helper privado `private.current_user_group_ids()` obtiene exclusivamente las
membresías del JWT actual. Las policies SELECT de grupos, miembros, listas,
productos de lista y compras usan subconsultas no correlacionadas. Los productos
de lista reutilizan la visibilidad de `shopping_lists`, conservando el acceso del
creador a sus propias listas incluso después de salir del grupo.

| Muestra en producción, misma identidad sintética | Antes | Después | Bloques de caché antes → después |
|---|---:|---:|---:|
| Grupos con miembros y perfiles | 393,606 ms | 4,392 ms | 83.162 → 537 |
| Compras con grupo | 110,990 ms | 1,791 ms | 17.380 → 232 |

Son muestras de ejecución con cero filas visibles, no medias de toda la app ni
mediciones de usuarios reales. La consulta de productos filtrada por un grupo
inexistente ya era rápida (0,293 → 0,238 ms); no acredita una mejora representativa
de listas reales. La equivalencia de acceso con membresías se verificó localmente.

Pruebas SQL: siete identidades ficticias, cinco tablas, miembros compartidos,
usuarios ajenos, creador que abandona, listas personales, anon, revocación de
membresía, cambio de JWT y permisos del helper. No se cambiaron las policies de
escritura ni la visibilidad de perfiles. Los advisors conservan sus avisos previos.

## 2. Alertas de precio: selección de candidatos

La RPC lenta con `p_limit` es `claim_price_alert_deliveries(integer)`. En las
24 horas hasta las **14:56 del 18-11, hora de Madrid**, sus 96 ejecuciones de la
Edge Function `process-price-alerts` terminaron en HTTP 500, con una duración media
de 12.040 ms. En la consulta general de Postgres había 98 cancelaciones por
timeout; no todas se han atribuido individualmente a esta RPC. El diagnóstico
del 14-11 ya documentó la relación entre esta RPC y los timeouts.

El SELECT de generación, sin insertar ni ejecutar el procesador, tardó 7.769 ms.
El plan mezclaba reglas exactas, por palabras y novedades en un OR, y llamaba a
`keyword_tokens_match` por cada candidato. Añadir únicamente NOT EXISTS para
entregas existentes no resolvió ese coste.

Migración aplicada: `20261118135601_split_price_alert_candidate_queries.sql`.
Se separan cinco ramas disjuntas por tipo de regla/evento mediante UNION ALL,
permitiendo aprovechar los índices existentes. LIKE ALL conserva la búsqueda
de todos los tokens, incluidos espacios, nulos y comodines, sin llamar a una
función SQL por producto. Se excluyen las parejas ya materializadas antes de
INSERT; ON CONFLICT se conserva para carreras entre workers.

- Preflight del nuevo SELECT: **1.793 ms**; lectura del SELECT extraído de la
  función ya desplegada: **3.250 ms**. Hay variación de carga entre muestras.
- Comparación en una misma instantánea: **4.543 candidatos nuevos en ambas
  versiones, cero diferencias** con EXCEPT ALL en ambos sentidos. La consulta
  original además volvía a proponer 9.218 parejas ya materializadas.
- Pruebas locales de la RPC completa: 1.901 eventos y 30 reglas; equivalencia
  con y sin paywall, trigger de plan gratuito, palabras/nulos/espacios/comodines,
  región, tienda, ubicación, activación, sync finalizado, ventana de 90 días,
  supresión de más de 400 altas, lotes acotados, reintentos y deduplicación.
- El acceso a la RPC sigue limitado a `service_role`. Se conserva el cron y la
  lógica de reserva/envío. No se invocó manualmente la RPC de escritura ni se
  enviaron notificaciones de prueba en producción.

La medición del SELECT no incluye INSERT, triggers, reserva ni envío HTTP.
El primer ciclo automático posterior al despliegue, previsto a las **15:00 del
18-11, hora de Madrid**, terminó en **HTTP 200**; la Edge Function registró
42.126 ms para el proceso completo. Esto acredita que el procesador terminó,
no la recepción de cada push en los dispositivos. La evolución debe medirse con
más ciclos y carga real, además del estado del cron.
El contador acumulado de la llamada RPC pasó de 7.100 a 7.101, y su tiempo total
de 21.721.749,8 a 21.725.342,9 ms: **3.593,1 ms de SQL para ese único ciclo
correcto**, incluyendo materialización, triggers y reserva.

## Otros hallazgos del documento original

- Las otras RPC quedan identificadas: `catalog_cheaper_products_v7` (~1,9 s
  históricos), `search_mercadona_products`, `search_carrefour_products` y
  `search_alcampo_products`. El comparador requiere un estudio separado con
  parámetros representativos; no se ha reescrito aquí.
- El contador de UPDATE individual de embeddings seguía en **59.021**, y
  `pg_sleep` en **11.499**, igual que el 16-11. No prueban actividad reciente.
- El pipeline de embeddings está **paused desde el 17-11 a las 10:01 CET** por
  el guardarraíl: 300 trabajos previstos de 2.919 productos, 10,28 % frente al
  límite del 10 %. El cron 17 sigue habilitado, pero respeta la pausa. No se ha
  reactivado ni eliminado HNSW. El materializador ya es incremental e idempotente.
- Las 118 alertas de índices sin uso no justifican borrarlos en bloque. Hay
  índices de filtros recientes y cobertura de claves foráneas. Los dos avisos de
  FK en `comparator_strict` y el pool absoluto de Auth no explican la carga
  demostrada en grupos y alertas.
- Lidl continúa siendo el siguiente foco para medir escrituras y WAL durante un
  sync real. No se han eliminado datos de tiendas ni alterado Realtime.
- `fetchMyGroups` ya comparte peticiones en vuelo. Dos variantes SQL no prueban
  por sí solas una duplicación en la versión actual. El número bruto de compras
  acumulado debe contrastarse con actividad reciente antes de introducir cachés.

## Verificación y reversión

TypeScript correcto y 10 pruebas existentes de grupos/alertas correctas. Las
pruebas SQL usan PGlite 0.3.14 instalado únicamente en una carpeta temporal:

```sh
node scripts/test-group-read-policies-sql-local.mjs /ruta/absoluta/pglite/dist/index.js
node scripts/test-price-alert-candidates-sql-local.mjs /ruta/absoluta/pglite/dist/index.js
npx tsc --noEmit
```

Reversión preparada en `supabase/ops/rollback_group_read_policies.sql` y
`supabase/ops/rollback_price_alert_candidate_queries.sql`. Revisar posibles
cambios posteriores antes de ejecutarlos. Los nombres de las migraciones locales
coinciden con las versiones registradas en Supabase.
