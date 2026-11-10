# Sync local de Froiz

Froiz bloquea o degrada las ejecuciones desde GitHub Actions. El proceso
productivo se lanza desde Windows mediante el wrapper local:

```powershell
.\scripts\run-froiz-sync.ps1
```

El sync rellena `gluten_free_label` con la señal nativa
`raw.properties.is_glutenfree` en cada upsert. El backfill de productos
existentes está en `supabase/migrations/20261022130000_froiz_gadis_gluten_free_labels.sql`.

El wrapper carga indirectamente las credenciales de `.env.local`, conserva los
14 logs más recientes en `scripts/logs/` y, si el sync termina con código 0,
ejecuta `sync-comparator-embedding-catalog.mjs` limitado a `STORES=froiz`.
Este segundo paso materializa los productos nuevos o semánticamente modificados
y da el impulso inicial a los workers de embeddings.

La tarea semanal ejecuta este wrapper después de DIA cada lunes a las 09:50,
hora local de Windows. La configuración está documentada en
[`README-dia-sync.md`](README-dia-sync.md#4-programarlo-1semana-en-windows).

Para probar el origen sin escribir en Supabase ni arrancar embeddings:

```powershell
$env:DRY_RUN = '1'
node scripts/sync-froiz.mjs
Remove-Item Env:DRY_RUN
```

## Auditoría de transparencia (solo lectura)

`scripts/audit-froiz-images.py` compara las imágenes públicas de la variante
`desktop` con `width=800,fit=scale-down`. Solicita WebP mediante `Accept` y
decodifica cada archivo con Pillow: no deduce transparencia por la URL.
Separa imágenes opacas, alfa solo en el borde, alfa parcial, fondo transparente
y errores de descarga. No modifica fotos, URLs de catálogo ni Supabase.

```sh
python3 scripts/audit-froiz-images.py snapshot.json /tmp/froiz-alpha-audit.json
```

El snapshot es un array de filas con `id`, `display_name`, `thumbnail`,
`published` y `available`. Requiere Pillow, emplea 16 descargas concurrentes
y tres intentos por imagen. Guarda un checkpoint cada 100 productos y permite
reanudar la misma auditoría; las filas con errores se vuelven a comprobar.
Las dos variantes se inspeccionan por separado para detectar si el encuadre
`desktop` está ocultando transparencia existente en la fuente.

## Ilustraciones con transparencia (2026-11-06)

500 recortes ImageGen revisados publicados en Supabase Storage
`product-illustrations/froiz/{id}/{hash}.webp` y vinculados en
`froiz_products.illustration_url`. Migración aplicada:
`20261106174136_froiz_pantry_illustrations.sql`. `thumbnail` conserva el
original; el sync no incluye ni sobrescribe la columna de ilustración.

Preparación de derivados lossless RGBA (máximo 768 px):
`scripts/prepare-froiz-publication.py`. Publicador administrativo:
`node --env-file=.env.local scripts/publish-froiz-cutouts.mjs` (validación)
y `--publish` para subir/enlazar. Guardas de revisión, fuente, disponibilidad
y campo previo; HTTP/MIME/SHA-256 antes de enlazar; rutas idempotentes.

Manifest, recibos e informes en
`assets/product-cutouts/froiz-20261104-imagegen-500/README.md`. Cliente no
modificado; su allowlist de ilustraciones aún necesita incluir Froiz.
