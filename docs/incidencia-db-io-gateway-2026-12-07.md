# Incidencia de E/S, Postgres y API Gateway — 7 de diciembre de 2026

Documento consolidado con el análisis completo, detalle del CSV y plan de
actuación: [Análisis de Supabase y plan de actuación](analisis-supabase-y-plan-de-actuacion-2026-12-07.md).

Investigación de solo lectura del proyecto `gkffvigcnsesbaihycay`. Horas de
este informe en Europe/Madrid (UTC+1). Ventana principal de logs:
**6 de diciembre 15:57 → 7 de diciembre 15:57**. Métricas directas:
**16:01:40 → 16:02:59**. Última muestra SQL: **16:03:50**.

## Diagnóstico

El principal cuello de botella confirmado es la búsqueda de productos por
EAN sin índice, bajo un aumento fuerte de tráfico web con indicios de
automatización distribuida. Esas consultas recorren tablas completas,
concentran el 91,5 % de los bloques leídos por las consultas registradas desde
el reinicio y explican 138 de los 205 statement timeouts de la ventana.
Hay presión real de lectura y memoria; no se ha podido obtener el porcentaje
actual ni la serie histórica del Disk IO Balance.

Postgres arrancó a las **15:50:52**, indicó que el cierre anterior no había
sido correcto y necesitó recuperación hasta las **15:52:10**. Esto explica
un tramo importante de indisponibilidad de la API. No se ha demostrado qué
provocó el cierre: no atribuirlo a OOM, al presupuesto de E/S ni a un actor
concreto sin evidencias adicionales de infraestructura.

Supabase mostró inicialmente una alerta crítica de Data API: **15,83 % de
5.131 peticiones** fallando en dos periodos consecutivos de cinco minutos.
La comprobación posterior de salud terminó completa y **sin avisos**. Esto
acredita recuperación del indicador, no resolución del tráfico ni de las
consultas costosas.

## Disk IO Budget y memoria

Dos lecturas de Metrics API separadas **79,4 segundos**:

| Indicador | Resultado |
| --- | ---: |
| Lecturas del volumen `/data` (`nvme1n1`) | 967 operaciones/s; **78,0 MiB/s** |
| Escrituras del volumen de datos | 9 operaciones/s; 0,28 MiB/s |
| Tiempo ocupado del volumen de datos | 35,8 % |
| Espera media de lectura / escritura | 1,43 / 1,99 ms |
| Cola media del volumen de datos | 1,40 operaciones |
| RAM disponible | **15,6 % → 19,3 %** |
| Swap ocupado | aproximadamente **582 → 584 MiB** |
| Incremento de swap-in / swap-out | **5.110 / 11.633 páginas** |
| CPU en iowait durante el intervalo | **15,8 %** |
| Espacio disponible en `/data` en la primera lectura | 6,63 GB de 16,87 GB |

La carga medida es principalmente de lectura. El intercambio de memoria
está activo; no se deduce únicamente de la ocupación de swap. Las latencias
medias del intervalo no demuestran saturación continua del dispositivo ni
excluyen picos anteriores. Hay espacio libre: capacidad y presupuesto de E/S
son variables distintas.

La RAM observada (~2 GB) y `max_connections=90` coinciden con el Small
documentado previamente. La documentación oficial actual publica **22 MB/s
de throughput sostenido para Small**, por debajo de lo medido. Esto es
compatible con consumo del presupuesto de ráfaga si se mantiene la carga.
No se ha vuelto a confirmar la etiqueta de compute en Infrastructure.

**Disk IO Balance mide saldo restante: 100 % lleno, 0 % agotado.** No se
puede concluir que se agotó a partir de los timeouts o de estas dos muestras.
El exporter consultado no incluye ese saldo, y el panel web accesible pedía
iniciar sesión. La revisión del 21 de noviembre al 99 % es histórica y no
describe la incidencia actual.

