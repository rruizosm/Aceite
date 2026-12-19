# Revisión de QuéFalta · 12 de diciembre de 2026

## Estado de las correcciones · 14 de diciembre de 2026

Los cinco problemas prioritarios y el aislamiento de la bandeja tienen correcciones locales. **Sin despliegue, cambios de datos ni publicación de la app.** Los hallazgos, números de línea y resultados del 12 de diciembre que siguen a esta sección describen la versión anterior.

| Flujo | Cambio comprobado en local |
|---|---|
| Catálogo y buscador | Las 22 cadenas usan la misma ruta de búsqueda desde la primera página. Cada tienda conserva su texto dentro de la sesión. Al cambiar de cuenta se descarta. Los avisos de fin de lista atrasados no bloquean la tienda nueva. «Todos» conserva el límite de 200 resultados al buscar y permite reintentar solo los orígenes fallidos. «Sin gluten» solicita páginas de 50 con la etiqueta del catálogo. Condis reserva los campos extensos para la ficha. |
| Ofertas y Novedades | Cada consulta gestiona su propio bloqueo y cursor. Dos avisos simultáneos de fin de lista añaden una sola página. La búsqueda de Novedades conserva 50, 100 y 150 filas y se reinicia al cambiar la consulta. Mercadona comparte el escaparate por almacén e idioma. |
| Carga entre tiendas | En la prueba de siete tiendas intercaladas, para presentar las primeras 50 filas se solicitan 84 en lugar de 350, con siete peticiones. El recuento excluye la fila adicional que puede devolver SQL para detectar si hay otra página. Si predomina una tienda, se solicita un segundo lote adaptado a la demanda. |
| Precios y filtros | La [migración de lectura](../supabase/migrations/20261213205053_catalog_effective_price_pages.sql) ordena y filtra con el precio de la zona y las rebajas directas aplicables antes del límite. Desempata por ID y coloca los precios desconocidos al final. Carrefour mantiene su función específica de ofertas múltiples. Los tipos de promoción clasificados en el cliente aún pueden necesitar más de una página. |
| Cambios de precio | En Consum, Plusfresc y BM se elige la mayor variación por producto en el sentido seleccionado durante la ventana existente de ocho días. Desempatan fecha e ID del evento. La fila identifica el importe del cambio si difiere del actual. En PostgreSQL local, 600 fichas únicas consumieron 12 peticiones y 611 filas, incluidas 11 para detectar otra página. |
| Sesión y bandeja | Las lecturas antiguas no cruzan cuentas. Los errores conservan la última bandeja válida y se deshace cada escritura fallida por separado. La restauración y el evento de autenticación de la misma cuenta invalidan la caché del catálogo una sola vez. |

### Compatibilidad y alcance de las pruebas

La validación local del 14/12 dejó **59 de 59 pruebas específicas correctas** y superó las comprobaciones adicionales de PostgreSQL. Pasaron `npx tsc --noEmit`, `npm run lint` y la exportación de Expo en modo sin conexión para iOS y Android. En la suite general pasaron **1.481 de 1.482**. El único fallo es el control histórico del comparador descrito más abajo.

La función `catalog_effective_page_v1` requiere los espejos y vistas por ubicación, el histórico de precios y las funciones de búsqueda de `20260823101900_catalog_search_engine_v1.sql`. Se ejecuta con los permisos del invocador. **Se ha preparado y probado únicamente en local.** Hasta aplicarla, el cliente reconoce la función ausente por `PGRST202` y reutiliza las consultas anteriores durante cinco minutos. Estas conservan limitaciones en el orden y los filtros regionales. Un error de red o de SQL se puede reintentar sin pasar silenciosamente a consultas distintas.

Con el esquema anterior, la simulación de 600 productos en 12 páginas por precio unitario pasó de 12 lecturas de eventos y 48 de productos a 1 y 4, más la comprobación inicial de la función. Las páginas comparten las lecturas y el orden calculado para el mismo contexto. Son recuentos en pruebas, sin medición de latencia móvil ni del coste del servidor real.

