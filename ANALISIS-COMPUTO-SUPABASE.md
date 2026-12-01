# Análisis del gasto de cómputo en Supabase (QueFalta)

- **Fecha del análisis:** 2026-11-16
- **Proyecto:** QueFalta, ref `gkffvigcnsesbaihycay`, región eu-west-1, Postgres 17
- **Motivo:** el gasto de cómputo del proyecto llega a ~3 $
- **Alcance:** solo lectura (`pg_stat_statements`, `pg_stat_user_tables`, `pg_indexes`, advisors de rendimiento). No se modificó nada.
- **Plan de acción:** [PLAN-COMPUTO-SUPABASE.md](PLAN-COMPUTO-SUPABASE.md)

> Falta mirar la factura (Billing → Usage), que es la que dice si los 3 $ son horas de una instancia mayor que la gratuita o un add-on. Este análisis explica **dónde trabaja la base**, no qué línea concreta se factura.

---

## 1. Estado de la instancia

| Dato | Valor |
|---|---|
| Tamaño de la base | 7.673 MB |
| `shared_buffers` | 512 MB |
| `max_connections` | 90 |
| Conexiones abiertas en el momento | 33 |
| Estadísticas acumuladas desde | 2026-08-20 16:25 UTC |
| Tiempo total de ejecución acumulado | ~482.847 s (~134 h) |

La base es unas 15 veces más grande que la caché (`shared_buffers`), así que todo lo que no cabe en caché se lee de disco. Eso encarece sobre todo las escrituras masivas y las tablas grandes.

### Tablas más grandes

| Tabla | Filas | Tamaño | Seq scans | Index scans |
|---|---|---|---|---|
| `lidl_store_products` | 2.284.150 | 3.485 MB | 59 | 28,0 M |
| `catalog_product_embeddings` | 243.514 | 1.491 MB | 118 | 2,0 M |
| `carrefour_products` | 38.798 | 212 MB | 5.424 | 29,2 M |
| `catalog_products` | 239.897 | 159 MB | 3 | 4,4 M |
| `bonpreu_sync_products` | 42.872 | 158 MB | 16.687 | 0,7 M |
| `alcampo_products` | 18.062 | 144 MB | 5.227 | 11,1 M |
| `catalog_events` | 235.258 | 141 MB | 1.168 | 1,0 M |
| `bonpreu_products` | 25.195 | 122 MB | 5.727 | 4,0 M |

Solo `lidl_store_products` y `catalog_product_embeddings` suman ~5 GB, dos tercios de la base.

---

## 2. Consultas que más tiempo consumen

Datos de `pg_stat_statements`, ordenados por tiempo total.

| # | Consulta (origen) | Llamadas | Total (s) | Media (ms) |
|---|---|---|---|---|
| 1 | `UPDATE catalog_product_embeddings` (embedding, uno por producto) | 59.021 | 62.656 | 1.062 |
| 2 | `SELECT groups` + `group_members` + `profiles` (variante A) | 101.099 | 60.733 | 601 |
| 3 | `SELECT list_items` | 111.216 | 52.327 | 471 |
| 4 | `SELECT groups` + `group_members` + `profiles` (variante B, sin `user_id`/`joined_at`) | 93.494 | 36.481 | 390 |
| 5 | `SELECT purchases` + `groups` | 498.543 | 28.826 | 58 |
| 6 | RPC (llamada por payload JSON) | 12.122 | 23.536 | 1.942 |
| 7 | RPC con parámetro `p_li…` | 7.100 | 21.722 | 3.059 |
| 8 | Realtime: lectura del WAL (`wal->>type…`) | 1.840.684 | 14.490 | 7,9 |
| 9 | `select pg_sleep($1)` | 11.499 | 12.433 | 1.081 |
| 10 | `INSERT catalog_product_embeddings` | 3.255 | 11.550 | 3.548 |
| 11 | `SELECT carrefour_products` | 308.647 | 10.662 | 34,5 |
| 12 | RPC de catálogo (category_id, category_name, display_name…) | 641.169 | 10.285 | 16,0 |
| 13 | `INSERT lidl_store_products` (sync) | 109.315 | 8.076 | 73,9 |
| 14 | RPC de catálogo (category_name, display_name, id…) | 63.223 | 5.592 | 88,4 |
| 15 | RPC de catálogo (brand, category_name, display_name…) | 46.076 | 4.523 | 98,2 |

### Agrupado por foco

| Foco | Consultas | Tiempo (s) | % del total |
|---|---|---|---|
| App: grupos, listas, compras | 2, 3, 4, 5 | ~178.000 | ~37 % |
| Embeddings | 1, 10 | ~74.000 | ~15 % |
| RPC lentas | 6, 7 | ~45.000 | ~9 % |
| Catálogo (lecturas de la app/web) | 11, 12, 14, 15 | ~31.000 | ~6 % |
| Realtime | 8 | ~14.500 | ~3 % |
| `pg_sleep` | 9 | ~12.400 | ~3 % |
| Sync Lidl (inserts) | 13 | ~8.000 | ~2 % |

---

## 3. Hallazgos en detalle

