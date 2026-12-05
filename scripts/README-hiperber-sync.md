# Hiperber: catálogo por centro

`scripts/sync-hiperber.mjs` descubre los centros habilitados mediante
`shipping/area` sin `zipCode`. Descarga el menú y todas las páginas de cada
centro con sus cabeceras `X-TOL-ZONE` y `X-TOL-SHIPPING-ZONE`.

## Modelo

- `hiperber_locations`: centros importados, identificados por zona de reparto.
- `hiperber_categories`: clave `(location_id, id)`, navegación N1/N2.
- `hiperber_products`: clave `(location_id, id)`. Nombre, categoría, precio,
  promociones, imagen y disponibilidad pertenecen al centro de esa fila.
- `search_hiperber_products` y `search_hiperber_feed_products`: búsquedas con
  `p_location_id` obligatorio. Clientes con SELECT; escritura solo de backend.

Los niveles profundos del menú se asignan a su N1/N2 y conservan la ruta fuente
en `raw`. Los artículos asignados directamente a un departamento usan un hijo
virtual `<id>:general`, con el nombre del propio departamento. Los artículos
sin clasificación se conservan en búsqueda/listado con categorías nulas.
Se excluyen fichas sin nombre o precio válido. No se inventan categorías ni
declaraciones de ausencia de alérgenos a partir de los identificadores de BM.

## Ejecución

Node 22. Primero aplicar las migraciones locales `20261204181558` y
`20261204183029` (ya aplicadas en producción como `20261204181939` y
`20261204183103`).

```sh
# Descarga completa sin escritura remota; genera un snapshot local ignorado por git.
DRY_RUN=1 node scripts/sync-hiperber.mjs

# Muestra de una página por centro. Un snapshot parcial nunca puede importarse.
DRY_RUN=1 MAX_PAGES=1 OUTPUT_FILE=/tmp/hiperber-sample.json node scripts/sync-hiperber.mjs

# Importar el snapshot completo validado. La clave de servicio solo se usa aquí.
IMPORT_FILE=output/hiperber-catalog.json node --env-file=.env.local scripts/sync-hiperber.mjs

# Descargar e importar en una ejecución.
node --env-file=.env.local scripts/sync-hiperber.mjs

# Verificación pública de los seis CP, búsquedas, categorías y ausencia de fallback.
node --env-file=.env.local scripts/verify-hiperber.mjs
```

Variables de escritura: `SUPABASE_URL` (fallback `EXPO_PUBLIC_SUPABASE_URL`) y
`SUPABASE_SERVICE_ROLE`. `DRY_RUN` no necesita credenciales. `OUTPUT_FILE`
selecciona el snapshot; `IMPORT_FILE` reutiliza uno completo de menos de 24 h.
`REQUEST_DELAY_MS` es 180 por defecto, mínimo 150, para el catálogo. Nutrición:
cuatro trabajadores y un límite global de una petición cada 100 ms. Reintenta
errores de red/5xx tres veces y se detiene ante 401/403/429.

Antes de escribir comprueba al menos seis centros, 5.000 registros por centro,
descarga exacta de `totalCount`, ausencia de páginas truncadas/IDs duplicados y
al menos 90 % de fichas válidas. Las bajas se marcan únicamente después de
todos los upserts; las escrituras son por lotes, no una publicación atómica.
Un cambio legítimo que reduzca el número de centros requiere revisar la cota.

El workflow `sync-hiperber.yml` ejecuta la importación **cada lunes a las 13:25
UTC** (14:25 Madrid en invierno, 15:25 en verano). Descubre los centros en cada
ejecución e incluye automáticamente nuevos centros habilitados. No utiliza CP
para recortar la descarga. El filtro postal sigue siendo responsabilidad de la app.
No permite ejecuciones simultáneas y dispone de 90 minutos. Reutiliza los secretos
`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE` de los demás syncs. La ejecución manual
usa DRY_RUN por defecto; el cron escribe en Supabase.

Cada ejecución pasa primero las pruebas del importador y del filtro nutricional.
Guarda un resumen de centros y nutrición en GitHub Actions y un artefacto
`hiperber-sync-report` durante 30 días. `REPORT_FILE` permite elegir la ruta del
informe local. Solo se genera un informe de éxito tras completar el proceso.

## Resolución postal de la app

`src/api/hiperberLocation.ts` consulta el CP exacto del perfil en la API pública
de Hiperber y comprueba que el centro resultante esté importado y habilitado.
No usa centros provinciales ni un catálogo por defecto. Caché pública en memoria
por CP: cinco minutos para cobertura y un minuto para ausencia de servicio.
Las consultas de productos y categorías filtran siempre por `location_id`.

Onboarding, Preferencias, Catálogo y selectores de feeds comprueban cobertura
postal. Cambiar CP cambia el catálogo y su árbol de categorías. Las preferencias
antiguas no activan Hiperber automáticamente. La comparación entre cadenas,
alertas y el historial de variaciones de Hiperber quedan fuera de esta entrega.
La ficha de producto lee las columnas nutricionales existentes; no necesita una
migración adicional para este sync.