El [diagnóstico](../scripts/diagnostico-carga-2026-12-12.mjs) ejecuta pruebas de los módulos completos con React y clientes de datos aislados. Para incluir PostgreSQL en memoria se instala PGlite fuera de la aplicación. La [verificación SQL](../scripts/verify-catalog-effective-pages.mjs) aplica dos veces la migración sobre tablas de prueba, comprueba los roles y una política de acceso por fila, recorre las variantes de 22 cadenas y enlaza las consultas con el cliente TypeScript. Las tablas y productos son sintéticos. No reproduce todo el esquema de producción ni el transporte de PostgREST.

```sh
pgtest="$(mktemp -d)"
npm install --prefix "$pgtest" --ignore-scripts @electric-sql/pglite@0.3.14
node scripts/diagnostico-carga-2026-12-12.mjs "$pgtest"
```

Los cuatro controles desactualizados de tiendas ya contemplan Hiperber. Sigue pendiente la validación independiente de las huellas en `scripts/tests/comparator-strict-post-merge-evidence.test.mjs`. La primera discrepancia corresponde a la ruta de Hiperber preexistente en `StoreProductModal.tsx`. El otro fichero afectado, `src/api/catalog.ts`, ya difería antes de estas correcciones y ahora incorpora también los cambios de carga. Las evidencias históricas y sus huellas autorizadas se han conservado.

## Diagnóstico original · 12 de diciembre de 2026

Árbol local sobre `2acf4091`, con modificaciones previas incluidas. El manifiesto local indica versión 1.4.3, Expo 58, React Native 0.88 y React 19.3. Hay 22 cadenas en Catálogo y 20 en Ofertas. La referencia de AGENTS.md a SDK 57 está desactualizada para este árbol.

Análisis estático transversal de 359 archivos TypeScript de App, index y src mediante el AST de TypeScript, revisión manual dirigida de flujos y consultas, migraciones y sincronizaciones relacionadas, pruebas del repositorio y simulaciones. Las referencias de línea parten de la raíz del proyecto. La cobertura manual se concentra en la carga de productos. Sin acceso a métricas actuales de producción, pruebas de dispositivo, escrituras remotas ni cambios en el código funcional. Los recuentos de consultas son del cliente y no equivalen a tiempo de servidor.

Ejecutar desde la raíz con Node 22 y las dependencias instaladas.

```sh
node scripts/diagnostico-carga-2026-12-12.mjs
npx tsc --noEmit
npm run lint
npm test
```

La reproducción inicial usó fragmentos de código y efectos simulados. La versión actual del diagnóstico ejecuta los casos de regresión descritos arriba sin depender de números de línea.

## Correcciones prioritarias

### 1. Ofertas y Novedades pueden dejar de cargar páginas

**Reproducido.** Pedir página dos de Dia, cambiar a Aldi con primera página en caché y resolver la petición antigua. En ambos casos queda `loadingMore=true`. La secuencia protege contra la respuesta obsoleta pero impide que su finalizador quite el bloqueo. En Novedades se repite el patrón con `searchLoadingMore`. Además, dos eventos de fin de lista antes del siguiente render pueden entrar juntos. Compartir la promesa de red no impide añadir dos veces el resultado en Ofertas.

En `src/screens/OffersScreen.tsx:380–475` y `NewArrivalsScreen.tsx:229–338,438–515`, reiniciar el indicador y un bloqueo síncrono al cambiar la consulta. Liberar solo el bloqueo de la petición vigente. Usar como referencia `PriceChangesScreen.tsx:209–216`. Probar dos finales de lista seguidos, cambio con petición lenta y vuelta atrás. Debe añadirse una sola página por cursor.

### 2. Búsqueda en Novedades vuelve a las primeras 50 filas

**Reproducido.** El efecto de `NewArrivalsScreen.tsx:286–338` depende de `searchCache` y reinicia el límite visible antes de comprobar si falta algo. Añadir la página en 468–475 modifica esa dependencia. Con 100 productos en caché el efecto vuelve a mostrar 50. Separar el reinicio por identidad de búsqueda del efecto que completa la caché. Verificar que la misma búsqueda conserva 100 y luego 150 filas y que una consulta nueva comienza en 50.

### 3. Un error de red puede disparar consultas continuas o inutilizar «Todos»

