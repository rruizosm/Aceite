# Supabase: cómputo del nuevo ciclo — 24 de noviembre de 2026

> Continuación: [incidencia de alertas diagnosticada](incidencia-alertas-timeouts-2026-11-24.md).
> Plan de deduplicación con coste excesivo; variante SELECT medida, sin desplegar.

Revisión de solo lectura de QuéFalta (`gkffvigcnsesbaihycay`), organización
Pro `trnqzlirexddfnowcifm`. Panel autenticado de Billing, Usage e Infrastructure,
conector Supabase, SQL agregado y documentación oficial. Horas en Madrid.
No se ha cambiado infraestructura, facturación, datos, funciones ni cron.

## Resultado

Los **1,75 USD son el coste bruto de 85 horas de Small**. Billing muestra
**−1,75 USD de Compute Credits** y **0 USD netos de Compute**. No se han
agotado los 10 USD de créditos del ciclo; quedan aproximadamente 8,25 USD.

El ciclo actual es **21-11-2026 → 21-12-2026**. La igualdad es exacta antes
del redondeo: `85 × 0,0206 = 1,751 USD`. Son tres días y trece horas
contabilizadas, no únicamente 72 horas. No se ha recuperado la hora exacta de
inicio del ciclo; los paneles pueden tardar hasta una hora en actualizarse.

