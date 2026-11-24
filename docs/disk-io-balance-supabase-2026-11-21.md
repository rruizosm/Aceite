# Disk IO Balance de QuéFalta — 21 de noviembre de 2026

Investigación de solo lectura del proyecto `gkffvigcnsesbaihycay`, mediante
el panel autenticado, el conector Supabase, SQL agregado y Metrics API.
Horas del informe en Madrid (UTC+1).

## Conclusión

El **99 % es saldo restante**, por lo que refleja una reserva de E/S casi
completa. No significa 99 % de ocupación, uso del disco ni saturación.
No se justifica ampliar compute, capacidad o IOPS por este valor.

La documentación actual define Disk IO Balance como el menor saldo restante
entre throughput e IOPS: 100 % corresponde a una reserva llena y 0 % a su
agotamiento. Observability presenta la media de la ventana; Infrastructure
presenta el mínimo muestreado de los últimos siete días. Ambos mostraban
99 % al consultar QuéFalta. La gráfica semanal permanecía cerca del 100 %.
Esto no acredita ausencia de cualquier pico entre muestras.

Fuente: [Compute and Disk](https://supabase.com/docs/guides/platform/compute-and-disk#choosing-the-right-compute-instance-for-consistent-disk-performance).
La búsqueda documental del conector devolvió texto antiguo sobre
`Disk IO % consumed`; se contrastó con la página oficial actual y la etiqueta
visible del panel para evitar invertir la interpretación.

## Evidencia del proyecto

Panel consultado alrededor de las **15:30**, ventana de Observability
del **20-11 15:30 al 21-11 15:30**:

| Indicador | Valor mostrado | Interpretación |
|---|---:|---|
| Estado | Healthy / ACTIVE_HEALTHY | Proyecto disponible |
| Compute | Small, 2 GB RAM | Sin cambio de tamaño |
| Disk IO Balance, media de 24 h | 99 % | Reserva casi completa |
| Disk IO Balance, mínimo muestreado de 7 días | 99 % | Sin agotamiento en la serie presentada |
| CPU, resumen de 24 h | 6 % | Sin carga alta sostenida en esa media |
| Memoria, resumen de 24 h | 62 % | No describe por sí sola todos los picos |
| Pico de conexiones de 24 h | 38 / 90 | Por debajo del límite |
| Disco utilizado | 55 %, 8,71 de 16 GB | Capacidad distinta del saldo de E/S |
| Tipo y provisión del disco | GP3, 3.000 IOPS, 125 MB/s | No equivale al rendimiento efectivo garantizado por Small |

En Infraestructura, ventana **14–21 de noviembre**, CPU mostraba 34 % y
memoria 73 %. La tarjeta actual de la instancia mostraba CPU 8 %, RAM 69 %
y 31/90 conexiones. Son agregaciones/instantes diferentes; no deben mezclarse.

SQL a las **15:29:43**: 28 conexiones cliente inactivas, sin otras consultas
cliente activas ni esperas de tipo Lock; a las **15:32:20**, 29 conexiones
cliente incluida la consulta diagnóstica, otra consulta cliente activa,
cero esperas Lock y cero sesiones idle-in-transaction. Son dos muestras,
no vigilancia continua. Base de datos de 8.103.103.635 bytes (~7,55 GiB).
El proceso Postgres conserva su arranque del 17 de septiembre.

Advisors de salud: **ningún aviso**. Los avisos de rendimiento existentes
incluyen dos claves foráneas sin índice y 116 índices sin uso registrado;
no prueban saturación y no se han eliminado índices.

Registros Postgres consultados con inicio y fin explícitos:
**20-11 15:30 → 21-11 15:30**, 1.162 entradas:

- **0** mensajes de statement timeout.
- **0** mensajes FATAL/PANIC y **0** warnings.
- Otra agrupación de la ventana móvil previa encontró cinco errores:
  tres validaciones de cierre de compra, un permiso de `record_app_activity`
  y una colisión de unicidad de Storage. No apuntan al agotamiento de E/S.

Esto describe los registros disponibles, no una tasa de errores de todas
las operaciones de la app. Tampoco se ha medido el p95 de las consultas.

Fuentes del proyecto: [Infraestructura](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/settings/infrastructure),
[Observability](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/observability),
[Database](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/observability/database)
y [registros](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/logs).

## Memoria: observación independiente

El informe Database mostró `Memory commitment` de **3,03 GB** con aviso
**SEVERE**. Es memoria prometida por el kernel (`Committed_AS`), distinta de
RAM física residente. No debe presentarse como 3 GB de RAM utilizados.

La primera lectura directa de Metrics API, a las **15:31:43**, respondió 200:
28,67 % de memoria disponible, **512,81 MiB de swap ocupados**, Postgres
disponible y exporter sin errores. La ocupación de swap por sí sola no
demuestra intercambio activo ni saturación de disco.

Una segunda lectura a las **15:33:37** confirma 30,34 % de memoria disponible
y **531,33 MiB de swap ocupados**. Entre las dos adquisiciones (114,706 s),
los contadores de swap aumentaron **68 páginas de entrada y 4.573 de salida**:
sí hubo intercambio activo en ese breve intervalo, sin demostrar actividad
sostenida durante todo el día. Los contadores de CPU avanzaron y las respuestas
no son una repetición íntegra de la misma muestra. CPU ocupada ~9,94 %,
incluido ~3,21 % de iowait, calculada por diferencias de contadores.

`Committed_AS` fue 3,04 GiB frente a `CommitLimit` de 1,90 GiB en la segunda
lectura. Esto respalda atender el aviso de compromiso de memoria, aunque no
equivale a RAM residente agotada ni demuestra un OOM. No recomendar bajar a
Micro con estos datos; estudiar conexiones y picos de memoria en un trabajo
específico si se pretende ajustar capacidad.

### E/S observada mediante diferencias de contadores

| Dispositivo del exporter | Lecturas/s | Escrituras/s | MiB/s totales | Tiempo ocupado | Espera media lectura / escritura |
|---|---:|---:|---:|---:|---:|
| `nvme0n1` | 70,61 | 17,97 | 2,75 | 3,42 % | 0,70 / 1,69 ms |
| `nvme1n1` | 67,96 | 5,17 | 5,32 | 3,45 % | 0,83 / 1,20 ms |

Cola media por dispositivo de ~0,080 y ~0,063 operaciones. No se suman los
dispositivos ni se presupone cuál contiene los datos sin consultar sus montajes.
Las tasas usan el tiempo entre adquisiciones; el exporter puede refrescar con
menor frecuencia, por lo que son aproximaciones del intervalo, no picos ni
p95. Estas muestras no muestran saturación del disco y son coherentes con
el saldo de E/S casi completo.

Fuentes: [Memory commitment](https://supabase.com/docs/guides/observability/reports#memory-commitment)
y [High swap usage](https://supabase.com/kb/troubleshooting/exhaust-swap).

## Alcance y siguiente criterio de actuación

Las gráficas Database de IOPS, throughput, conexiones, red y espacio no
cargaron en el panel; el resumen de infraestructura sí lo hizo. Metrics API
permite contrastar contadores de disco, memoria y swap, pero **no exporta
Disk IO Balance**. Los tiempos SQL acumulados de E/S tampoco permiten medir
latencias actuales: `track_io_timing` está desactivado en la captura.

Mantener Small con la evidencia actual. Investigar si el saldo de E/S cae
de forma persistente, aparecen esperas de disco, swap activo sostenido o
latencias/timeouts que coincidan con syncs. El aviso de compromiso de memoria
merece seguimiento separado antes de valorar bajar a Micro. No hay evidencia
en esta revisión para atribuir el 99 % a una consulta concreta ni para
afirmar que lleva meses exactamente igual.

No se han cambiado datos, esquema, cron, pipeline, índices, configuración,
compute ni facturación. Solo se añade documentación local. TypeScript
(`npx tsc --noEmit`) correcto.