**Reproducido en Cambios.** Con «pan» y una segunda página fallida se produjeron cuatro intentos del mismo offset en cuatro ciclos, sin pulsar reintentar. El error se ignora, el cursor permanece y el efecto se reactiva al terminar la carga. El mismo patrón existe con «Sin gluten» en Novedades. Incluso con red sana, buscar en Cambios recorre toda la semana. El filtro por categoría o tramo de variación por sí solo no activa ese recorrido, por lo que puede ocultar coincidencias de páginas posteriores.

`PriceChangesScreen.tsx:229–244,298–368` y `NewArrivalsScreen.tsx:244–256,303–328,438–524` agrupan tiendas con `Promise.all`. Si una falla, se pierde la actualización conjunta de las demás en pantalla. El paginador de Catálogo y Ofertas conserva éxitos pero marca la tienda fallida como terminada durante esa sesión (`src/lib/multiStorePager.ts:80–107`).

Guardar error y cursor por tienda y consulta, interrumpir avance automático en fallo, permitir reintento explícito y mostrar resultados parciales identificados. Llevar búsqueda y filtros al servidor antes de paginar. Validar seis tiendas disponibles y una en timeout, recuperación sin duplicados y una coincidencia exclusivamente en página tres.

### 4. El precio visible puede incumplir el orden y el filtro

**Reproducido con precios sintéticos de Consum.** La consulta ordena por `unit_price` o `price_per_unit`. El adaptador sustituye después esos valores por los de zona. Dos filas base de 1 y 2 € se ven como 3 y 1 € en ascendente. Con máximo de 2 € se admitiría la primera y se podrían excluir productos baratos de la zona. La mezcla de tiendas presupone que cada origen ya está ordenado.

Ver `src/api/catalog.ts:448–505,1264–1310,4102–4110,4489–4520` y `src/screens/OffersScreen.tsx:50–71`. Resolver precio y unidad efectivos por ubicación en la consulta y usar el mismo valor para filtro, orden, cursor y tarjeta. Auditar también promociones directas de Lidl y ofertas regionales de Dia. Probar dos códigos postales, empates, nulos y límites de página. Ordenar solo la página descargada deja fuera productos de otras páginas.

### 5. Cambios por ubicación repite la semana entera y puede duplicar productos

**Reproducido.** En Consum, Plusfresc y BM, al ordenar por precio por unidad, cada offset vuelve a leer todos los eventos, carga productos en lotes de 150, ordena y recorta en memoria. Con 600 productos únicos y 12 páginas de 50, el doble de Supabase registró **12 lecturas de eventos y 48 de productos**. La caché incluye el offset. En el orden por variación se deduplica después de paginar. Dos eventos del mismo producto en páginas distintas dieron **100 filas y 99 identidades**. Ambas vistas de lista usan la clave tienda e ID.

Ver `src/api/catalog.ts:3769–3950`, `supabase/migrations/catalog_location_price_history.sql:25–64` y `src/components/StoreProductList.tsx:657,688`. Seleccionar un evento por producto antes del límite, respetando la mayor variación en la dirección elegida y el desempate por fecha e ID. Unir disponibilidad y precio de tienda y paginar el resultado estable. Confirmar con producto que baja dos veces y vuelve a subir, distinguiendo precio del evento y actual. Como mejora intermedia, compartir la instantánea ordenada por contexto durante su vigencia. En el ejemplo se pasaría de 60 a 5 lecturas si se reutiliza el conjunto completo sin invalidaciones.

## Eficiencia de las cuatro pantallas

