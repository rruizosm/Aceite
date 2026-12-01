# Tiendas y horarios de Bonpreu i Esclat

`sync-bonpreu-directory.mjs` lee el buscador oficial
(`https://www.bonpreuesclat.cat/ca/cercador-d-establiments`) y la ficha de cada
tienda, y escribe en `stores` / `store_hours` con `chain = 'esclat'`. No toca el
catálogo (`sync-bonpreu.mjs`) y no necesita migración propia.

## Ejecutar

```powershell
node --env-file=.env.local -e "process.env.SUPABASE_URL=process.env.EXPO_PUBLIC_SUPABASE_URL; import('./scripts/sync-bonpreu-directory.mjs')"
```

Unos 3 minutos (211 peticiones, una cada `DELAY_MS` = 500 ms). `DRY_RUN=1` no
escribe. Variables: `MIN_STORES` (200), `KEEP_DAYS` (60).

Programación: tarea de Windows «QueFalta - Sync Tiendas Bonpreu», semanal, los lunes a las
06:50 (registrada y probada el 27-11-2026), que ejecuta
`run-bonpreu-stores-sync.ps1`; log en `scripts/logs/bonpreu-stores-*.log`. Solo
corre con la sesión iniciada; si el PC estaba apagado, se lanza al volver. Existe
además `sync-bonpreu-directory.yml` (aún sin subir): si se activa y funciona,
desactivar una de las dos.

## Qué se carga

Solo supermercados: Esclat, Bonpreu y Bonpreu Ràpid. Fuera minimercats,
Orangutan (Aragón, sin ficha), puntos de recogida online, gasolineras EsclatOil
y puntos de energía.

## Formato de origen

- Listado: `var establimentsJson = [...]` dentro del HTML del buscador. Se usan
  `codi`, `ensenya`, `direccio`, `codiPostal`, `poblacio`, `latitud`,
  `longitud`, `telefon`, `parking`, `seccions` y `page`. `descripcio` es un
  nombre interno y `horariAvui` se ignora.
- Ficha (`/ca/<page>`): lista `horarisNormal` (7-8 fechas, puede empezar en la
  víspera) y «Horaris excepcionals» (domingos y festivos, alrededor de un mes).
  Cada entrada: `.horari2` fecha, `.horari3` «09:00-21:00» o «Tancat».
- No publica teléfono alternativo, fecha de apertura, estado de cierre temporal
  ni «listo para comer».

## Cómo leer las tablas

- `special_code`: `SUNDAY_SPECIFIC_DAY` o `HOLIDAY` en las fechas de la lista de
  excepciones; NULL en un día corriente.
- Pasada la primera semana solo hay filas de domingos y festivos. Una fecha sin
  fila significa que no hay dato.
- `name` = enseña + municipio; `format`: `esclat`, `bonpreu`, `bonpreu_rapid`.
- Una tienda puede no tener horario (el 27-11-2026, Esclat Palafolls).

## Guardarraíles

No escribe si hay menos de `MIN_STORES` tiendas o menos del 98 % de las
publicadas, más del 1 % rechazadas, más del 2 % de incidencias o menos del 97 %
con horario de hoy y mañana. Las fechas retiradas solo se borran en las fichas
leídas. La escritura no es transaccional: si falla a medias, repetir.

Una sección nueva se registra en el log («secciones sin etiqueta»): añadirla a
`SERVICES` y su texto a `quefalta-web/src/data/tiendasCadenas.js`.

## Pendiente de comprobar

- Que la web responda desde GitHub Actions (probado solo desde un PC).
- Condiciones de uso: `robots.txt` permite estas rutas; las condiciones del
  portal limitan su explotación comercial y piden autorización para enlazarlo.