Fuentes oficiales: [Compute and Disk](https://supabase.com/docs/guides/platform/compute-and-disk#choosing-the-right-compute-instance-for-consistent-disk-performance),
[Metrics API](https://supabase.com/docs/guides/observability/metrics) y
[High swap usage](https://supabase.com/kb/troubleshooting/exhaust-swap).
El buscador documental del conector seguía devolviendo una versión antigua
de Compute and Disk; se contrastó con la página oficial actual.

## Errores de Postgres

En la ventana principal:

- **205 statement timeouts** (`57014`): 138 búsquedas por EAN, 12 consultas
  de `assign_web_slugs`, 4 búsquedas RPC y 51 SELECT de otras formas. La
  clasificación es textual y las categorías son excluyentes.
- Carrefour concentra **91 timeouts por EAN**, además de dos consultas de
  otras formas que mencionan su tabla. La agrupación por primera relación
  atribuye 92 a `carrefour_products` y otro a `search_carrefour_products`.
- **204 FATAL `57P03`** de conexiones rechazadas durante el arranque:
  202 «not accepting connections» y dos «starting up».
- **44 errores de permisos** de `set_list_items_in_cart` y uno de
  `record_app_activity`, concentrados a las **11:11:13**. Son llamadas
  PostgREST; no se ha identificado al emisor ni se han ampliado permisos.
- Una llamada PostgREST solicitó `pgrst_call.price_format`, inexistente en
  el resultado. Dos errores de columnas (`w.product_id`, `h.store_id`) vienen
  de `mgmt-api` con rol postgres; no demuestran migraciones ausentes del cliente.
- Dos cancelaciones por petición del usuario, dos conexiones perdidas y una
  validación de cierre de compra. No hay PANIC en la agrupación recuperada.

La última muestra SQL tenía **44 conexiones cliente**, cero esperas Lock,
cero sesiones idle-in-transaction y cero deadlocks registrados desde el
reinicio. No es una medición de los picos del día.

`pg_stat_statements` se reinició a las **15:50:52**. En la lectura posterior:

- 34.089 llamadas y 4.855.484 bloques compartidos leídos.
- Búsquedas `ean = ANY (...)`: **6.167 llamadas**, 4.441.278 bloques,
  **91,5 % de los bloques leídos** y aproximadamente 67 % del tiempo total
  de ejecución registrado.
- En una muestra anterior, una forma de consulta EAN de Carrefour acumulaba
  137 ejecuciones, 912.833 bloques leídos y 620 ms de media.

Los bloques compartidos leídos significan lecturas hacia los buffers de
Postgres y pueden servirse desde la caché del sistema operativo; no son una
medición directa de bytes físicos del SSD. Los contadores cubren solo el
periodo desde el reinicio y no representan las 24 horas completas. El
reinicio también deja fría la caché, lo que puede amplificar las lecturas.

La inspección de metadatos confirmó **18 tablas base de catálogo con EAN
sin ningún índice válido que incluya esa columna**. `EXPLAIN`, sin ejecutar
la consulta de productos, confirma **Seq Scan de Carrefour** para
`WHERE ean = ANY (...) AND published=true LIMIT 5`. Un LIMIT pequeño no
evita recorrer la tabla cuando el EAN no aparece o hay pocas coincidencias.

## Aumento de API Gateway

Ventanas consecutivas de 24 horas, con corte a las 15:57 Madrid:

| Ventana | Peticiones | Firma Chrome 155 Linux | HTTP 5xx |
| --- | ---: | ---: | ---: |
| 4 → 5 de diciembre | 444.636 | 103 | 7 |
| 5 → 6 de diciembre | 449.224 | 32.782 | 8 |
| 6 → 7 de diciembre | **763.649** | **379.343** | **982** |

El total creció **70,0 %** respecto a la ventana anterior. La firma
`Chrome/155.0.0.0` en Linux supone **49,7 % del total**. Se observa un salto
marcado desde las **10:51 del día 7** en las búsquedas EAN; de 11:00 a
15:57 la firma genera aproximadamente 50.000–88.000 peticiones por hora.

Sus consultas EAN incluyen **131.356 GET desde 6.661 IP distintas** y
**138.177 OPTIONS desde 6.858 IP distintas**. Los grupos principales llevan
referer `https://quefalta.es/` y redes como UAB code200, EGIHosting y Subnet
Digital LLC. El patrón apunta a automatización distribuida consumiendo los
catálogos y su comparación. **UA y referer son declarados por el cliente**:
no prueban identidad, intención maliciosa ni ejecución del código oficial.
No se conservan IP individuales en la evidencia local.

El tráfico de app móvil suma 216.504 peticiones; el de `node`, 75.216. Hay
39.403 con UA Googlebot, cuya identidad no se verificó. El tráfico legítimo
y los syncs también aportan carga, pero no explican el salto de la firma
web señalada.

Hay **229.428 OPTIONS** totales. Son preflight CORS y aumentan el volumen de
Gateway; no equivalen a otras tantas consultas SQL. El trabajo de base de
datos se relaciona con los GET/POST posteriores. El número de entradas de
Gateway por sí solo no mide la E/S de Postgres.

De los 982 HTTP 5xx, **829** se concentran entre las **15:50 y 15:52**,
coincidiendo con el reinicio y reconexión de los servicios. Los errores
afectan también a grupos, listas y otros endpoints de la app. A las
16:00–16:01 se registraron cero 5xx en los logs consultados.

## Medidas prioritarias propuestas, sin aplicar

1. **Contener el consumo automático de las búsquedas EAN**. Limitar la
   concurrencia, evitar cargas de comparaciones innecesarias al abrir una
   página y cachear resultados compartidos por EAN/tienda/zona. Valorar un
   endpoint de comparación con caché y límites antes de Postgres. La clave
   anon es pública: controles solo en el navegador o bloqueo de un único
   User-Agent no protegen contra consultas directas.
2. **Añadir índices EAN adecuados a las tablas consultadas**, empezando por
   Carrefour y las que más bloques leen. Evaluar `(ean) WHERE published`
   para catálogos nacionales y las claves de ubicación correspondientes
   donde se filtra tienda/centro. Preparar una creación compatible con
   tráfico productivo y comprobar el plan real de PostgREST; no crear todos
   de golpe en plena carga ni ampliar permisos para resolver estos síntomas.
3. **Investigar el cierre no limpio** con eventos de infraestructura/soporte
   y la serie histórica de Disk IO Balance, RAM y swap de las 15:40–16:00.
   El `oom_kill=0` del exporter es posterior al arranque y no descarta un OOM
   anterior si los contadores se reiniciaron.
4. **Reevaluar compute después de contener tráfico e indexar**. Aumentarlo
   puede ser una mitigación temporal si continúa la incidencia, pero este
   análisis no justifica comprar disco o IOPS sin corregir los recorridos
   completos y confirmar el saldo de E/S. Si persiste el exceso sostenido,
   dimensionar con métricas nuevas y el coste autorizado por el propietario.
5. Revisar por separado las llamadas de permisos, la proyección
   `price_format`, los timeouts de slugs y las consultas de otras formas.
   No se ha observado `claim_price_alert_deliveries` entre los timeouts de
   esta ventana; no reinstalar el scheduler antiguo de alertas.

## Contexto adicional: CSV aportado por el propietario

El archivo `SQL query.csv` contiene 20 formas de consulta, 2.824 ejecuciones,
2.502.694 bloques compartidos leídos y 946 escritos. Usando bloques de 8 KiB
como en esta instancia, representan **19,09 GiB de lecturas hacia los buffers
de Postgres y 7,39 MiB de escrituras atribuibles a estas consultas**. No son
bytes físicos nuevos en disco, tamaño de resultados ni volumen de datos
descargado. Las escrituras de esta vista tampoco incluyen por sí solas todo
el WAL o las escrituras de procesos de fondo del servidor.

**19 de las 20 consultas filtran por EAN y concentran el 99,04 % de los
bloques leídos del CSV.** Este porcentaje describe solo las filas exportadas;
no sustituye el 91,5 % calculado antes sobre todas las consultas registradas.

| Consulta | Ejecuciones | Lecturas (MiB de bloques) | MiB por ejecución |
| --- | ---: | ---: | ---: |
| Carrefour por EAN | 125 | 6.331,5 | **50,65** |
| Consum por EAN | 182 | 1.646,4 | 9,05 |
| Eroski por EAN | 197 | 1.433,7 | 7,28 |
| BM por EAN | 179 | 1.375,9 | 7,69 |
| HiperDino por EAN | 116 | 1.261,4 | 10,87 |

Carrefour por sí solo supone **32,38 %** de las lecturas del archivo. Los
doce queryid que se pueden contrastar con la muestra anterior coinciden y
todos tienen contadores menores en el CSV. Es compatible con una captura
anterior dentro del mismo ciclo de estadísticas, pero el CSV no incluye
fecha de extracción ni `stats_reset`: no permite fechar el periodo, calcular
MiB/s ni sumar sus cifras a las del informe sin duplicar carga potencialmente.

Hay un **foco secundario**: la consulta de `list_items` con unión a
`shopping_lists`, filtro por `group_id` y orden por `created_at` acumula
**187,47 MiB en cuatro ejecuciones (46,87 MiB por ejecución)**. Debe revisarse
su plan con el contexto autenticado real, las políticas RLS y los índices de
la unión/ordenación. El CSV no prueba cuál de ellos causa el coste y no
justifica retirar controles de acceso.

El archivo refuerza la prioridad de corregir las búsquedas EAN, empezando
por Carrefour. No resuelve la causa del cierre incorrecto ni confirma por sí
solo el saldo de Disk IO Budget o la identidad del tráfico. Sus cálculos y
SHA-256 se incorporan al JSON de verificación, sin modificar el original.

## Evidencia y alcance

[Verificación agregada](incidencia-db-io-gateway-2026-12-07-verificacion.json):
conteos, ventanas, consultas normalizadas, planes y métricas calculadas.
Solo contiene agregados y metadatos técnicos; no incluye claves, JWT,
direcciones IP individuales, URLs crudas de usuarios ni datos de cuentas.
Las consultas independientes tienen pequeños desfases y la ingestión de
logs puede incorporar entradas tardías. Las cifras se refieren a los cortes
indicados y no acreditan vigilancia continua.

Fuentes del proyecto: [Logs](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/logs),
[Observability](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/observability)
y [Infrastructure](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/settings/infrastructure).

No se han cambiado datos, esquema, índices, cron, configuración, compute ni
despliegues. Solo documentación local. `npx tsc --noEmit` correcto.