| Área | Evidencia y coste | Cambio y validación |
|---|---|---|
| Ofertas precargadas | `src/context/CatalogStoreContext.tsx:115–126` envía solo el orden. `OffersScreen.tsx:259–268` incluye también gluten desactivado. `src/lib/catalogRequestCache.ts:8–21` mantiene false. El diagnóstico confirma claves distintas. | Compartir una fábrica de filtros para precarga, lectura y petición. Comprobar una sola solicitud en frío para la misma tienda y una distinta al activar gluten. |
| Ofertas en «Todos» | `OffersScreen.tsx:387–404` usa 50 por origen. Catálogo usa 12 en `CatalogScreen.tsx:863–870`. En siete tiendas con precios intercalados se pidieron 350 frente a 84 filas para mostrar 50, con siete llamadas en ambos casos. Los sobrantes se reutilizan. | Probar sondeo de 12 y relleno adaptativo. En `multiStorePager.ts:58–74` el tamaño inicial también afecta a los siguientes lotes. Medir aparte cuando domina una tienda, donde pueden aumentar los viajes. |
| Filtros de Ofertas | `OffersScreen.tsx:329–349` pide categorías al seleccionar tienda. `catalog.ts:4135–4155,4267–4284,5218–5269` recorre filas de mil en mil en varias cadenas, convierte errores en listas vacías y escanea páginas para gluten y tipo. Carrefour añade otra consulta de etiquetas por página con resultados. | Aplazar hasta abrir filtros, devolver categorías distintas por contexto, separar error de vacío y filtrar antes del límite. Con filtro raro, comprobar que el primer resultado no requiere recorrer todo el catálogo en el móvil. |
| Novedades de Mercadona | `catalog.ts:3611–3654` y `src/api/mercadona.ts:93–99` repiten feed completo y cruce de etiquetas antes de recortar por offset o búsqueda. Un fallo del cruce afecta también a la vista sin filtro. | Compartir el feed base por almacén, idioma y sesión. Separar enriquecimiento y reutilizar las etiquetas. Con gluten activo, nunca interpretar etiqueta desconocida como apta. |
| Resto de Novedades | `catalog.ts:3677–3741` pide recuento exacto por página, Froiz añade dos recuentos y posible segunda consulta. Fecha y nombre no desempatan por ID. `NewArrivalsScreen.tsx:392–435` ordena y filtra localmente sin búsqueda. | Calcular una vez por lote la protección frente al alta masiva, usar límite más uno y desempatar por ID. Aplicar precio y categoría antes de paginar. Verificar que el producto más barato, aunque sea el 51.º por fecha, aparece primero. |
| Catálogo sin gluten | `catalog.ts:1129–1151` pide 80 y sigue en bloques de 1.000 hasta agotar. `CatalogScreen.tsx:803–816,1003–1054,1577–1601` acumula las páginas y filtra localmente. | Pedir la siguiente página al acercarse al final y combinar búsqueda, etiqueta y ubicación en origen. Validar que sin desplazamiento cesan las descargas y que buscar alcanza la última página. |
| Peso de las tarjetas | `catalog.ts:1717–1720` incluye ingredientes, nutrición, conservación y fabricante en listados de Condis. | Separar proyección de lista y detalle como Mercadona. Comparar bytes y comprobar fichas abiertas desde categoría, búsqueda y ofertas. |
| Imágenes y ficha | `StoreProductList.tsx:102,473–529` puede esperar hasta 1.200 ms por imágenes tras los datos. `src/lib/prefetchProductDetails.ts:9–55` inicia precio y detalle de hasta seis productos tras 80 ms, con dos trabajadores. | Comparar texto inmediato con espacio reservado para imágenes frente a espera breve. Priorizar miniaturas sobre fichas especulativas. Medir tiempo a primera fila, parpadeos y proporción de detalles precargados que se abren. El temporizador no representa una latencia medida. |
| Caché de ficha | `catalog.ts:50–122` devuelve null tanto en ausencia como ante error de consulta. La caché de cinco minutos guarda ese resultado. Detalles, variaciones y páginas compiten por 180 entradas. | Propagar el error hasta fuera de la caché y degradar en UI. Simular timeout seguido de éxito. Medir expulsiones por tipo antes de reservar espacio específico para primeras páginas. |

## Resto de la aplicación y sincronización

