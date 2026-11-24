# Origen del cargo extra de Supabase — 19 de noviembre de 2026

Revisión de solo lectura del panel autenticado de la organización
`trnqzlirexddfnowcifm`, contrastada con el conector, las tarifas oficiales y los
diagnósticos del repositorio. No se han cambiado tamaño, disco, plan ni servicios.

## Conclusión

El extra de Compute procede de mantener **Small, 2 GB de RAM**, encendido.
El plan Pro aporta **10 USD de créditos de Compute por ciclo**, mientras que
Small cuesta **0,0206 USD por hora**, aproximadamente 15 USD al mes.
Al agotarse los créditos aparece la diferencia, que continúa acumulándose con
las horas de funcionamiento. No es un cargo calculado por tiempo de ejecución
de las consultas.

El origen del cambio de tamaño está documentado: el **17 de septiembre de 2026**
se amplió de Micro (1 GB) a Small (2 GB) durante una incidencia de presión de
memoria y E/S que afectaba al login y al catálogo. La revisión posterior registró
la recuperación. Véase
[la revisión tras el upgrade](incidencia-postgres-catalogo-2026-09-17.md).

## Desglose observado en Billing

Ciclo mostrado: **21 de octubre – 21 de noviembre de 2026**.
Importes en USD, correspondientes a la vista provisional al consultar el panel:

| Concepto | Acumulado mostrado |
|---|---:|
| Plan Pro | 25,00 USD |
| Small Compute, 704 horas | 14,50 USD |
| Créditos de Compute | −10,00 USD |
| **Compute neto adicional** | **4,50 USD** |
| Dominio personalizado | 9,64 USD |
| Disco GP3 adicional | 0,96 USD |
| **Current Costs** | **40,10 USD** |

La suma cuadra: **25 + 14,50 − 10 + 9,64 + 0,96 = 40,10 USD**.
El panel identifica `https://auth.quefalta.es` como URL del proyecto; el cargo
de dominio es un add-on separado de Compute.

Usage registraba una actualización de **705 horas / 14,52 USD**. Billing
mostraba **704 horas / 14,50 USD**. La diferencia es una hora de Small
(0,0206 USD); ambos paneles advierten de retrasos de actualización. Para el
desglose anterior se ha conservado el total coherente de Billing.

La sección `Projected Costs` mostraba **50,15 USD**. Ese valor es una estimación
del panel, no el cargo actual ni una factura cerrada. No se ha obtenido su
fórmula ni un desglose de esa proyección, por lo que no se atribuye su diferencia
a un servicio concreto. La última factura pagada listada, del 21 de octubre,
era de 40,62 USD; no se han inspeccionado sus partidas.

Fuentes del panel: [Billing](https://supabase.com/dashboard/org/trnqzlirexddfnowcifm/billing)
y [Usage](https://supabase.com/dashboard/org/trnqzlirexddfnowcifm/usage).

## Por qué el importe aumenta durante el ciclo

- 704 × 0,0206 = **14,5024 USD**; descontados 10 USD quedan **4,5024 USD**.
- Small acumula **0,4944 USD por cada 24 horas** encendido. Tras gastar los
  créditos, esa misma cantidad aumenta el extra diario.
- Los 10 USD cubren unas **485,4 horas, o 20,2 días de Small**. No cubren un
  mes completo en ese tamaño.
- Si Small permanece activo las 744 horas de un ciclo de 31 días, Compute
  suma **15,3264 USD brutos y 5,3264 USD netos**, antes de otras partidas.
- Los aproximadamente 3 USD descritos el 16 de noviembre son compatibles con
  un acumulado anterior de este mismo ciclo. Es una inferencia: no se ha
  recuperado una instantánea de Billing de aquel día.

Tarifas y créditos verificados en la
[documentación oficial de Compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute).

## Disco y servicios que no explican el extra de Compute

El disco provisionado es de **16 GB GP3**; Pro incluye 8 GB por proyecto.
Usage registra **5.640 GB-hora de exceso**: a 0,000171 USD/GB-hora son
0,96444 USD, coherentes con los **0,96 USD** mostrados. Se factura la capacidad
provisionada. Borrar filas no reduce por sí solo este importe; la documentación
indica que no se puede disminuir directamente el tamaño de disco.
[Tarifa de disco](https://supabase.com/docs/guides/platform/manage-your-usage/disk-size),
[restricciones de infraestructura](https://supabase.com/docs/guides/platform/compute-and-disk).

El conector y el panel muestran un proyecto activo y solo la rama principal,
sin bases adicionales de desarrollo. En Usage, los siguientes conceptos estaban
dentro de la cuota, con exceso cero:

| Uso | Observado | Incluido |
|---|---:|---:|
| Tráfico sin caché | 27,88 GB | 250 GB |
| Tráfico con caché | 5,73 GB | 250 GB |
| Almacenamiento de objetos/imágenes, media | 1,83 GB | 100 GB |
| Usuarios activos mensuales | 6.065 | 100.000 |
| Invocaciones de Edge Functions | 86.782 | 2.000.000 |
| Mensajes Realtime | 11.677 | 5.000.000 |
| Pico de conexiones Realtime | 22 | 500 |

## Efecto de las optimizaciones y posible ahorro

Las [correcciones del 18 de noviembre](computo-supabase-2026-11-18.md) reducen
trabajo SQL y latencia. El tamaño Small sigue contratado, por lo que la tarifa
horaria continúa siendo la misma. Su efecto económico potencial sería permitir
operar en un tamaño menor después de comprobar la carga real.

Micro tiene 1 GB y cuesta 0,01344 USD/hora; en 744 horas suma 9,99936 USD y
queda cubierto por los 10 USD. El ahorro aproximado frente a Small sería de
**5,33 USD en un ciclo completo de 31 días**, manteniéndose los cargos de disco
y dominio. Las tarifas de [Micro y Small](https://supabase.com/docs/guides/platform/compute-and-disk)
incluyen distintas capacidades de memoria y E/S.

No se recomienda bajar de tamaño basándose solo en una captura: el overview
mostraba CPU 5 %, RAM 64 %, disco 55 % y 31/90 conexiones, pero eso no mide los
picos ni separa memoria de procesos y caché. Además, existe la incidencia previa
en Micro. Antes de considerar el cambio hay que comprobar memoria, swap, E/S y
latencias durante uso normal y syncs. No se ha ejecutado un downgrade ni una
modificación de facturación.
