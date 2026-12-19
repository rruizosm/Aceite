# QuéFalta: análisis de Supabase y plan de actuación

**Fecha del análisis:** 7 de diciembre de 2026.  
**Estado de las medidas:** propuestas; ninguna aplicada en producción durante esta investigación.  
**Objetivo:** explicar el aumento de E/S y errores, documentar las evidencias y ordenar las actuaciones para reducir la carga y prevenir nuevas incidencias.

Este documento consolida la investigación de Supabase y el CSV aportado posteriormente. Describe las capturas indicadas a continuación; no presenta una nueva comprobación en tiempo real.

Investigación de solo lectura del proyecto `gkffvigcnsesbaihycay`. Horas de
este informe en Europe/Madrid (UTC+1). Ventana principal de logs:
**6 de diciembre 15:57 → 7 de diciembre 15:57**. Métricas directas:
**16:01:40 → 16:02:59**. Última muestra SQL: **16:03:50**.

## Resumen ejecutivo

El principal problema confirmado es el coste de las búsquedas por EAN sin
índice. El aumento de tráfico con indicios de automatización distribuida
multiplica esas consultas y coincide con presión de memoria y lectura.
El cierre incorrecto de Postgres explica gran parte del tramo de errores
de API, pero su causa aún no está demostrada.

| Hallazgo | Evidencia | Certeza |
| --- | --- | --- |
| Búsquedas EAN costosas | 18 tablas sin índice EAN; recorrido completo de Carrefour confirmado | Confirmado |
| EAN domina las lecturas registradas | 91,5 % del conjunto de consultas desde el reinicio; 99,04 % de las filas del CSV | Confirmado para esas muestras |
| Aumento fuerte del tráfico | +70 % en 24 h; 379.343 peticiones de una misma firma web | Confirmado |
| Automatización distribuida | 6.661 IP distintas en los GET EAN de esa firma | Probable; actor e intención sin verificar |
| Presión de lectura y memoria | 78 MiB/s de lectura; RAM disponible 15,6–19,3 %; swap activo | Confirmado en 79,4 s |
| Reinicio tras cierre incorrecto | Logs de arranque y recuperación de 15:50:52 a 15:52:10 | Confirmado |
| Agotamiento de Disk IO Budget | No se obtuvo el saldo ni la serie histórica | Pendiente |
| OOM como causa del cierre | No hay evidencia previa al reinicio que lo confirme | Pendiente |
| Recuperación de la alerta Data API | Último chequeo de salud sin avisos | Confirmado en el corte, sin acreditar resolución definitiva |

**Orden recomendado:** contener la carga automática y añadir índices EAN con
validación, investigar el cierre en paralelo, optimizar las consultas
secundarias y dimensionar compute con nuevas mediciones.

## Alcance y fuentes

- Proyecto de Supabase: `gkffvigcnsesbaihycay`, región `eu-west-1`.
- Logs agregados de API Gateway y Postgres, con ventanas explícitas.
- Chequeos de salud, seguridad y rendimiento del conector Supabase.
- Metadatos de índices, actividad, configuración y estadísticas de consultas.
- Un plan `EXPLAIN` de Carrefour, sin ejecutar la consulta de productos.
- Dos capturas autenticadas de Metrics API.
- CSV `SQL query.csv`, suministrado por el propietario; 20 filas.
- Contexto del repositorio e informes anteriores para evitar atribuir esta
  incidencia a trabajos ya corregidos.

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

## Avisos adicionales de Supabase

Estos avisos proceden de la captura inicial de advisors. Deben revisarse
por su finalidad; no se ha demostrado que expliquen el pico principal.

