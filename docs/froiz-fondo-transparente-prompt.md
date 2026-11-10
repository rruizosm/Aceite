# Prompt de continuación: fondos transparentes de Froiz

Continúa el trabajo existente de retirar el fondo de las fotografías oficiales de
productos de Froiz. Antes de generar, concilia el catálogo remoto, los manifiestos,
los recibos, los claims y las salidas nativas: algunos productos del listado ya
están terminados. Reutiliza los resultados válidos y procesa únicamente pendientes.

## Contexto y alcance

- Lee AGENTS.md, CONTEXTO.md y HANDOFF.md; no leas CLAUDE.md.
- Estado operativo: `assets/product-cutouts/froiz-20261107-continuation/progress.md`.
- Lotes: `froiz-20261104-imagegen-500`, `froiz-20261106-imagegen-500-02` y
  `froiz-20261107-imagegen-400-03`, bajo `assets/product-cutouts/`.
- Meta conjunta: 1.400 productos distintos, aprobados, publicados y verificados.
  Los recuentos del chat son históricos: usa los recibos actuales como evidencia.
- Conserva los enlaces previos y todos los campos del catálogo salvo la nueva
  `illustration_url` del producto aprobado. Conserva siempre `thumbnail`.
- No cambies la app, SQL, RLS ni otros supermercados; no hagas commit, push ni
  borrados remotos.

## Conciliación para evitar duplicados

1. Compara ID, URL y SHA-256 de la fuente entre todos los lotes, reservas y
   productos ya ilustrados. Si cualquiera coincide, investiga antes de generar.
2. Lee recibos y claims antes de reservar un ID. No ejecutes `init` ni elimines
   claims sin comprobar si hay una salida recuperable o una petición activa.
3. No regeneres aprobados/publicados. Revisa y reutiliza salidas pendientes.
4. Las 47 reservas antiguas del lote 02 están seleccionadas en el 03: no son
   reservas disponibles. Usa solo reservas inéditas y documenta toda sustitución.
5. El producto 2825 quedó excluido tras tres correcciones fallidas desde una
   fuente de 98 × 58 píxeles. Su sustituto es 7086, transferido de las reservas
   inéditas del lote 03; quedan 49. Conserva la evidencia del rechazo y no vuelvas
   a generar 2825 automáticamente.

## Trabajo por producto

Fuente inspeccionada y hash válido → claim exclusivo → ImageGen → registro →
limpieza autorizada → revisión visual → WebP → validación → publicación →
verificación → limpieza del PNG principal.

- Usa ImageGen integrado, una edición por producto y fondo transparente real.
  No cambies a CLI/API sin autorización expresa.
- Elimina únicamente el fondo exterior, sombras de apoyo y superficies de
  presentación. Conserva producto, envase, piezas, disposición, perspectiva,
  colores, reflejos, logotipos, texto y cantidades. No inventes etiquetas.
- Mantén opacas las superficies blancas del producto. Respeta los huecos reales,
  la transparencia del envase y los reflejos del vidrio.
- El producto debe quedar completo, con al menos un 5 % de margen transparente
  en cada lado, sin recortes, halos, objetos nuevos ni cuadrícula pintada.
- Registra inmediatamente cada salida nativa con su ID y sus hashes.
- El usuario autorizó con código solo limpiar alfa tenue exterior (1–7) fuera
  del rectángulo alfa≥8 ampliado 8 píxeles y añadir margen transparente. Conserva
  todo RGB y todo RGBA protegido; archiva el original y el informe de prueba.
- Compara original y resultado sobre fondo claro y oscuro antes de aceptar.
  Rechaza defectos de identidad, texto, piezas, bordes o transparencia.
- Una corrección vuelve solo al producto rechazado, con causa y evidencia;
  máximo tres correcciones. No rebajes los criterios para aprobar.

## Publicación y comprobaciones

Usa los scripts existentes con `FROIZ_BATCH_DIR` explícito. Prepara solo recibos
aprobados y procesados; WebP lossless RGBA, lado máximo 768 píxeles y comprobación
de píxeles decodificados. Ejecuta primero el publicador sin `--publish`; si valida,
publica las rutas `froiz/{id}/{sha16}.webp` y enlaza únicamente `illustration_url`.

Comprueba consulta anónima, HTTP, MIME, SHA-256, URL remota y conservación de
datos y enlaces previos. Solo después retira los PNG principales locales de los
productos publicados y verificados. Conserva fuentes, WebP, prompts, recibos,
comparativas, originales archivados e intentos rechazados.

## Evidencia y relevo

Actualiza `graph.md`, `checks.md`, `progress.md`, los README de lote y el estado
canónico. Para cada comprobación deja veredicto y ruta de evidencia. Define como
terminado que los 1.400 seleccionados estén aprobados, publicados, auditados y
con limpieza local comprobada. Ejecuta `npx tsc --noEmit` antes de cerrar.

Si una cuota, conexión o defecto impide terminar, registra el punto exacto,
los IDs afectados, las salidas recuperables y el siguiente paso. No anuncies
terminación mientras haya trabajo requerido pendiente.
