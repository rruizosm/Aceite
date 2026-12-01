# Tiendas y horarios de bonÀrea

`sync-bonarea-stores.mjs` lee el localizador oficial
(`https://www.bonarea.com/es/default/ourshops`) y escribe en `stores` /
`store_hours` con `chain = 'bonarea'`. No toca el catálogo (`sync-bonarea.mjs`)
y no necesita migración propia.

## Ejecutar

```powershell
$env:DRY_RUN='1'; node scripts/sync-bonarea-stores.mjs
```

```powershell
node --env-file=.env.local -e "process.env.SUPABASE_URL=process.env.EXPO_PUBLIC_SUPABASE_URL; import('./scripts/sync-bonarea-stores.mjs')"
```

Programación: tarea de Windows «QueFalta - Sync Tiendas Bonarea», semanal, los lunes a las
07:30 (registrada y probada el 28-11-2026), que ejecuta
`run-bonarea-stores-sync.ps1`; log en `scripts/logs/bonarea-stores-*.log`. Solo
corre con la sesión iniciada; si el PC estaba apagado, se lanza al volver.

Unos 3-5 minutos (unas 1.250 peticiones; la primera vez, 624 más al
geocodificador). Variables: `MIN_STORES` (580), `KEEP_DAYS` (60),
`CONCURRENCY` (3), `MAX_STORES` y `OUTPUT_FILE` para revisar.

## Qué se carga

Súper, botiga y área (`format`: `super`, `botiga`, `area`) de España. Fuera
Andorra, gasolineras, box, cash, bufets y agrocentros. Las «Próxima apertura» se
guardan con `status = 'new_opening'`, `published = false` y sin horario.

El 28-11-2026 (modo prueba): 624 tiendas, 616 publicables, 613 con horario y
39.845 fechas hasta el 31-01-2027.

## Formato de origen

- `Localitzador/Get` (`options[super|botiga|centre]`): lista con coordenadas.
  Los 4 centros solo salen en `centre`.
- `Localitzador/GetByID`: `horari` («De LUNES a SABADO (09:00 a 21:00)<BR>El
  DOMINGO de (…)», con partidos «/» y excepciones «El VIERNES de»), teléfono,
  `url`, `closest` (servicios contiguos) y `nearOpenText`. `postalCode` llega
  vacío.
- `GetInfoShop`: calendario HTML del mes y los dos siguientes; clases `obert`,
  `tancat` y `passat`.
- CartoCiudad (IGN) `reverseGeocode`: código postal, municipio y provincia. Solo
  se consulta para tiendas nuevas o movidas.

## Cómo leer las tablas

- El estado de cada fecha sale del calendario; las horas, del texto semanal para
  ese día. bonÀrea no publica horas especiales (p. ej. 24 y 31 de diciembre).
- `special_code`: `C` cierre en un día que normalmente abre; `FA` festivo
  nacional abierto, con las horas habituales de ese día de la semana.
- `opens` NULL en un día abierto: el semanal no cubre ese día.
- `city` es el municipio del IGN. `CITY_OVERRIDES` corrige dos tiendas junto a un
  límite municipal; las diferencias con bonÀrea salen en el log como «nota».
- `services`: `bonarea_box`, `gasolinera`, `bufet`, `caixaguissona`,
  `puntos_de_recarga_de_coches_electricos`.

## Guardarraíles

No escribe si hay menos de `MIN_STORES` tiendas o menos del 98 % de las
publicadas, más del 1 % sin leer o rechazadas, más del 2 % con horario o
calendario ilegible, un calendario que no llegue a 30 días, menos del 97 % con
horario de hoy o menos del 70 % de fechas con horas. La escritura no es
transaccional: si falla a medias, repetir.

## Pendiente

- Web hecha en local el 28-11-2026 (`/supermercados/bonarea/tiendas/`); falta
  publicarla. Las etiquetas de `services` están en
  `quefalta-web/src/data/tiendasCadenas.js`.
- Condiciones de uso: el aviso legal de bonarea.com solo permite reproducir sus
  contenidos para uso personal y privado.
- Probado solo desde un PC.
