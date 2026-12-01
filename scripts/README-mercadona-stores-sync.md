# Tiendas y horarios de Mercadona

`sync-mercadona-stores.mjs` lee el fichero del localizador oficial
(`https://storage.googleapis.com/pro-bucket-wcorp-files/json/data.js`) y
escribe las tiendas de España en `stores` y un horario por fecha en
`store_hours` (migración `20261127172331_stores_directory.sql`).

## Ejecutar

```powershell
node --env-file=.env.local -e "process.env.SUPABASE_URL=process.env.EXPO_PUBLIC_SUPABASE_URL; import('./scripts/sync-mercadona-stores.mjs')"
```

`DRY_RUN=1` no escribe. Variables: `MIN_STORES` (1500), `MAX_AGE_DAYS` (2),
`KEEP_DAYS` (60). La tarea de Windows «QueFalta - Sync Tiendas Mercadona» lanza
`run-mercadona-stores-sync.ps1` cada lunes a las 06:15; el workflow
`sync-mercadona-stores.yml` no actúa hasta que esté en `main`.

## Formato de origen

- `in` / `fi`: 7 aperturas y cierres. La posición N es `fechaCreacion` + N.
- `C` cerrado, `CR` cerrado por reforma.
- `fs`: fechas especiales; `C` cerrado, `FA` festivo abierto todo el día,
  `FM` festivo abierto medio día, `CR` reforma.

## Cómo leer las tablas

- `status`: `open`, `closed` o `renovation`.
- `opens`/`closes` NULL en un día abierto: la fecha está anunciada, el horario
  todavía no. No inventar el horario habitual.
- Una fecha sin fila significa que no hay dato, no que la tienda abra o cierre.
- `published = false` y `retired_at`: la tienda dejó de aparecer en el fichero.

## Guardarraíles

El sync no escribe si hay menos de `MIN_STORES` tiendas o menos del 98 % de las
publicadas, si el fichero es antiguo o anterior al ya guardado, o si más del 1 %
de las tiendas u horarios no se pueden interpretar. La escritura no es
transaccional: si falla a medias, repetir la ejecución.
