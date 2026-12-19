# Revisión de seguridad del API — 25/11/2026

Revisión solicitada tras el análisis de 401 del API Gateway. Producción
`gkffvigcnsesbaihycay`, alrededor de las **12:55 Europe/Madrid**. Solo lectura
de esquema, permisos, policies, triggers y funciones, más comprobaciones de
lectura con roles. No se han cambiado datos, cuentas, permisos ni configuración.

## Conclusión

El rechazo de peticiones sin clave API es correcto, pero **no demuestra por sí
solo seguridad del API**: la clave anon/publishable de una app móvil es pública.
Un cliente ajeno puede usarla y crear/iniciar su propia cuenta. La autorización
debe seguir siendo correcta cuando ese cliente llama directamente al API.

La revisión encuentra **dos debilidades concretas** que no aparecen como tales
en Security Advisor: consentimiento de amistad insuficientemente protegido y
exposición de columnas internas del perfil a otros usuarios.

## Prioridad alta: amistad aceptada sin consentimiento

Evidencia viva:

- `friendships insert: requester` solo exige `requester_id = auth.uid()`.
- authenticated puede insertar **todas** las columnas, incluido `status`.
- `status` admite `pending` y `accepted`; su default `pending` no impide que
  otro cliente envíe explícitamente el segundo valor.
- El único trigger no interno, `friendships_rate_limit`, comprueba cantidad
  reciente. No fuerza el estado pendiente ni comprueba consentimiento.
- Los FK, UNIQUE y CHECK existentes no prohíben esa inserción.
- La policy UPDATE autoriza al destinatario, pero los grants también permiten
  modificar las identidades y marcas temporales de la fila. Deben ser inmutables
  para los clientes; no basta con comprobar quién es el destinatario final.

Por tanto, el modelo de permisos permite a un usuario autenticado crear una
relación ya aceptada con otro perfil cuyo UUID conozca, sin aprobación de este.
Es una conclusión de revisión de permisos/condiciones de producción; **no se
ha ejecutado esa inserción contra personas reales**.

Impacto relacionado:

- `profiles select: visible` usa `has_friendship(id)` para dar visibilidad.
- `has_friendship` considera cualquier fila entre ambas cuentas, incluso
  `pending`; no filtra `status = 'accepted'`.
- `can_view_private_avatar` sí exige amistad aceptada, pero acepta el estado
  que la tabla permite crear de forma indebida. La ruta de autorización del
  avatar privado queda expuesta a esa combinación.
- Esto no entrega la sesión o contraseña de la víctima ni concede membresía
  en sus grupos. El alcance identificado es amistad, perfil y acceso a su
  avatar privado mediante las reglas descritas.

Corrección propuesta, aún **sin aplicar**: exigir nuevas solicitudes pendientes,
sellar tiempos en servidor, impedir cambios de identidades, restringir aceptación
al destinatario y a una transición válida, y distinguir amistad aceptada de
visibilidad mínima para solicitudes entrantes. Preservar la pantalla de solicitudes
recibidas: el destinatario debe poder reconocer al remitente sin abrir el perfil
privado del destinatario al remitente por el mero envío de una solicitud.
La app actual inserta sin `status` y acepta con UPDATE de `status`; debe verificarse
su compatibilidad antes de desplegar restricciones.

## Prioridad media: columnas internas del perfil visibles a terceros

authenticated tiene SELECT sobre las **19 columnas** de `public.profiles`.
La policy permite leer la fila de otro usuario cuando es `discoverable`, comparte
grupo o `has_friendship` devuelve true.

Eso incluye `postal_code`, `region`, `catalog_stores`, `lidl_store_id`,
`premium_until`, `onboarding_step` y `word_game_blocked_until`, además de nombre,
username y avatar. El cliente suele seleccionar solo algunos campos, pero un
cliente distinto puede pedir las otras columnas directamente. RLS restringe
filas; no oculta automáticamente columnas de una fila visible.

Debe separarse el perfil público de preferencias y estado interno, manteniendo
acceso completo del titular a sus propios datos. Reducir una proyección SELECT
en la app no corrige el permiso del servidor. La debilidad de amistad anterior
también puede ampliar qué filas resultan visibles.

No se han descargado valores personales ni comprobado código postal o avatar
de ninguna persona. La evidencia se limita a nombres de columnas, grants,
policies y definiciones de funciones.

## Controles que sí se han comprobado

- Ninguna tabla ordinaria/particionada de `public` aparece sin RLS.
- Con rol anon: **cero filas visibles** de profiles, groups, group_members,
  shopping_lists, list_items, notifications, push_tokens y price_alert_rules.
- Con rol authenticated y UUID sintético sin relaciones: **cero filas** en
  grupos, listas, ítems, notificaciones, push tokens y reglas de alertas.
  No se usa una cuenta real ni se crea una de prueba.
- Las nueve vistas de `public` inspeccionadas usan `security_invoker=true`.
- Las ocho funciones SECURITY DEFINER señaladas por Advisor no tienen EXECUTE
  para anon y tienen search_path fijado. Las consultas de notificaciones de
  alertas comprueban titularidad. Esto no elimina las debilidades descritas.
- anon/authenticated no pueden crear objetos en el esquema public.

Son verificaciones de alcance limitado. No constituyen una auditoría completa
de todos los endpoints, funciones, Storage, artefactos publicados o historial.

## Otros avisos de hardening

Security Advisor devuelve un WARN de extensión `pg_trgm` en public, ocho WARN
de funciones SECURITY DEFINER ejecutables por authenticated, un WARN de
protección de contraseñas filtradas desactivada y 30 INFO de RLS sin policies.
Las tablas internas sin policies no deben abrirse para eliminar un INFO.

Conviene habilitar protección de contraseñas comprometidas donde se admitan
contraseñas. Hay hashes de contraseña en Auth, pero ese dato no determina por sí
solo el flujo usado por cada cuenta. Mover pg_trgm requiere revisar dependencias;
no es una actuación urgente para los 401 ni se ha demostrado una explotación por
esa ubicación de la extensión.

No se ha investigado si alguien aprovechó las debilidades. No se publican cambios,
se rotan claves ni se modifica infraestructura. Solo documentación local sin commit.

## Evidencia y referencias

- [Metadatos y verificaciones de producción](seguridad-api-2026-11-25-verificacion.json).
- [Análisis anterior del API Gateway](api-gateway-2026-11-25.md).
- [Supabase: claves públicas y límites de su protección](https://supabase.com/docs/guides/getting-started/api-keys).
- [Supabase: RLS, grants y filas](https://supabase.com/docs/guides/database/postgres/row-level-security).
- [Supabase: protección de contraseñas filtradas](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
- [Advisor de funciones privilegiadas](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable).
- [Advisor de extensiones en public](https://supabase.com/docs/guides/database/database-linter?lint=0014_extension_in_public).
