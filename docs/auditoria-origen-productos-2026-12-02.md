# Auditoría del origen de productos — 2 de diciembre de 2026

## Resultado y alcance

Sí hay información aprovechable: Ametller la incluye en el JSON de detalle por lotes; Alcampo, bonÀrea y Carrefour ya guardan información obtenida de sus fichas; y Aldi conserva indicaciones en texto libre del JSON. Mercadona tiene soporte en el cliente para leer el origen en la ficha, pero esta auditoría no ha podido verificar una respuesta real de ese endpoint.

Se revisaron los sincronizadores, el cliente y, en producción, los datos de catálogo sin escribir. Para detectar campos adicionales se exploraron recursivamente claves y cadenas de hasta 100 productos `published = true` por tabla: Ahorramas, Alcampo, Aldi, Ametller, BM, bonÀrea, Bonpreu, Caprabo, Carrefour, Condis, Consum, Dia, El Jamón, Eroski, Froiz, Gadis, Hipercor, HiperDino, Lidl (`lidl_product_master`), Mercadona, Plusfresc y Sorli. Son primeras filas sin orden ni selección aleatoria, no una muestra representativa. Una ausencia en ellas no demuestra que la fuente carezca del dato. `raw` no es siempre el JSON íntegro de la ficha ni, en todos los supers, el JSON original de la tienda.

Los recuentos completos siguientes son independientes de ese muestreo. Cuentan filas publicadas, incluidas las que puedan no estar disponibles en una zona; no representan disponibilidad por tienda ni porcentaje de alimentos. Los campos rellenos pueden contener valores geográficos distintos de un país y no han sido validados uno por uno.

## Campos disponibles y cobertura real

| Supermercado | Fuente y campo | Filas publicadas con `origin` no vacío | Qué significa |
| --- | --- | ---: | --- |
| Ametller Origen | JSON SCAPI de detalle por lotes: `c_ao_origen`; se copia a `origin` y se consulta por separado en catalán para `origin_ca`. | 2.362 / 3.387 (69,7 %) | Puede ser país, comunidad, provincia o comarca: `ESPANYA`, `CATALUNYA`, `MOIANÈS`, `SUD-ÀFRICA`. El valor en la columna española también puede estar en catalán. |
| Alcampo | Ficha HTML, sección Características, etiqueta `País de origen`; se guarda en `origin`. | 7.413 / 16.195 (45,8 %) | Se han observado `España`, `Suiza`, `Francia` e `Italia`. No implica que los ingredientes procedan del mismo lugar. |
| bonÀrea | Ficha HTML, etiquetas `ORIGEN`, `PAIS DE ORIGEN` o `PAIS DORIGEN`; se guarda en `origin` y existe `origin_ca`. | 1.362 / 3.214 (42,4 %) | Texto heterogéneo, por ejemplo `Producto de España`, `España. España` o `Manantial Fontemilla`. |
| Carrefour | JSON `nutrition_info.masInfo` incrustado en la página de ficha; etiquetas que contienen `pais de origen`, `procedencia` u `origen`, mapeadas a `origin`. | 1.213 / 36.002 (3,4 %) | Se observaron países y localidades, como `España`, `Polonia` y `Aranjuez, Madrid`. La ficha ya analizada puede no contener origen. |

El número de filas con `detail_synced_at` no nulo es 3.387 para Ametller, 14.746 para Alcampo, 3.214 para bonÀrea y 25.174 para Carrefour. Es una fecha de procesado de la ficha, no garantía de que incluya origen ni de que el dato siga vigente. Algunos ejemplos de Alcampo y Carrefour tenían fechas de julio a octubre de 2026; conviene conservar y mostrar la fecha de observación si el dato se emplea para decisiones.

La app ya contempla presentar estos cuatro campos en las fichas: `AmetllerProductModal`, `AlcampoProductModal`, `BonareaProductModal` y `CarrefourProductModal`. La auditoría comprueba el código, no la visualización en todos los dispositivos ni la versión publicada.

## Más datos en los JSON

**Aldi.** El JSON guardado en `raw.shortDescription` contiene, por ejemplo, `Origen: DOP Cariñena.`, `Origen: DOCa Rioja.` y `De origen nacional. Cultivado en bateas.` En el catálogo completo publicado, 317 de 2.890 descripciones (11,0 %) contienen la palabra «origen» o «procedencia», y 252 (8,7 %) comienzan por `Origen:`. Son coincidencias textuales, no 317 ni 252 orígenes válidos: por ejemplo, un detergente declara «ingredientes de origen natural». Hay también `assets` con el texto o la imagen «Origen nacional»; estas señales necesitan comprobar su significado y a qué parte del producto se refieren. El dato todavía no se mapea a una columna específica de origen.