| Aviso | Severidad | Elementos afectados | Interpretación y medida |
| --- | --- | ---: | --- |
| Función SECURITY DEFINER ejecutable por anon | Warning | 1 | `assign_web_slugs`; revisar exposición y coste como se describe en el plan |
| Protección de contraseñas filtradas | Warning | 1 | Revisar la configuración de Auth como tarea separada |
| Funciones SECURITY DEFINER ejecutables por authenticated | Warning | 8 | Auditar autorización y necesidad de privilegios; no todas implican un acceso indebido |
| Extensión en esquema public | Warning | 1 | `pg_trgm`; revisar dependencias y ubicación antes de cualquier traslado |
| Conexiones de Auth con valor absoluto | Info | 1 | Límite observado de 10; revisarlo si se cambia compute |
| RLS habilitado sin políticas | Info | 32 | Puede ser intencional en tablas internas que no deben exponer filas |
| Claves foráneas sin índice de cobertura | Info | 2 | En `comparator_strict.execution_control` y `execution_jobs`; priorizar según uso real |
| Índices sin uso registrado | Info | 381 | No eliminarlos automáticamente; las estadísticas se reiniciaron y pueden no cubrir su uso habitual |

La alerta crítica de salud inicial se trata en el diagnóstico y se había
despejado en la última revisión. Los tres ámbitos de chequeo inicial
(seguridad, rendimiento y salud) devolvieron cobertura completa.

Fuentes de los avisos: [funciones SECURITY DEFINER públicas](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable),
[funciones para authenticated](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable),
[contraseñas filtradas](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection),
[RLS sin políticas](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy),
[claves foráneas](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys)
e [índices sin uso](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index).

## Plan de actuación

Las prioridades indican orden de trabajo, no plazos comprometidos.
Todas las actuaciones de esta sección están **pendientes**. Las medidas
sobre web, base de datos e infraestructura requieren cambios distintos y
deben validarse por separado.

### Prioridades y responsables propuestos

| Prioridad | Actuación | Responsable propuesto | Resultado esperado |
| --- | --- | --- | --- |
| P0, durante una incidencia activa | Contener peticiones automáticas y concurrencia | Web / backend | Menos consultas simultáneas llegando a Postgres |
| P1, primera corrección estructural | Indexar búsquedas EAN, empezando por Carrefour | Base de datos | Evitar recorridos completos para búsquedas selectivas |
| P1, en paralelo | Recuperar eventos de infraestructura y saldo histórico de E/S | Infraestructura / soporte Supabase | Determinar la causa del cierre y si hubo agotamiento de presupuesto |
| P1, en paralelo | Revisar exposición y coste de `assign_web_slugs` | Backend / seguridad | Justificar sus permisos y evitar trabajo público innecesario |
| P1, después de la contención | Cachear comparaciones por EAN y contexto comercial | Web / backend | Reutilizar resultados entre peticiones equivalentes |
| P2 | Revisar `list_items` con autenticación real | App / base de datos | Reducir el coste por lectura de listas sin alterar permisos |
| P2 | Resolver permisos, proyecciones y otros timeouts | App / backend | Corregir errores independientes |
| P2 | Reevaluar compute y observabilidad | Infraestructura | Capacidad ajustada a la carga restante |

### P0. Contener el tráfico y evitar trabajo automático innecesario

1. Confirmar qué versión de la web y qué rutas generan las consultas de la
   firma observada. El referer y el User-Agent no bastan para atribuirlas.
2. Evitar lanzar comparaciones completas o consultas a todos los supermercados
   al abrir páginas donde el visitante todavía no ha solicitado esa información.
3. Limitar la concurrencia global y por operación, cancelar solicitudes
   obsoletas y agrupar peticiones equivalentes que estén en curso.
4. Si hay reintentos, usar espera progresiva y un límite; impedir que un
   error o reinicio desencadene una nueva oleada de consultas.
5. Evaluar límites de consumo en un endpoint o capa que intervenga antes de
   Postgres, con una respuesta controlada cuando se supere el límite.

La clave anon es pública. Un límite solo en JavaScript del navegador se
puede eludir, y una defensa únicamente por IP pierde eficacia con miles
de direcciones. Si se introduce un endpoint controlado, revisar también
qué acceso directo permanece expuesto en la Data API y qué clientes lo
necesitan. No revocar acceso global a catálogos sin comprobar dependencias
de la app, la web y los syncs.

**Validación:** menos GET/POST EAN y concurrencia efectiva ante una carga
comparable, menor tiempo SQL y ausencia de degradación de navegación,
listas y compra. Contabilizar OPTIONS por separado.

