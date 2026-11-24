# Sync de El Jamón: timeout de paginación del 24 de noviembre de 2026

El sync abortó durante la extracción, antes de publicar. Supabase conserva los
7.104 productos publicados del ciclo anterior. La causa inmediata está confirmada:
la web no cumplió en 45 segundos la condición que verifica el avance de página.
La causa de esa falta de avance no queda registrada en el intento original.

## Evidencia del intento fallido

- [Run 45308048383](https://github.com/rruizosm/QueFalta/actions/runs/45308048383),
  evento `schedule`, commit `8d9f73374e372456934ca745f658dc4d0202b4ac`.
- Inicio del workflow: 24-11 a las 02:50:55; error: **02:59:34**, Europe/Madrid.
  Instalación de dependencias y Chromium completadas correctamente.
- Centro 268 seleccionado: Lepe, Avda. de Andalucía, 9, CP 21440.
- Extraídas las 66 páginas de Despensa y las primeras 49 de las 73 de
  Desayuno y dulce: **115 páginas y 2.288 SKU únicos**.
- Último progreso a las 02:58:48: `Desayuno y dulce: página 49/73`.
- Error: `page.waitForFunction: Timeout 45000ms exceeded`, en
  `advancePage`, `scripts/sync-eljamon.mjs:234`, propagado por `crawlRoot:271`
  y `main:509`; salida 1. La actualización del comparador quedó `skipped`.

`advancePage` había encontrado el botón Siguiente, esperado a que existiera el
handler JavaScript y ejecutado el clic. Falló la espera posterior, que exige
simultáneamente una página seleccionada superior a 49 y un primer SKU distinto.
El log no contiene el DOM resultante ni las respuestas HTTP de esa navegación:
no permite distinguir una respuesta lenta, una petición fallida o un estado
inesperado de la página. No demuestra un HTTP 429/500 ni un bloqueo del servidor.

## Impacto verificado en producción

Consultas de solo lectura a `catalog_sync_status` y `eljamon_products`:

- 7.338 fichas históricas, **7.104 publicadas**.
- Todas las publicadas mantienen `synced_at = 2026-11-16T23:30:47.675Z`;
  tampoco hay ninguna ficha con un `synced_at` posterior.
- Estado del último sync correcto: mismo `synced_at`, con
  `updated_at = 2026-11-16T23:47:21.33341Z` (17-11, 00:47:21 Madrid).
- El [run anterior 43979623352](https://github.com/rruizosm/QueFalta/actions/runs/43979623352)
  confirmó 7.104 productos, 525 categorías, 1.247 ofertas y 45 nuevos, sin excluidos.

El código realiza los upserts, la despublicación de obsoletos y el registro del
sync después de completar toda la extracción. Este fallo ocurrió antes incluso
de guardar el snapshot final. Se conserva el catálogo anterior con sus precios;
esta ejecución no publicó cambios ni retiró productos.

## Comprobación actual y límites

Prueba de navegación sin escrituras en Supabase, con Playwright 1.60.0 y Chrome
local, mismo centro, idioma, viewport y user-agent del script. Tras cargar la raíz
02 se usó el handler de paginación de la propia web para llegar a la página 49;
los avances siguientes ejecutaron la función `advancePage` del sync:

| Avance | Duración | Primer SKU de destino | Filas |
| --- | ---: | --- | ---: |
| 49 → 50 | 1.316 ms | 18003019 | 20 |
| 50 → 51 | 1.731 ms | 18003003 | 20 |

Cambió el número de página y el primer SKU en ambos casos. Sin errores JavaScript
ni respuestas document/XHR/fetch de error del dominio de El Jamón en esta prueba.
El tramo funciona ahora. Es compatible con una incidencia transitoria, pero esta
prueba local no reproduce el entorno de GitHub ni las 115 páginas previas; no
descarta límites acumulados o un problema específico de aquella sesión.

## Debilidad identificada en el script original

La paginación no tiene reintentos ni recuperación de sesión/página. Un solo
timeout se propaga y pierde toda la extracción en memoria. Los reintentos de
fichas y la exclusión individual añadida en octubre no cubren esta fase.

La corrección recomendada es reintentar de forma acotada el destino esperado,
comprobando primero si ya se alcanzó para evitar saltar páginas, y registrar el
estado de paginación/SKU y errores de red cuando falle. Debe conservarse el bloqueo
de publicación de catálogos incompletos. Aumentar únicamente el timeout no resuelve
la falta de recuperación.

El análisis inicial no modificó el sync ni ejecutó una publicación.

## Corrección aplicada y validada el 24 de noviembre

`scripts/lib/eljamon-pagination.mjs` implementa tres intentos por defecto al
destino exacto capturado del handler de Siguiente. Antes de repetir comprueba si
ya llegó la respuesta anterior. Una petición tardía entre la comprobación y el
envío tampoco puede saltar páginas: el destino de todos los intentos es el mismo.

Si una respuesta de error sustituye el catálogo, recupera el handler cargando la
raíz de esa categoría con las mismas cookies y solicita la página pendiente.
Las páginas ya extraídas no se procesan de nuevo. Cada fallo registra intento,
destino, URL, página/SKU observados y hasta diez errores HTTP/red/JavaScript.

La lectura de paginación ya no convierte un DOM ilegible en «página 1, sin
Siguiente». Los saltos y el agotamiento de intentos abortan la extracción; cada
raíz exige páginas consecutivas y el total anunciado inicialmente. Se conservan
el mínimo de productos y el bloqueo de publicación de pruebas limitadas.

Validación:

- 18 pruebas de El Jamón, incluidos timeout, respuesta tardía, carreras entre
  comprobación/envío, HTTP 503, página de error, saltos y cobertura incompleta.
- Prueba con navegador real, centro 268: respuesta HTTP 503 inyectada localmente
  en el primer intento a la página 50. Recuperó desde la raíz y alcanzó 50 en
  23,7 s incluyendo el fallo; después alcanzó 51 en 1,9 s. Timeout de 15 s en
  esta prueba; producción mantiene 45 s. Sin escrituras en Supabase.
- Script real en DRY_RUN, una raíz y dos páginas: 40 productos, 74 categorías,
  16 ofertas, 10 nuevos y cero excluidos. Snapshot validado en `/tmp`.
- TypeScript y lint correctos; batería final completa: **1.409 pruebas correctas**.
- Los dos scripts SQL locales incluidos entre los cambios anteriores pasan con
  PGlite 0.3.14: permisos de siete identidades y cinco tablas; RPC de alertas con
  1.901 eventos y 30 reglas sintéticas. Sin conexión a producción.

Corrección preparada para integrar en main. No se ha relanzado el sync productivo.