- **Notificaciones** · `App.tsx:54–66` y `src/context/NotificationsContext.tsx:75–127`. Una lectura antigua puede sustituir la bandeja tras cambiar de usuario o marcar como leído. Una respuesta con error y sin datos vacía la vista. Las escrituras optimistas ignoran errores. Asociar resultados a cuenta y generación, invalidar al mutar, conservar datos válidos ante fallo y reconciliar. Probar respuesta de A después de iniciar B con cuentas de prueba.
- **Inicio e Historial** · `HomeScreen.tsx:118–162`, `src/api/purchases.ts:161–179`, `src/api/priceAlerts.ts:129–137`. Al recuperar foco se piden todas las compras devueltas para usar la primera y reglas completas para contar. Consultar última compra con límite uno y desempate, y solo el recuento de alertas. Paginar Historial por separado para evitar truncado por el límite del servidor.
- **Repetir compra** · `src/context/CartContext.tsx:274–287` cambia y persiste la cesta antes de insertar artículos en `src/api/lists.ts:343–368`. Un fallo de inserción deja otra cesta activa. Confirmar el cambio tras insertar y tratar aparte el fallo de persistencia local para evitar repetir una inserción correcta.
- **Favoritos** · `src/context/FavoritesContext.tsx:85–105,130–171`. Un fallo de A restaura el array anterior completo aunque B se haya guardado después. Una revalidación iniciada antes del toque también puede pisarlo. Revertir por identidad y versión, reconciliar caché y servidor. Probar A lenta fallida y B rápida correcta.
- **Despensa compartida** · `PantryScreen.tsx:95–96`, `src/hooks/usePantryInventory.ts:94–129`, `src/api/groupPantry.ts:6–13`. Dos secciones, dos lecturas por sección cada 15 s, además de entrada, foco y tiempo real. En un minuto estable con cuatro ciclos correctos son 16 lecturas solo de sondeo. Unificar refrescos simultáneos, comprobar revisiones antes de transferir el inventario y conservar detección de revocación y recuperación ante pérdida de eventos.
- **Sincronización de Carrefour** · `scripts/sync-carrefour.mjs:488–516,807–829`. La segunda pasada vuelve a enviar todas las filas aunque solo cambien algunas fichas. Mantener la primera publicación independiente y actualizar únicamente detalles realmente procesados en la segunda, condicionando por versión del lote. Validar con cero fichas caducadas, descarga parcial y ejecución interrumpida. Preservar ilustraciones y primera aparición.
- **Mantenibilidad** · `catalogBrowse.ts:46–69` fuerza el tipo de orden con `as never` y varios adaptadores infieren booleano. Compartir el tipo de orden y una matriz por cadena, incluyendo precio nulo, tienda, idioma y código postal. Mantener PKCE, preferencias por usuario y categoría al añadir a cesta.

## Calidad y orden de entrega

TypeScript y lint oficial correctos. La ejecución de `npm test` terminó con **1.442 correctas y 5 fallos** en 1.447 pruebas del comando configurado, que excluye varios casos históricos por nombre. Los cinco fallos ya aparecieron antes de añadir este diagnóstico.

1. `scripts/tests/catalog-search-engine.test.mjs:105`, `catalog-tab-retention.test.mjs:91`, `lidl-offers-ui.test.mjs:17` y `lidl-release-prompt.test.mjs:49` esperan secuencias literales o 21 supermercados. Hiperber altera las secuencias y eleva el total a 22. Sustituir esas comprobaciones por comportamiento y cobertura explícita. La prueba de retención se detiene antes del bucle de cadenas.
2. `scripts/tests/comparator-strict-post-merge-evidence.test.mjs:20` detecta una huella diferente de StoreProductModal.tsx. Revisar el cambio y su trazabilidad antes de aceptar otra huella.

El lint oficial excluye scripts. La comprobación directa de ESLint sobre MJS falla por configuración del plugin de TypeScript. El diagnóstico pasó Node, comprobación sintáctica y lint por entrada estándar con ruta virtual TypeScript equivalente.

**Orden propuesto**. Primero corregir bloqueos, reintentos, aislamiento de bandeja y clave de Ofertas con pruebas de regresión. Después resolver el precio efectivo y el histórico por ubicación, con pruebas sobre datos sintéticos antes de cambiar consultas. Finalmente ajustar tamaño de páginas, imágenes y precarga con mediciones.

**Criterio para publicar**. Comparar la misma compilación de referencia y la candidata en Android e iOS, caché fría y caliente, una cadena y siete, red lenta, tienda fallida y cambio de código postal. Registrar mediana y percentil 95 del toque a primera fila útil, fin de página y apertura de ficha, junto con solicitudes, bytes, filas, duplicados y errores por pantalla. Separar red, transformación y espera de imágenes. Exigir orden correcto y cero duplicados, reintentos sin límite o bloqueos. No extrapolar ahorro de latencia a partir del número de filas.