**Reversión:** conservar la versión anterior de la web/backend y un
mecanismo para retirar límites que bloqueen clientes legítimos. La
contención no debe depender de ampliar permisos de datos.

### P1. Añadir índices EAN adecuados

1. Priorizar **Carrefour**, seguido de Consum, Eroski, BM, HiperDino y
   Alcampo por su posición en las muestras de lectura.
2. Diseñar índices B-tree para las condiciones reales. Un índice sobre
   `ean` es un candidato; un índice parcial de productos publicados
   puede reducir tamaño si el plan real puede utilizar su predicado.
3. En catálogos por centro o tienda, evaluar índices compuestos con la
   ubicación y el EAN según las consultas existentes. No asumir el mismo
   diseño para las 18 tablas.
4. Comprobar el plan de las consultas parametrizadas de PostgREST: un
   índice parcial puede no resultar utilizable en determinados planes
   genéricos si el predicado de publicación es un parámetro.
5. Preparar una creación compatible con tráfico productivo. Cuando se
   utilice `CREATE INDEX CONCURRENTLY`, ejecutarlo mediante una vía que
   admita operación fuera de una transacción y gestionar posibles índices
   inválidos si falla.
6. Crear y verificar progresivamente; evitar construir todos los índices
   simultáneamente durante un pico de lectura.

No se propone ningún índice UNIQUE: la existencia de EAN repetidos y de
variantes por ubicación requiere conservar la semántica comercial.

**Validación:** comparar planes y `EXPLAIN (ANALYZE, BUFFERS)` en un entorno
o ventana controlados. Esta última variante ejecuta la consulta; no lanzarla
repetidamente sobre producción durante la incidencia. Cubrir EAN existente,
inexistente, varias alternativas, productos no publicados y las ubicaciones
pertinentes. Verificar los mismos resultados y una reducción clara de
bloques y duración por llamada. Para búsquedas selectivas se espera acceso
por índice; no exigirlo a consultas masivas donde un recorrido pueda ser
una elección legítima del planificador.

**Reversión:** los índices son aditivos, pero su construcción consume E/S y
espacio. Preparar la retirada individual si perjudican el servicio y
revisar cualquier índice inválido tras una interrupción. Documentar la
migración aplicada y su correspondencia con el repositorio.

### P1. Cachear resultados de comparación

- Usar una clave que contemple EAN, supermercado, tienda/centro y zona
  cuando esos campos cambien disponibilidad o precio; incluir idioma u
  otras opciones si alteran el contenido.
- Preservar el EAN como texto, incluidos ceros iniciales. No convertirlo a
  número al construir claves o agrupar peticiones.
- Reutilizar consultas equivalentes y cachear también resultados vacíos
  durante un plazo acotado para evitar búsquedas repetidas sin coincidencias.
- Definir frescura e invalidación vinculadas a la publicación del catálogo;
  no mantener precios/promociones caducados para reducir carga.
- Compartir únicamente respuestas de catálogo destinadas a ser públicas.
  Las respuestas de listas o perfiles necesitan su propio aislamiento por
  usuario/grupo y no deben entrar en una caché pública.

**Validación:** medir aciertos de caché, llamadas SQL evitadas, recuperación
tras publicar un catálogo y ausencia de cruces de precio/disponibilidad
entre zonas o centros. Los resultados vacíos deben recuperarse cuando se
publique un producto nuevo.

**Reversión:** disponer de una forma de invalidar la caché y desactivar su
uso ante respuestas incorrectas; mantener límites de concurrencia en el
camino sin caché para que esa reversión no provoque otra oleada.

### P1. Investigar el cierre incorrecto

Recuperar los eventos de infraestructura y métricas de **15:40 a 16:00
del 7 de diciembre de 2026**, hora de Madrid, incluyendo:

- Mínimo y serie de Disk IO Balance; no solo la media de 24 horas.
- RAM disponible, swap-in/out, CPU/iowait, conexiones y colas de disco.
- Eventos de reinicio, mantenimiento o cambio de tamaño.
- Evidencia de terminación por memoria o fallo del host anterior al arranque.

