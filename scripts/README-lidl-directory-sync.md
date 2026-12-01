# Tiendas y horarios de Lidl (directorio público)

`sync-lidl-directory.mjs` lee la API del localizador de Lidl (`stores-frontend`)
y escribe las tiendas de España en `stores` y un horario por fecha en
`store_hours` (`chain = 'lidl'`; migraciones `20261127172331` y
`20261127183814`). No toca `lidl_stores` ni `lidl_postal_stores`, que usa la
app y rellena `sync-lidl-stores.mjs`.

## Ejecutar

Necesita `LIDL_STORES_API_KEY` en `.env.local`.

```powershell
node --env-file=.env.local -e "process.env.SUPABASE_URL=process.env.EXPO_PUBLIC_SUPABASE_URL; process.env.DRY_RUN='1'; import('./scripts/sync-lidl-directory.mjs')"
```

Sin `process.env.DRY_RUN='1'` escribe. Variables: `MIN_STORES` (700),
`PAGE_SIZE` (250), `KEEP_DAYS` (60). La tarea de Windows «QueFalta - Sync
Tiendas Lidl» lanza `run-lidl-directory-sync.ps1` cada lunes a las 06:20; el
workflow `sync-lidl-directory.yml` no actúa hasta que esté en `main`.

## Cómo leer las tablas

- `external_id` = `lidl_stores.id`.
- `status`, `status_from`, `status_to`: estado publicado por Lidl (`open`,
  `temp_closed`, `to_be_temp_closed`, `new_opening`, `new_opening_past`…).
- `services`: iconos de la ficha en snake_case (`parking`, `e_charger`,
  `shop_ngo`, `wheelchair`, `free_wi_fi`…).
- `opens_2`/`closes_2`: segundo tramo de un horario partido.
- `special_code`: `SUNDAY_PERIOD`, `SUNDAY_REPEAT`, `SUNDAY_SPECIFIC_DAY`,
  `HOLIDAY`, `TEMPORARY_CLOSING` o `PERMANENT_CLOSING`; NULL en días
  corrientes (`REGULAR`). `PERMANENT_CLOSING` aparece también en tiendas con
  `status = 'temp_closed'`: mandan `status` y `status_to`.
- Lidl publica 7 días por tienda.
- `phone`, `has_ready_meals` y `opened_on` quedan NULL: Lidl no los publica.
- Una fecha sin fila significa que no hay dato.
- `source_date` es el día de la lectura (la fuente no trae fecha propia).

## Guardarraíles

No escribe si hay menos de `MIN_STORES` tiendas o menos del 98 % de las
publicadas, si más del 1 % de tiendas u horarios no se pueden interpretar, o si
menos del 98 % de las abiertas tienen horario hoy y mañana. La escritura no es
transaccional: si falla a medias, repetir la ejecución.