## Política nutricional del sync semanal

Se consulta el JSON del CDN **por cada EAN distinto**, una vez por ejecución,
compartiendo la respuesta entre centros. Cada semana se vuelven a consultar
también los 404/410, para incorporar fichas que aparezcan o corregirse las anteriores.

Solo se publican tablas con energía (kcal o kJ), grasas, saturadas, hidratos,
azúcares, proteínas y sal, todos en una misma preparación, con valores numéricos
no negativos y unidades válidas. Si hay varias preparaciones, todas deben estar
completas. Se rechazan valores alternativos sin contexto, kcal/kJ incoherentes,
saturadas superiores a grasas o azúcares superiores a hidratos. Las comparaciones
respetan los límites declarados (`<0,1`), sin convertirlos en cifras exactas.

Las **112 fichas ambiguas y 6 incoherentes** del censo del 4/12 quedan excluidas
por estas reglas. De aquel inventario se aceptan 1.109 EAN. Los mismos controles
se aplican a cualquier ficha nueva: no hay una excepción por ID ni correcciones
inventadas. En una ficha rechazada se dejan vacíos nutrición, ingredientes,
alérgenos y conservación. El producto conserva su precio y disponibilidad.
Los datos anteriores también se vacían si la fuente desaparece o deja de superar
el filtro. Un fallo de red/5xx o bloqueo aborta antes de cualquier escritura;
no se interpreta como una ficha ausente.

Las cantidades se muestran con sus unidades declaradas, sin inventar una base
de 100 g/ml, y no se calculan índices nutricionales. Un campo de alérgenos vacío
no afirma ausencia de alérgenos. Los ingredientes/alérgenos de una ficha aceptada
solo se muestran cuando la fuente los declara.

Los snapshots v2 conservan las respuestas fuente por EAN y se revalidan al
importar, incluyendo el filtro nutricional. No se confía en un campo `nutrition`
rellenado de antemano. Catálogo y respuestas deben tener menos de 24 horas.
Un snapshot v1 válido obtiene primero el censo nutricional. DRY_RUN descarga y
valida también la nutrición, sin credenciales ni escritura de BD.

## Primera ejecución semanal verificada (2026-12-05)

[GitHub Actions 47527125202](https://github.com/rruizosm/QueFalta/actions/runs/47527125202)
terminó correctamente en 21 minutos: seis centros, 42.029 variantes publicadas,
7.460 EAN y 420 categorías. La nutrición aceptada cubre 1.109 EAN / 6.395
variantes. Las 112 fichas ambiguas y 6 incoherentes siguen presentes como
productos comerciales, con **todos los campos alimentarios vacíos**.

Contraste independiente en Supabase: recuentos por centro, un único timestamp de
sync completado y conservación de `first_seen_at` e ilustraciones. Comprobadas
lecturas públicas de nutrición y búsqueda con seis CP; CP sin cobertura y
ubicación desconocida no reciben catálogo. Evidencias:
`docs/hiperber-weekly-sync-20261205.json` y
`docs/hiperber-weekly-client-verification-20261205.json`.

## Primera carga (2026-12-04)

42.197 registros descargados: 42.029 variantes publicadas, 7.460 códigos
distintos, 168 registros sin nombre excluidos y 258 variantes sin categoría
conservadas. Se guardan 70 filas de categorías/subcategorías por centro
(incluidos hijos virtuales que la app oculta si están vacíos), 420 en total.
Evidencia: `docs/hiperber-import-20261204.json` y
`docs/hiperber-client-verification-20261204.json`.

Icono oficial: `https://hiperber.com/wp-content/uploads/2020/10/cropped-hiperber_carrito-192x192.png`.
Pendiente el recorrido visual en dispositivo y la publicación del cliente.

## Análisis nutricional (2026-12-04)

```sh
INPUT_FILE=output/hiperber-catalog.json node scripts/audit-hiperber-nutrition.mjs
```

El auditor no carga credenciales ni escribe en Supabase. Deduplica por EAN,
consulta el JSON público del CDN y conserva respuestas/checkpoints bajo
`AUDIT_DIR` (por defecto `output/hiperber-nutrition-20261204`). Un segundo run
reutiliza los 200/404/410 de ese inventario, sin repetirlos; recalcula el informe
con el analizador actual. Cambiar de inventario requiere otra carpeta. Se
detiene ante 401/403/429; esa carpeta no se reanuda automáticamente tras bloqueo.

El censo completo encontró 1.243 EAN con nutrientes (16,7 %), 1.004 con
ingredientes y 957 con alérgenos informados. No publica ni corrige estos datos.
Los conflictos y la referencia de las cantidades requieren revisión antes de
usarlos para calcular índices. Ver `docs/hiperber-nutrition-audit-20261204.json`.
