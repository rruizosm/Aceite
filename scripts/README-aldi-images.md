# Aldi: imágenes oficiales transparentes

`aldi_products.thumbnail` conserva la miniatura del catálogo. La columna
`illustration_url` contiene la URL oficial de Scene7 con `wid=1440`,
`fmt=webp-alpha` y `bfc=on`, únicamente después de verificar el archivo descargado.
Si el alto resultante supera el límite del servidor, se añade `hei=1440` y
`fit=constrain`: mantiene la proporción y no recorta ni añade un lienzo cuadrado.
Solicitar alfa no garantiza que la imagen de origen tenga un fondo transparente.

Aplicar primero `supabase/migrations/20261104083814_aldi_transparent_illustrations.sql`.
El sync de catálogo omite `illustration_url` y conserva los enlaces auditados.
El workflow `sync-aldi.yml` ejecuta la pasada de imágenes después del catálogo.
Los cambios del workflow requieren commit/push para activarse en GitHub Actions.

## Ejecutar

Instalar Python 3.13 y `python3 -m pip install -r scripts/requirements-aldi-images.txt`.
Con `SUPABASE_URL` (o `EXPO_PUBLIC_SUPABASE_URL`) y `SUPABASE_SERVICE_ROLE`:

```sh
# Auditoría por defecto, sin escribir en la base de datos.
node --env-file=.env.local scripts/sync-aldi-illustrations.mjs --report /tmp/aldi-alpha.json
# Auditoría y publicación de las imágenes verificadas.
node --env-file=.env.local scripts/sync-aldi-illustrations.mjs --publish --report /tmp/aldi-alpha.json
# Publicar el informe recién auditado; reutiliza resultados si la fila no ha cambiado.
node --env-file=.env.local scripts/sync-aldi-illustrations.mjs --publish --resume --report /tmp/aldi-alpha.json
```

`DRY_RUN=1` impide publicar incluso con `--publish`. `PYTHON` permite elegir el
ejecutable. `--input snapshot.json` audita un array de `{id, thumbnail,
illustration_url}` obtenido previamente; no permite combinarlo con publicación.
`--resume` solo debe usarse con un informe de confianza recién generado por este
script: reutiliza los resultados transparentes/opacos si id, thumbnail y la
ilustración anterior coinciden. Las imágenes que fallaron se vuelven a descargar.

## Criterios y protección de datos

- Solo se descargan imágenes HTTPS de `s7g10.scene7.com/is/image/aldinord/`.
- Se verifica formato WebP, píxeles visibles, al menos 0,1 % de píxeles con alfa
  inferior a 16 y al menos 1 % de transparencia en el perímetro. Esto confirma
  transparencia exterior, no sustituye la revisión visual de contornos.
- Ocho descargas simultáneas, timeout de 30 s y hasta tres intentos por URL.
- Si Scene7 devuelve HTTP 403 con `Unable to find image`, se prueba la URL
  oficial sin el sufijo final ` ID` (o `%20ID`). Se exige la misma verificación
  de transparencia para enlazarla. Si Scene7 sigue sin encontrar el recurso,
  `source_missing` queda en el informe y se revisa en la siguiente ejecución.
- `opaque` queda sin enlazar y requiere otra técnica de recorte. Los resultados
  `error` se vuelven a intentar en la siguiente ejecución.
- Se conservan las ilustraciones personalizadas. Las URLs exactas ya enlazadas
  se omiten; si cambia la imagen del catálogo, se comprueba la nueva candidata.
  Si la nueva imagen es opaca, se retira el enlace oficial anterior obsoleto;
  un error de red conserva el enlace hasta poder volver a comprobarlo.
- Cada escritura compara id, thumbnail e illustration_url con la lectura inicial
  para no pisar cambios concurrentes. Los conflictos y los resultados `error`
  marcan la ejecución como fallida. `source_missing` conserva la ilustración
  anterior, si existe, y permite completar la auditoría.
- El recibo incluye URL, dimensiones, SHA-256, proporción de transparencia y
  estado por producto. GitHub Actions lo conserva como artifact.

Esta pasada prepara los recursos de Aldi en Supabase. Habilitar Aldi en el
selector de Despensa/Nevera es una integración de cliente independiente.