**Mercadona.** El espejo guarda el producto del listado en `raw`; la ficha se solicita aparte por `/api/products/{id}/` y almacén. El cliente admite `product.origin` y `product.details.origin`, y muestra el primero que exista. Esto es evidencia de soporte de código, no de cobertura real de la API. Se intentó consultar el detalle para productos de ejemplo: el acceso web falló y el entorno de ejecución no resolvió el dominio. Queda pendiente muestrear respuestas reales por categoría y almacén, especialmente frescos; no se puede concluir que el origen esté ausente.

**Alcampo.** En la muestra de 100 productos, 20 tenían la clave JSON `countryOfOrigin`, pero en todos esos casos su valor era `null`. Esto no invalida el campo `origin` obtenido de la ficha HTML, ni prueba que la clave JSON esté vacía en todo el catálogo.

**Resto de cadenas.** En la muestra examinada no apareció una clave claramente aprovechable de origen en Ahorramas, BM, Bonpreu, Caprabo, Condis, Consum, Dia, El Jamón, Eroski, Froiz, Gadis, Hipercor, HiperDino, Lidl, Plusfresc y Sorli. `original_price` de Froiz se refiere al precio y `origenMensaje` de Sorli es una señal numérica cuyo significado geográfico no está acreditado. En los textos hubo coincidencias irrelevantes como «original» o nombres de marca. Algunas fichas se procesan por separado y pueden contener campos no conservados en `raw`; por ejemplo, Consum elimina `attributeGroups` y `attributes` de `productData`, mientras Hipercor, Ahorramas y El Jamón guardan un `raw` construido o reducido. Hay que examinar las respuestas de origen y fichas individuales antes de descartarlas.

## Interpretación y propuesta

1. Aprovechar primero los cuatro campos ya existentes en fichas, preservando el texto literal y su procedencia. No convertir automáticamente «origen» en país, ni convertir una DOP en país de producción de todos los ingredientes.
2. Evaluar Aldi con un piloto revisado manualmente: separar declaraciones explícitas, DOP/IGP, «origen nacional», sellos y falsos positivos; conservar cita literal y campo fuente antes de automatizar.
3. Muestrear respuestas reales de las fichas de Mercadona y de las otras cadenas por categorías —frescos, carne, pescado, lácteos y envasados—, más de una zona cuando proceda. Registrar producto, URL/endpoint, fecha, ruta JSON o etiqueta y si el dato se refiere al producto, ingrediente, fabricación, cría o captura. Con ello medir cobertura y tasa de falsos positivos antes de ampliar el sync.
4. Si se hace un filtro, almacenar por separado texto original, tipo de afirmación, ubicaciones normalizadas cuando estén inequívocas, fuente, zona y fecha. Mantener `desconocido` para ausencias o textos ambiguos; no inferir país por marca, EAN, dirección del operador, almacén, nombre comercial, «origen natural» ni DOP sin comprobar el alcance de la indicación. El origen puede variar por lote, temporada o zona.

## Reproducibilidad

En Supabase se consultó el esquema de tablas públicas y se ejecutaron SELECT de solo lectura el 2 de diciembre de 2026. Ejemplo del recuento por campo, sustituyendo el nombre de tabla por cada una de las cuatro indicadas:

```sql
SELECT count(*) AS publicados,
       count(*) FILTER (WHERE nullif(trim(origin), '') IS NOT NULL) AS con_origen,
       count(*) FILTER (WHERE detail_synced_at IS NOT NULL) AS con_ficha_procesada
FROM public.ametller_products WHERE published IS TRUE;
```

Para Aldi se contaron las coincidencias en `raw->>'shortDescription'` con las expresiones `(^|[^[:alpha:]])origen([^[:alpha:]]|$)|procedencia` y `^origen[[:space:]]*:` (ambas sin distinguir mayúsculas). Para la exploración se limitaron las filas publicadas a 100 por tabla sin `ORDER BY`; se inspeccionaron recursivamente las claves que coincidían con `origin|origen|procedencia|proven|country|pais|pays|madein|fabricad` y los textos que mencionaban origen o procedencia. La selección puede cambiar y los resultados no son extrapolables.

Referencias de implementación: `scripts/sync-ametller.mjs`, `scripts/sync-alcampo.mjs`, `scripts/sync-bonarea.mjs`, `scripts/sync-carrefour.mjs`, `scripts/sync-aldi.mjs`, `scripts/sync-catalog.mjs`, `src/api/mercadona.ts`, `src/types.ts` y `src/components/ProductDetailModal.tsx`.

No se han modificado datos remotos, sincronizadores, esquema ni app. Es una auditoría de disponibilidad, no una certificación del origen físico de cada artículo.
