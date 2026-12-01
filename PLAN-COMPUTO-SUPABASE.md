# Plan de mejora del cómputo en Supabase (QueFalta)

Diagnóstico del 2026-11-16 sobre el proyecto `gkffvigcnsesbaihycay`, con `pg_stat_statements` acumulado desde el 2026-08-20 (~483.000 s de ejecución en total). Base de 7,7 GB con `shared_buffers` de 512 MB: casi todo lo que no cabe en caché se lee de disco.

| # | Foco | Tiempo acumulado | % aprox. |
|---|------|------------------|----------|
| 1 | Grupos / listas / compras (app) | ~178.000 s | 37 % |
| 2 | Embeddings (`catalog_product_embeddings`) | ~74.000 s | 15 % |
| 3 | Llamadas RPC lentas (1,9–3 s) | ~45.000 s | 9 % |
| 4 | Realtime (poller del WAL) | ~14.500 s | 3 % |
| 5 | `pg_sleep(1)` en bucle | ~12.400 s | 3 % |
| 6 | Syncs de catálogo (Lidl, Carrefour…) y 118 índices sin uso | resto | — |

---

## F0 — Confirmar qué se factura (sin código)
- [ ] Billing → Usage: ¿los ~3 $ son horas de cómputo (Micro / Small) o un add-on? Anotar el tamaño de instancia.
- [ ] Reports → Database: ver si hay picos de CPU los lunes (syncs) o carga constante (app).
- [ ] Guardar una foto de `pg_stat_statements` y resetearlo (`select pg_stat_statements_reset();`) para medir cada fase por separado.

## F1 — Pantallas de grupos, listas y compras (mayor impacto)
Hay índices en `group_members(group_id)`, `group_members(user_id)`, `list_items(list_id)` y `purchases(group_id)`, y aun así las consultas tardan 390–600 ms. La sospecha principal son las **políticas RLS**: `auth.uid()` evaluado por fila, o una función de pertenencia (`is_group_member`…) que se ejecuta por cada fila embebida (groups → group_members → profiles).
- [ ] `EXPLAIN (ANALYZE, BUFFERS)` de la consulta de grupos simulando un usuario (`set role authenticated` + `request.jwt.claims`).
- [ ] Reescribir las políticas con `(select auth.uid())` y funciones `security definer stable` que devuelvan el conjunto de grupos del usuario una sola vez.
- [ ] En la app: menos refrescos. La consulta de grupos se lanza ~194.000 veces y la de `purchases` ~498.000. Revisar los refetch al volver a primer plano, el foco de pantalla y las pantallas que piden lo mismo dos veces (hay dos variantes casi idénticas de la consulta de grupos). Cachear con un TTL corto.
- [ ] Opcional: una RPC `get_my_groups()` que devuelva grupos + miembros + perfiles en una sola consulta plana.
- **Éxito:** media < 50 ms y llamadas diarias a la mitad.

## F2 — Embeddings
59.021 `UPDATE` sueltos a ~1,06 s (12,6 M de bloques leídos) y 3.255 `INSERT` a 3,5 s. La tabla tiene 6 índices, entre ellos un HNSW de 512 dimensiones y un trigram, y cada fila escrita los actualiza todos.
- [ ] Escribir por lotes (upsert de 500–1.000 filas) en vez de un PATCH por producto.
- [ ] Recargas masivas: `drop index catalog_product_embeddings_hnsw_idx` → carga → recrear el índice con `maintenance_work_mem` alto.
- [ ] Solo reembeber si cambia `content_hash` (ya se filtra en el WHERE: comprobar que el script no envía filas sin cambios).
- [ ] Revisar si `name_trgm_idx` y `seen_idx` se usan; si no, quitarlos.
- [ ] Lanzar los embeddings fuera de la ventana de syncs del lunes.

## F3 — RPC lentas
- [ ] Identificar las dos llamadas `pgrst_call` de 1,9 s (12.122 llamadas) y de 3 s (7.100 llamadas, parámetro `p_li…`) con `pg_stat_statements` + `pg_proc`.
- [ ] `EXPLAIN ANALYZE` de cada una; añadir índices o reescribirlas. Probablemente sean la búsqueda o el comparador.

## F4 — `pg_sleep(1)` en bucle
11.499 llamadas. Ocupan una conexión y despiertan la instancia, lo que impide que esté ociosa.
- [ ] Buscar el origen: `grep -r "pg_sleep"` en el repo (scripts, edge functions, `comparator_strict.execution_*`, cron).
- [ ] Sustituir el bucle de espera por `pg_cron`, una cola con aviso, o un intervalo más largo.

## F5 — Realtime
Solo publica `public.group_pantry`, pero el poller ha hecho 1,84 M de consultas sobre el WAL. El WAL que generan los syncs de catálogo (millones de filas) también lo tiene que recorrer.
- [ ] Confirmar que la app usa Realtime de verdad en la despensa; si no, quitar la tabla de la publicación.
- [ ] Si se usa, valorar un canal *broadcast* desde un trigger, que no depende del WAL.

## F6 — Syncs de catálogo e índices
- [ ] Borrar los 118 índices sin uso, empezando por los `*_gluten_*` y los `hipercor_*`. Comprobar antes que no los usa ningún endpoint de la web o del comparador, porque las estadísticas cuentan desde el 20-ago.
- [ ] Indexar las 2 FK sin índice de `comparator_strict` (`execution_control.active_job_id` y `execution_jobs` budget).
- [ ] `lidl_store_products` (2,28 M filas, 3,5 GB): escribir solo las filas cuyo precio o disponibilidad cambien, en lugar de reescribir todo cada semana.
- [ ] Mantener los syncs escalonados el lunes, sin solapes.
- [ ] Auth: pasar el pool de conexiones a porcentaje (advisor `auth_db_connections_absolute`).

## F7 — Medir y decidir el tamaño de la instancia
- [ ] Tras F1–F5, una semana de datos con `pg_stat_statements` reseteado.
- [ ] Si la CPU media baja con holgura, valorar bajar de instancia. Si la base sigue creciendo por encima de la RAM, valorar archivar histórico (`*_price_history`, `catalog_events`).

---

**Orden recomendado:** F0 → F1 → F4 → F2 → F3 → F5 → F6 → F7. F1 y F4 son lo que más pesa en el día a día; F2 y F6 afectan sobre todo a los picos semanales.
