# Tiendas y horarios de Carrefour

`sync-carrefour-stores.mjs` lee el localizador oficial y escribe las tiendas de
alimentación de España en `stores` y un horario por fecha en `store_hours`
(`chain='carrefour'`). Migraciones: `20261127172331`, `20261127183814` y
`20261127183926`.

## Ejecutar

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run-carrefour-stores-sync.ps1
```

`DRY_RUN=1` no escribe. Variables: `MIN_STORES` (1500), `KEEP_DAYS` (60),
`REFRESH_PHONES=1` (vuelve a leer las fichas) y `PHONE_MAX` (tope de fichas).

Debe ejecutarse cada lunes desde un PC: usa `curl` y no se ha probado en GitHub
Actions. En el PC de Windows está registrada la tarea **«QueFalta - Sync Tiendas
Carrefour»**: cada lunes a las 06:30 (si el PC está apagado, al volver), con la
sesión iniciada, límite de 1 h y dos reintentos. Logs en
`scripts/logs/carrefour-stores-*.log`.

## Fuentes

Bajo `https://www.carrefour.es/tiendas-carrefour/`:

- `buscador-de-tiendas/locations.aspx`: XML de marcadores. `hours1` es lunes a
  sábado; `hours2`, domingos y festivos (con el horario de medio día entre
  paréntesis). No lleva fecha: `source_date` es el día de la lectura.
- `aperturas-en-festivos/data-festivos.aspx`: JSON por mes, sin año. `dN` = `AF`
  abre, `M` medio día, `C` cierra.
- Ficha HTML de la tienda: teléfono de atención al cliente.

## Reglas

- Formatos (`format`): `hipermercado`, `market`, `express`, `express_cepsa`,
  `bio`. Fuera: Outlet, gasolineras sin tienda, viajes y Andorra.
- `external_id`: código `codat`; `web:<página>` si falta o se repite.
- `province` sale del código postal. Una tienda a más de 200 km del centro de la
  provincia de su código postal queda con `published=false`.
- `phone`: los fijos del listado valen. Un móvil del listado puede ser el
  WhatsApp del responsable: se sustituye por el de la ficha o queda vacío. No se
  guardan nombres ni correos de personas.
- `has_parking` es `true` o vacío; `has_ready_meals` siempre vacío.
- Aperturas anunciadas: `status='new_opening'` y `status_from`.
- Calendario: solo el mes en curso y los dos siguientes, y solo si aparecen
  todos sus domingos. Cruce por los dos códigos (`sap` y `atica`); con uno solo
  exige parecido de nombre.

## Cómo leer `store_hours`

Las filas son **generadas**, no publicadas por fecha, desde hoy hasta el último
día del calendario.

- `special_code` NULL: laborable normal. `C`, `FA`, `FM`: dato del calendario.
- Sin fila: no hay dato (domingo no publicado, o posible festivo de una tienda
  sin calendario ese mes).
- `opens` NULL en un día abierto: el texto publicado no se pudo interpretar.
- `opens_2`/`closes_2`: segundo tramo de un horario partido.
- `closes='24:00'` es medianoche; `closes` menor que `opens`, cierre de
  madrugada.
- Un festivo local ausente del calendario saldría con horario normal.

## Guardarraíles

No escribe si hay menos de `MIN_STORES` tiendas publicables o menos del 98 % de
las publicadas, si se rechaza más del 1 % o no es publicable más del 3 %, si
falta el calendario del mes en curso o cubre menos del 75 % de las tiendas, o si
menos del 90 % tiene algún día (85 % con horas). La escritura no es
transaccional: si falla a medias, repetir la ejecución.