Si el panel y los logs de proyecto no permiten atribuir el cierre,
consultar a soporte Supabase con el identificador de proyecto y ese
intervalo. Una captura posterior con `oom_kill=0` no permite descartar un
OOM ocurrido antes de reiniciarse los contadores.

**Validación:** causa respaldada por eventos o una declaración explícita de
que continúa sin determinarse. No dar por resuelto el origen solo porque
la API vuelve a responder.

### P1. Revisar exposición y coste de assign_web_slugs

El advisor inicial detectó que `public.assign_web_slugs` es SECURITY
DEFINER y ejecutable por anon; además, 12 timeouts la mencionan. Esto
justifica comprobar quién necesita ejecutarla, sus límites de entrada y
el trabajo que realiza. No prueba que haya sido abusada ni que explique
el cierre de Postgres.

Si debe usarse solo desde un proceso de publicación, preparar el ajuste
de permisos y la ruta autorizada tras comprobar los consumidores reales.
No cambiarla a SECURITY INVOKER ni revocar permisos a ciegas si eso rompe
el flujo vigente.

**Validación:** pruebas de acceso permitido/rechazado según el diseño,
publicación de slugs correcta y coste acotado ante entradas válidas y
vacías. Mantener una vía de reversión del cambio de permisos.

### P2. Revisar list_items

La forma costosa une `list_items` con `shopping_lists`, filtra por
`group_id` y ordena por `created_at`. El CSV solo aporta cuatro llamadas.

- Capturar su plan con el contexto autenticado y los permisos reales.
- Revisar selectividad, índices existentes, unión, ordenación y subconsultas
  introducidas por las políticas RLS.
- Contrastar con la corrección de membresías del 18 de noviembre para
  evitar reintroducir trabajo ya resuelto.
- Determinar si el coste procede del plan, de RLS, de la caché fría o de
  una combinación; el CSV por sí solo no permite decidirlo.

**Validación:** menor coste con listas de tamaños representativos, resultados
idénticos y pruebas de aislamiento entre grupos. No eliminar RLS ni ampliar
visibilidad para acelerar la consulta.

### P2. Resolver errores independientes y dimensionar

- Identificar las llamadas que originaron los 44 errores de
  `set_list_items_in_cart` y el de `record_app_activity`. Comprobar si
  provienen de un cliente, una prueba o un script antes de cambiar permisos.
- Revisar la proyección `price_format` y el contrato del RPC que la devuelve.
- Corregir las consultas administrativas que pidieron columnas inexistentes.
- Clasificar los 51 timeouts de otras formas y las cuatro búsquedas RPC.
- Medir nuevamente después de contener tráfico e indexar. Valorar compute
  mayor si persisten RAM disponible baja, swap activo, latencia o consumo
  sostenido de presupuesto, con coste y efecto revisados por el propietario.

Un aumento de compute puede servir de mitigación si el servicio sigue
fallando. No sustituye a corregir las búsquedas completas. Ampliar espacio
de disco tampoco resuelve por sí solo el coste de esas consultas. En esta
investigación había espacio libre y no se cambió infraestructura.

## Comprobación posterior y criterios de cierre

Guardar una captura anterior y otra posterior con la misma definición de
métricas. No sumar contadores separados por un reinicio o reset: usar
diferencias dentro de un periodo continuo y registrar `stats_reset`.

| Área | Qué comprobar | Condición para considerar la medida eficaz |
| --- | --- | --- |
| API Gateway | GET/POST, OPTIONS, rutas y firma de tráfico por separado | Menor trabajo hacia la base de datos con tráfico comparable |
| EAN | Plan, bloques por llamada, duración y timeouts por queryid | Reducción clara del coste y conservación de resultados |
| API | 5xx por ruta y errores sufridos por la app | Sin repetición de episodios persistentes de errores |
| Memoria | Disponible y evolución de swap-in/out | Mejora frente al punto de partida y ausencia de intercambio sostenido problemático |
| Disco | Lecturas/s, throughput, colas, esperas y saldo de E/S | Presupuesto que se recupera o deja de agotarse, sin degradación asociada |
| Listas | Plan autenticado, latencia y aislamiento | Menor coste sin cambios de permisos ni mezcla de grupos |
| Estabilidad | Arranques y eventos de infraestructura | Sin cierres inesperados repetidos y causa anterior documentada |

