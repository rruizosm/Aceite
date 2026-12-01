# Tiendas y horarios de Consum y Charter

`sync-consum-stores.mjs` lee el localizador oficial y escribe las tiendas en
`stores` y un horario por fecha en `store_hours` (`chain='consum'`). No necesita
migraciones nuevas: usa `20261127172331`, `20261127183814` y `20261127183926`.

## Ejecutar

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run-consum-stores-sync.ps1
```

En el PC de Windows está registrada la tarea **«QueFalta - Sync Tiendas
Consum»**: cada lunes a las 07:10 (si el PC está apagado, al volver), con la
sesión iniciada, límite de 1 h y dos reintentos. Logs en
`scripts/logs/consum-stores-*.log`.

Prueba sin escribir (no necesita claves):

```powershell
$env:DRY_RUN='1'; node scripts/sync-consum-stores.mjs; Remove-Item Env:DRY_RUN
```

Variables: `MIN_STORES` (1000), `KEEP_DAYS` (60), `CONCURRENCY` (3),
`MAX_STORES` (solo en prueba), `OUTPUT_FILE` (JSON para revisar). Tarda unos
5 minutos. Desde un PC responde a Node; GitHub Actions no está probado.

## Fuentes

- `https://www.consum.es/get-map-list/block_otros_supermercados_consum/`: JSON
  AJAX con ID, coordenadas, teléfono, servicios y URL de cada tienda.
- Ficha `/supermercados/<slug>/`: `.div-direccion`, aviso
  `p.temporarily_closed`, semana en `#horarios_centro p.day` y «Horario
  especial» (`Abierto:` / `Cerrado:` con fechas). La localidad sale del JSON-LD.
- CartoCiudad (`geocoder/reverseGeocode`): código postal de las fichas que no lo
  traen. Si la tienda ya está guardada en el mismo punto, se reutiliza. En la
  muestra del 28-11-2026 acertó el código en 27 de 30 y la provincia en 30.

## Reglas

- `external_id`: ID del nodo de la web. `format`: `consum` o `charter`.
- `province` sale del código postal. La provincia que publica Consum tiene
  erratas y no se usa.
- `city`: la publicada; en tipo título si llega en mayúsculas. Las grafías
  distintas de un municipio se unifican en la web, no aquí.
- `phone`: solo fijos. Un móvil puede ser el personal de quien lleva la tienda.
- `has_parking` es `true` o vacío; `has_ready_meals` y `opened_on`, vacíos.
- «Cerrado temporalmente desde el X hasta el Y»: ambos incluidos.
  `status='temp_closed'` o `to_be_temp_closed`; un aviso ya pasado se ignora.
  Otro texto deja la tienda `temp_closed` sin fechas ni horarios.

## Cómo leer `store_hours`

Las filas son **generadas**, desde hoy hasta la última fecha especial que
publique alguna ficha (31-12 el 28-11-2026). Orden: cierre temporal, fecha
especial y semana genérica. La semana genérica sigue mostrando «abierto» en
días de cierre, así que nunca manda sobre los otros dos.

- `special_code`: `C` cierra y `FA` abre por horario especial,
  `TEMPORARY_CLOSING` cierre temporal, NULL semana normal.
- Un festivo nacional que la ficha no cita y que la semana marca como abierto
  queda **sin fila** (por ejemplo, el 6-12 en muchas tiendas Charter).
- `opens_2`/`closes_2`: segundo tramo. `00:00-23:59` se guarda hasta `24:00`.

## Guardarraíles

No escribe si hay menos de `MIN_STORES` tiendas publicables o menos del 98 % de
las publicadas, si falla o se rechaza más del 1 %, si más del 1 % tiene horarios
sin interpretar, si más del 3 % no es publicable, si el calendario está agotado,
si menos del 97 % tiene fila de hoy o si más del 10 % está cerrada. La escritura
no es transaccional: si falla a medias, repetir la ejecución.

En los últimos días de diciembre hay que comprobar que Consum publique las
fechas del año siguiente; si no, el calendario se queda corto.
