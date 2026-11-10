# Catálogo: verificación de scroll de retorno — 2026-11-06

## Cambio

- Retirados materiales Liquid Glass por fila/imagen de producto; quedan vistas
  opacas con los mismos estilos y controles.
- Recorte nativo fuera del viewport solo en Android; virtualización conservada.
- Separador de lista con identidad estable.

## Verificación

- TypeScript y ESLint dirigido: correctos.
- 53 pruebas seleccionadas: correctas. Incluyen renderizado/selección de productos,
  retención de pestañas, caché/paginación y física de la barra inferior.
- iPhone 15 Pro simulado, iOS 26.5, app de desarrollo con Metro: Dia, desplazamiento
  descendente y flick de retorno hacia arriba dejando acabar la inercia, tanto
  en lista como en cuadrícula. Confirmados los productos iniciales y el layout.
- Grabación de lista: `/private/tmp/quefalta-reverse-scroll-20261106.mp4`.
- Muestreo de vídeo: `/private/tmp/quefalta-scroll-frames.csv`.
- 166 muestras con diferencia media de imagen >2/255 en la región de contenido.
  Excluido el primer intervalo, correspondiente a la espera estática previa al
  gesto: 165 intervalos, máximo 36,667 ms, p95 20 ms, ninguno superior a 50 ms.

## Límites

Los intervalos de una grabación del simulador no son FPS medidos en un iPhone.
No hay captura de referencia previa comparable ni se atribuye un porcentaje de
mejora. Pendiente validar una build Release en dispositivo físico, incluyendo
memoria, catálogos largos y tamaño de texto accesible. Los archivos `/private/tmp`
son temporales. No se ha publicado ni modificado el backend.


## Revisión posterior: persiste en lista con Expo/Metro

El usuario confirmó que el síntoma persistía. La primera captura corta y las
pruebas funcionales no demostraban que la fluidez estuviera resuelta.

La vista lista pasa a FlashList 2.3.3 (solo JavaScript). El wrapper reutiliza la
integración de gestos y eventos del pager. Se conservan la cuadrícula FlatList y
la retención de la pestaña de Productos. El reciclador prepara dos alturas de
pantalla y separa las celdas promocionales/cambios de precio por tipo.

El gesto de favoritos se reinicia al cambiar de identidad; los callbacks de
productos anteriores quedan invalidados. Se mantienen cantidades por súper/id
y la protección de imágenes por URI. El anclaje automático del reciclador queda
desactivado para no corregir el offset durante la inercia.

TypeScript, ESLint dirigido y 64 pruebas seleccionadas pasan. Se recorrió Dia en
el simulador conectado a Metro en ambos sentidos. La grabación ampliada en
`/private/tmp/quefalta-dia-recycling-20261106.mp4` coincide con consultas de
accesibilidad de la automatización: no constituye un benchmark de FPS aislado ni
una comparación equivalente con la primera captura. La muestra nativa inicial
no correspondió a un recorrido válido de Dia y no se utiliza como evidencia de
causa. La conexión al inspector de JavaScript no produjo un perfil utilizable.

Queda pendiente confirmar el síntoma en la sesión de Expo/Metro del usuario y
validar rendimiento/memoria en una build Release física. Sin publicación.