No se dispone de una línea base de p95/p99 que permita fijar un objetivo
numérico de latencia validado. Establecerlo al medir los flujos reales.
Como propuesta de aceptación, observar al menos un ciclo de publicación
de catálogo y un periodo de tráfico alto después de las correcciones;
esta vigilancia todavía no se ha realizado ni se ha programado.

**Estado al cerrar este documento:**

- [x] Diagnóstico de lectura y memoria documentado.
- [x] Tráfico y errores agrupados con ventanas explícitas.
- [x] Ausencia de índices EAN y plan de Carrefour comprobados.
- [x] CSV contrastado por queryid y reconciliado.
- [x] Alerta de salud despejada en la última captura de la investigación.
- [ ] Contención y caché implementadas y verificadas.
- [ ] Índices EAN aplicados y planes/resultados comparados.
- [ ] Causa del cierre incorrecto investigada con datos previos al arranque.
- [ ] Consulta de list_items y errores secundarios revisados.
- [ ] Seguimiento posterior suficiente para confirmar estabilidad.

## Anexo: detalle de las 20 consultas del CSV

Las lecturas se calculan como bloques × 8 KiB. Las filas son formas de
consulta, no productos ni usuarios. Las variantes con igual supermercado
se distinguen por queryid.

| Queryid | Tabla | Llamadas | Lecturas (MiB) | MiB por llamada | Filtro EAN |
| --- | --- | ---: | ---: | ---: | --- |
| `5848595908074398022` | `carrefour_products` | 125 | 6331,48 | 50,65 | Sí |
| `8671139517453166590` | `consum_products` | 182 | 1646,36 | 9,05 | Sí |
| `8496428203597020145` | `eroski_products` | 197 | 1433,69 | 7,28 | Sí |
| `-4495379699272163636` | `bm_products` | 179 | 1375,95 | 7,69 | Sí |
| `-4386599088818099616` | `hiperdino_products` | 116 | 1261,39 | 10,87 | Sí |
| `-5727480234608418647` | `alcampo_products` | 190 | 1230,04 | 6,47 | Sí |
| `-2049404979394119786` | `caprabo_products` | 194 | 1010,88 | 5,21 | Sí |
| `-592819046977197822` | `dia_products` | 200 | 827,21 | 4,14 | Sí |
| `7343243723276233108` | `condis_products` | 126 | 712,53 | 5,66 | Sí |
| `1000043574756374651` | `sorli_products` | 127 | 597,09 | 4,70 | Sí |
| `6545693465948322734` | `mercadona_products` | 127 | 531,74 | 4,19 | Sí |
| `-8174531906945704015` | `sorli_products` | 70 | 444,87 | 6,36 | Sí |
| `476402108709196872` | `condis_products` | 70 | 373,97 | 5,34 | Sí |
| `7062963150522917013` | `aldi_products` | 197 | 358,16 | 1,82 | Sí |
| `7951302399111742500` | `bonpreu_products` | 128 | 335,46 | 2,62 | Sí |
| `-2850228596753838916` | `mercadona_products` | 72 | 275,80 | 3,83 | Sí |
| `-6652532536763227603` | `lidl_products` | 200 | 215,38 | 1,08 | Sí |
| `7360035790985285382` | `eljamon_products` | 194 | 211,95 | 1,09 | Sí |
| `-1724589363105224784` | `ametller_products` | 126 | 190,90 | 1,52 | Sí |
| `-7778716298034785888` | `list_items` | 4 | 187,47 | 46,87 | No |

**Integridad del origen:** SHA-256 del CSV
`eb430820cf2ae2504d8bbc3f8b65872f8260ccd7263c46f1a59ebd8134f55d96`.

## Evidencia y límites de la investigación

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
despliegues. Solo documentación local. `npx tsc --noEmit` fue correcto en la investigación original; la consolidación no modifica código de la app.