### 3.1 Grupos, listas y compras (~37 %)
- La consulta de grupos con miembros y perfiles se lanza **~194.600 veces** en dos variantes casi idénticas, a 390–600 ms cada una. Las dos variantes indican que hay dos pantallas o hooks pidiendo prácticamente lo mismo.
- `purchases` se ha pedido **~498.500 veces**. Es un volumen muy alto para el número de usuarios: apunta a refrescos repetidos (al enfocar pantallas, al volver a primer plano, desde varias pantallas a la vez).
- **Los índices existen:** `group_members(group_id)`, `group_members(user_id)`, `group_members(group_id, user_id)`, `list_items(list_id)`, `list_items(in_cart)`, `list_items(added_by)`, `purchases(group_id)`, `purchases(completed_by, completed_at)`.
- **Hipótesis principal:** con los índices presentes, 400–600 ms en tablas pequeñas suele venir de las **políticas RLS**: `auth.uid()` sin envolver en `(select …)` o funciones de pertenencia evaluadas por cada fila embebida (groups → group_members → profiles). **Sin confirmar**: requiere `EXPLAIN (ANALYZE, BUFFERS)` como usuario `authenticated`.

### 3.2 Embeddings (~15 %)
- 59.021 `UPDATE` de una fila cada uno (PATCH de PostgREST por producto), a ~1,06 s y con **12,6 M de bloques leídos de disco**.
- 3.255 `INSERT` a ~3,5 s cada uno.
- La tabla tiene **6 índices**: `pkey`, `lookup_idx`, `seen_idx`, `gtin_idx`, `name_trgm_idx` (trigram) y `hnsw_idx` (vectorial, 512 dimensiones). Cada fila escrita actualiza todos, y el HNSW es el más caro.
- Contexto (CONTEXTO.md): el pipeline de embeddings está `active` desde el 2026-11-04, con el cron 17 cada 15 minutos. Los syncs semanales generan cola nueva cada lunes.

### 3.3 RPC lentas (~9 %)
- Dos funciones llamadas vía PostgREST tardan de media **1,9 s** (12.122 llamadas) y **3,1 s** (7.100 llamadas, primer parámetro `p_li…`).
- Falta identificar qué funciones son (probablemente búsqueda, comparador o listas) y obtener su plan.

### 3.4 Realtime (~3 %)
- La publicación `supabase_realtime` **solo incluye `public.group_pantry`** (despensa compartida, usada por `usePantryInventory`).
- Aun así, el poller ha hecho 1,84 M de lecturas del WAL. Recorre todo el WAL que genera la base, incluidos los millones de filas que escriben los syncs del catálogo.

### 3.5 `pg_sleep(1)` en bucle (~3 %)
- 11.499 llamadas a `pg_sleep` de ~1 s. No consume CPU, pero **mantiene ocupada una conexión e impide que la instancia esté ociosa**.
- Origen desconocido: probablemente un worker o script de espera (el esquema `comparator_strict` tiene `execution_control` / `execution_jobs`).

### 3.6 Syncs de catálogo e índices
- `lidl_store_products`: 2,28 M de filas, 3,5 GB. Es la tabla más grande y el sync de Lidl la reescribe por tienda (109.315 inserts registrados, 74 ms de media).
- **118 índices sin uso** según el advisor. La mayoría son los `*_gluten_unit_price_*` / `*_gluten_ppu_*` de cada súper, los de `hipercor_*` y los trigram de varios espejos. Cada sync tiene que mantenerlos.
  - Ojo: las estadísticas cuentan desde el 2026-08-20. Algunos pueden ser de funciones recientes (filtro sin gluten) o de la web. Comprobar antes de borrar.
- **2 claves foráneas sin índice** en `comparator_strict`: `execution_control.active_job_id` y `execution_jobs` (FK de budget).
- Auth tiene un **pool fijo de 10 conexiones** (advisor `auth_db_connections_absolute`). Conviene pasarlo a porcentaje.

---

## 4. Qué tipo de cambio requiere cada hallazgo

| Hallazgo | Supabase (SQL/panel) | Scripts del repo | Código de la app |
|---|---|---|---|
| 3.1 Grupos/listas/compras | RLS | — | Menos refrescos (opcional, JS → OTA) |
| 3.2 Embeddings | Gestión del índice HNSW | Escribir por lotes | — |
| 3.3 RPC lentas | Índices / reescritura | — | Probablemente no |
| 3.4 Realtime | Revisar publicación | — | Solo si se deja de usar en despensa (no recomendado) |
| 3.5 `pg_sleep` | Quizá | Casi seguro | — |
| 3.6 Índices / Lidl / Auth | Borrar índices, FK, pool | Sync de Lidl solo con cambios | — |

---

## 5. Limitaciones del análisis
- No se ha visto la factura ni el tamaño de instancia contratado.
- `pg_stat_statements` agrega desde el 20-ago: no distingue picos (lunes de syncs) de carga constante. Para eso, Reports → Database o resetear y medir por semanas.
- Las causas de 3.1 (RLS) y la identidad de las RPC de 3.3 son hipótesis pendientes de `EXPLAIN ANALYZE`.
- Los textos de consulta están normalizados (parámetros `$n`), así que no se ve qué usuario o pantalla lanza cada llamada.
