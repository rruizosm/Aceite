# Tiendas y horarios de Dia

`sync-dia-stores.mjs` lee el buscador oficial
(`https://www.dia.es/tiendas/buscador-tiendas-folletos`) y escribe las tiendas
Dia en `stores` y un horario por fecha en `store_hours` (`chain = 'dia'`). No
necesita migraciones propias.

## Ejecutar

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-dia-stores-sync.ps1
```

La tarea de Windows «QueFalta - Sync Tiendas Dia» lo lanza cada lunes a las 06:45.
Una ejecución dura unos 12 minutos y deja un log en `scripts/logs/`.

Prueba sin escribir:

```powershell
$env:DRY_RUN='1'; node scripts/sync-dia-stores.mjs
```

Variables: `MIN_STORES` (2300), `KEEP_DAYS` (60), `CONCURRENCY` (3, máximo 6),
`OUTPUT_FILE` (guarda el resultado en JSON), `MAX_STORES` (solo con `DRY_RUN=1`).

Pensado para un PC: el catálogo de dia.es recibe `403` en GitHub Actions. Estas
rutas no se han probado desde Actions. Se ejecuta con `fetch` de Node sin
cabeceras propias.

## Fuente

| Recurso | Contenido |
|---|---|
| Página del buscador, `input#gz` | URL del fichero de tiendas (cambia de versión) |
| `tiendas.vNNNN.json.gz` | `idTienda`, `codigoTienda`, `tipoTienda` (0 Dia, 1 Clarel), `posicionX` (latitud), `posicionY` (longitud) |
| `buscadorTiendas.html?action=buscarInformacionTienda&id=<idTienda>` | Ficha: dirección, teléfono, horarios, festivos, servicios y cierres |

## Reglas

- `external_id` = `codigoTienda`. Clarel queda fuera.
- La provincia se deduce del código postal. Las localidades llegan como
  «Nucia (la)», a veces sin cerrar el paréntesis, y se reordenan.
- La ficha corta la localidad a 25 caracteres: los nombres afectados se
  completan con `CITY_FIXES`. Si aparece una tienda en otra localidad larga,
  hay que añadirla allí. Las fichas sin localidad se completan por código postal.
- El número «0» o «SN» de una dirección se escribe «S/N».
- Se guarda el teléfono tal como lo publica la ficha; la mayoría son móviles.
- Dia no publica aparcamiento, platos preparados, fecha de apertura ni formato.
  `tipoTiendaId` no tiene significado conocido y no se usa.

## Horarios generados

- Dia publica un horario semanal (`1` lunes … `7` domingo) y una lista de
  domingos y festivos con su horario; una cadena vacía significa que cierra.
  La excepción manda sobre el semanal.
- Se generan filas desde hoy hasta la última fecha especial publicada por
  alguna ficha. Si Dia no publica el calendario siguiente, el sync aborta
  cuando el actual se agota.
- Un domingo que no está en el semanal ni en las excepciones figura cerrado. Un
  laborable ausente o ilegible queda sin fila.
- Un festivo nacional que la ficha no cita no se rellena con el semanal: queda
  sin fila, salvo que sea un domingo fuera del semanal (cerrado).
- dia.es devuelve a ratos el horario semanal incompleto (hay tiendas que casi
  siempre llegan cortadas). Si falta un día de lunes a sábado, la ficha se relee
  hasta 15 veces y se unen los días recibidos; si falta el domingo en una tienda
  que abre todos los domingos citados (cinco o más), 3 veces.
- `special_code`: `FA` abre en fecha especial, `C` cierra en fecha especial,
  `TEMPORARY_CLOSING` cierre temporal.

## Cierres temporales

- Con `fechaApertura` la tienda está cerrada (`temp_closed`). Es la fecha de
  reapertura, no la de inauguración. Un 31 de diciembre se considera relleno:
  no se guarda `status_to` y se marca cerrado todo el calendario.
- Solo con `inicioCierreTemp` y `finCierreTemp` (sin año) es un aviso:
  `to_be_temp_closed`, o `temp_closed` si ya ha empezado.

## Guardarraíles

No escribe si hay menos de `MIN_STORES` tiendas publicables o menos del 98 % de
las publicadas, si falla o se rechaza más del 1 % de las fichas, si el
calendario está agotado, si menos del 97 % tiene horario de hoy o si más del 10 %
figura cerrada. Una ficha que falla conserva sus datos anteriores. La escritura
no es transaccional: si falla a medias, repetir la ejecución.