Supabase factura el tamaño del servidor por hora encendida, independientemente
del uso de la base de datos. Optimizar consultas reduce carga y latencia, pero
no reduce esta tarifa manteniendo Small.
[Documentación oficial](https://supabase.com/docs/guides/platform/manage-your-usage/compute).

## Billing y previsión

Instantánea consultada aproximadamente a las 15:15 del 24-11:

| Concepto | Mostrado |
|---|---:|
| Pro | 25,00 USD |
| QuéFalta Small, 85 h | 1,75 USD |
| Compute Credits aplicados | −1,75 USD |
| **Compute neto actual** | **0,00 USD** |
| Custom Domain | 1,16 USD |
| Disco GP3 adicional | 0,12 USD |
| **Current Costs** | **26,28 USD** |
| Projected Costs del panel | 49,14 USD |

El total actual cuadra: `25 + 1,75 − 1,75 + 1,16 + 0,12 = 26,28`.
Realtime, funciones, usuarios, tráfico y Storage muestran cero coste neto.
La última factura listada, del 21-11, figura pagada por 50,26 USD. No se han
abierto sus partidas ni comprobado impuestos. La proyección de 49,14 USD es
una estimación del panel, sin fórmula/desglose recuperados; no se equipara al
cálculo base siguiente ni se atribuye su diferencia a un concepto concreto.

Si permanecen las mismas tarifas, un único Small y el disco/dominio actuales
durante los 30 días del ciclo (720 h), sin otros excesos ni impuestos:

| Concepto | Cálculo para 720 h | Estimación |
|---|---|---:|
| Small bruto | 720 × 0,0206 | 14,83 USD |
| Créditos | −10 | −10,00 USD |
| **Compute adicional neto** | 14,832 − 10 | **4,83 USD** |
| Pro | 25 | 25,00 USD |
| Dominio | 720 × 0,0137 | 9,86 USD |
| Disco, 8 GB adicionales | 720 × 8 × 0,000171 | 0,98 USD |
| **Total base calculado** | Suma sin redondeos intermedios | **40,68 USD** |

Small acumula **0,4944 USD/día bruto**. Los 10 USD cubren aproximadamente
20,2 días. Los 1,75 USD actuales forman parte de los 14,83 USD estimados;
no hay que sumarlos de nuevo. Micro ahorraría aproximadamente **4,83 USD en
este ciclo completo**: sus 9,68 USD brutos quedarían dentro del crédito.

Fuentes: [Compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute),
[dominio](https://supabase.com/docs/guides/platform/manage-your-usage/custom-domains),
[disco](https://supabase.com/docs/guides/platform/manage-your-usage/disk-size).

## Configuración y cuotas actuales

- Un proyecto, sin ramas adicionales ni réplicas de lectura. Small seleccionado:
  **2 GB**, **0,0206 USD/h**; GP3 de **16 GB**, 8 GB incluidos.
- Uso de disco: **8,76/16 GB**, tarjeta al 56 %. No confundir capacidad de disco
  con Storage de imágenes. Los 680 GB-h de exceso coinciden con 8 × 85 horas.
- Egress: **3,665/250 GB**; cacheado: **0,062/250 GB**.
- Storage medio: **3,768/100 GB**. Las imágenes no generan un exceso actual.
- Usuarios activos: **530/100.000**; funciones: **9.462/2.000.000**.
- Realtime: **4.054/5.000.000** mensajes; pico de conexiones **20/500**.
- Logs ingeridos: **2,363/20 GB**; consultados: **14,846/2.000 GB**.
  Todos esos conceptos figuran sin exceso. La alerta general de exceso en Usage
  apunta al disco provisionado, **0,12 USD**, no a un sobrecoste de consultas.

Fuentes del proyecto: [Billing](https://supabase.com/dashboard/org/trnqzlirexddfnowcifm/billing),
[Usage](https://supabase.com/dashboard/org/trnqzlirexddfnowcifm/usage),
[Infrastructure](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/settings/infrastructure).

## Rendimiento: incidencia separada del importe

El proyecto figura `ACTIVE_HEALTHY` y los advisors de salud no devuelven avisos.
Esto no significa que todas las operaciones funcionen correctamente.

Consulta agregada de logs Postgres en la ventana explícita **23-11 14:00 →
24-11 14:00 Madrid** (24 horas): **1.247 entradas**, **70 cancelaciones por
statement timeout**, cero mensajes FATAL, PANIC u «out of memory».
De esos 70, **66** contienen `claim_price_alert_deliveries` en la consulta o
contexto SQL; cuatro quedan sin atribuir. Las 66 identificadas abarcan del
23-11 20:45:13 al 24-11 13:45:16 Madrid.

La mejora del 18-11 permitió un primer ciclo correcto, pero esta nueva ventana
confirma que el procesador vuelve a sufrir timeouts. No se ha establecido la
causa de esta recurrencia ni comprobado la recepción de notificaciones. Merece
una investigación específica; no se ha ejecutado manualmente el procesador ni
modificado su cron. No explica un coste por hora mayor mientras siga Small.
[Revisión anterior](computo-supabase-2026-11-18.md).

Infrastructure muestra en su tarjeta CPU **24 %**, RAM **77 %** y **34/90**
conexiones. La ventana semanal presenta otros agregados (CPU 49 %, memoria
75 %, Disk IO Balance 99 %); no se mezclan con el instante de la tarjeta.
No se han medido p95, picos completos ni RAM/swap actuales mediante Metrics API.
La [revisión del 21-11](disk-io-balance-supabase-2026-11-21.md) ya documentó
swap y compromiso de memoria. No bajar a Micro basándose en el importe o una
captura: el ahorro sería pequeño y existe un antecedente de fallo en Micro.

SQL a las 15:16:50 Madrid: Postgres conserva el arranque del **17-09**,
`max_connections=90`, `shared_buffers=512MB`, base **7.781 MB** según
`pg_size_pretty`. Una muestra anterior contó 29 conexiones cliente inactivas y
otras dos activas, una con espera IO. Son muestras, no carga sostenida.

## Criterio

Mantener Small con la evidencia actual. El importe de Compute es normal y está
compensado por créditos. La prioridad técnica observada es investigar la
recurrencia de timeouts de alertas antes de evaluar una reducción de capacidad.
No se justifican un upgrade ni un downgrade solo por los 1,75 USD.

Verificación local: `npx tsc --noEmit` correcto (código de salida 0).
