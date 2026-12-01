# Tiendas y horarios de Sorli

`sync-sorli-stores.mjs` lee el localizador de `https://www.sorli.com/ca/` y
escribe los supermercados Sorli en `stores` y un horario por fecha en
`store_hours` (`chain = 'sorli'`). No necesita migraciones propias. Es
independiente de `sync-sorli.mjs` (catálogo).

## Ejecutar

```powershell
powershell -ExecutionPolicy Bypass -File scripts/run-sorli-stores-sync.ps1
```

La tarea de Windows «QueFalta - Sync Tiendas Sorli» lo lanza cada lunes a las
07:15 y deja un log en `scripts/logs/`.

Prueba sin escribir:

```powershell
$env:DRY_RUN='1'; node scripts/sync-sorli-stores.mjs
```

Variables: `MIN_STORES` (90), `HORIZON_DAYS` (28, entre 7 y 60), `KEEP_DAYS`
(60), `OUTPUT_FILE` (guarda el resultado en JSON). Primera carga el 28-11-2026
(104 tiendas, 2.420 fechas).

## Fuente

| Recurso | Contenido |
|---|---|
| `/ca/wp-json/wp/v2/stores` | `storetype` (4 supermercado, 5 Sorlinyam, 6 gasolinera Sorligo), `title`, `link`, `ciutat` y `acf`: `id_sorli`, `cp`, `direccio`, `coordenades`, `telefon`, `horaris`, `serveis`, `servei_domicili` |
| `/ca/wp-json/wp/v2/ciutat` | Nombre de cada municipio |

Se lee la versión catalana: la castellana solo tiene unas pocas tiendas. La
tienda online (sorliclic.com) no se usa.

## Reglas

- Solo supermercados. `external_id` = `id_sorli` (una gasolinera repite uno).
- La provincia se deduce del código postal, que llega con espacios.
- Sin coordenadas válidas en Cataluña la tienda no se puede cargar y se lista
  en la salida.
- `LOCATION_FIXES`: ocho tiendas sin coordenadas y una mal situada, con la
  ubicación obtenida por dirección en CartoCiudad (© Instituto Geográfico
  Nacional, CC BY 4.0). Se aplica solo mientras no cambien la dirección ni el
  valor publicado. Nàpols (Santa Coloma) usa el número 103 porque el 107 no
  figura; Montalnou 52 figura allí como «Montaltnou».
- `has_parking` es `true` si la ficha lo indica y `null` si no.
- `services` sale de `serveis` y de `servei_domicili`. Sorli no publica
  platos preparados ni fecha de apertura.
- `hours_text.weekdays` conserva el texto original.

## Horarios generados

- `horaris` es texto libre en catalán. Las líneas «Fleca» (panadería) se
  ignoran; cualquier otra línea no reconocida deja la tienda sin horario.
- Se generan filas para `HORIZON_DAYS` días desde hoy.
- Sin fila: festivos de toda Cataluña, laborables que el texto no cita y
  domingos de diciembre no citados.
- El resto de domingos no citados figura cerrado. Es una deducción.
- No se conocen los festivos locales de cada municipio ni los cierres
  temporales: esos días muestran el horario semanal.

## Guardarraíles

No escribe si hay menos de `MIN_STORES` tiendas publicables o menos del 98 % de
las publicadas, si se rechaza más del 2 % de las fichas, si más del 12 % no
tiene coordenadas o si más del 5 % tiene un horario ilegible. La escritura no es
transaccional: si falla a medias, repetir la ejecución.
