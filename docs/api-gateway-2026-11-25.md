# API Gateway de QuéFalta — 25 de noviembre de 2026

Consulta de producción en **solo lectura**, proyecto `gkffvigcnsesbaihycay`.
Ventana fija: **24/11/2026 12:39:32 → 25/11/2026 12:39:32, Europe/Madrid**
(`2026-11-24T11:39:32Z` → `2026-11-25T11:39:32Z`).

## Resultado

Los registros no muestran una caída general del servicio. De **632.739 peticiones**
registradas, **1.621 son HTTP 4xx (0,256 %)** y **75 son HTTP 500 (0,0119 %)**.
El **98,09 % de los 4xx** son peticiones sin clave API identificadas por su
user-agent como `OAI-SearchBot/1.4`, rechazadas correctamente por el Gateway.

Desde **24/11 a las 23:02 Madrid** hasta el final de la ventana hay **193.137
peticiones sin HTTP 5xx**. El último 500 comenzó a las **23:01:38 del día 24**;
su timeout SQL se registró a las **23:01:46**.

Los contadores de logs pueden incorporar eventos con retraso. Las consultas
exploratorias dieron 1.589 rechazos por falta de clave y la agrupación final,
1.590; las cifras de este resumen proceden de la agrupación final. No se
extrapolan a todo el día 25 ni al periodo posterior a las 12:39:32.

## Desglose de los 4xx

| Eventos | Respuesta | Causa comprobada | Evaluación |
| ---: | --- | --- | --- |
| 1.590 | 401 / `UNAUTHORIZED_MISSING_API_KEY` | Consultas GET de catálogo sin clave API; UA `OAI-SearchBot/1.4`. | Rechazo correcto del Gateway. No indica error de Postgres ni acceso a datos en esas peticiones. |
| 12 | 406 / `PGRST116` | Lecturas de `groups` por ID con respuesta singular; cinco usuarios identificados. | Revisar el manejo de grupos no disponibles en la app. |
| 7 | 401 / `PGRST303` | Dos usuarios iOS enviaron JWT caducados a grupos, notificaciones y actividad. | Revisar coordinación entre restauración de sesión y primeras consultas. |
| 3 | 403 / logout | Auth: `User from sub claim in JWT does not exist`. | Token de una cuenta que Auth ya no encuentra. El cliente debe terminar la limpieza local. |
| 4 | 405 / verify | Peticiones HEAD a enlaces de verificación, sin UA. | Método no admitido; posible inspección automática de enlaces, sin atribución demostrada. |
| 3 | 400 / Auth | Un fallo de PKCE, un correo con formato inválido y un refresh rechazado por Auth. | Casos aislados de validación/autenticación. |
| 1 | 400 / `42703` | curl solicitó `display_name` a `lidl_store_products`, donde no existe. | Consulta manual incorrecta; no demuestra una migración ausente de la app. |
| 1 | 404 / `PGRST205` | Cliente Node consultó `lidl_fleet_queue`, no encontrada en el schema cache. | Revisar el script o diagnóstico que usa ese nombre. |

La identidad del bot se deduce del user-agent; no se ha verificado la titularidad
de sus IP. Hubo también consultas 200 con ese UA: el rechazo se refiere a las
peticiones concretas sin clave, no a un bloqueo global del bot. No se propone
abrir permisos para eliminar estos avisos.

### Grupos: 12 respuestas 406

Diez peticiones solicitan el detalle del grupo y dos comprueban únicamente su ID.
Las proyecciones coinciden con:

- `src/api/groups.ts`, `fetchGroupDetail`: `.eq('id', groupId).single()`.
- `src/api/groupPantry.ts`, `fetchGroupPantry`: comprobación de grupo con `.single()`.

La lectura singular falla cuando no hay una fila visible. Los logs no permiten
decidir si cada grupo se había borrado, si el usuario había perdido su membresía
o si quedaba una referencia local antigua. No se han consultado datos personales
para intentar reconstruir ese historial.

En el código local, `GroupDetailScreen` y `GroupMembersScreen` silencian el fallo
del detalle con `.catch(() => {})`. Conviene tratar explícitamente «grupo no
disponible», reconciliar la selección/cache y navegar fuera cuando corresponda.
Usar `.maybeSingle()` puede representar ausencia sin 406, pero debe conservarse
el rechazo de acceso: una despensa inaccesible no debe convertirse en una
despensa vacía válida. Esto es una propuesta, no un cambio aplicado.

### Sesiones: siete respuestas 401 reales de la app

- Tres peticiones a las **15:34:24 Madrid del día 24** usaron un token caducado
  hacía **8 min 57 s**.
- Cuatro peticiones a las **18:49:58 Madrid del día 24** usaron otro token
  caducado hacía **1 h 36 min 56 s**.

La expiración se ha calculado con el `expires_at` del JWT registrado, sin
conservar el token. No es una atribución basada únicamente en el HTTP 401.

El cliente tiene `autoRefreshToken: true`. `AuthContext` restaura la sesión al
volver a primer plano; otros consumidores también consultan datos al activarse.
Una carrera entre restauración y consultas es una hipótesis razonable, pero no
está demostrada por estos logs. La corrección debe coordinar esa recuperación y
tratar el fallo de sesión; no ampliar RLS ni revocar sesiones por un error de red.

El 400 de PKCE de Android indica que el code verifier no coincidió con el
challenge guardado. Debe investigarse aparte de los JWT caducados; se mantiene
el flujo PKCE y el canje de solo el código.

## Los 75 HTTP 500 son timeouts SQL

Todas las respuestas incluyen `PostgREST; error=57014`; Postgres registra
también 75 `canceling statement due to statement timeout` en la ventana.

| Operación | Timeouts | Último comienzo HTTP, Madrid |
| --- | ---: | --- |
| `claim_price_alert_deliveries` | 40 | 24/11 22:30:05 |
| Catálogo, búsqueda y publicación Lidl | 34 | 24/11 16:37:06 |
| `dashboard_illustration_queue` | 1 | 24/11 23:01:38 |

Los 40 de alertas son anteriores al despliegue por publicación de catálogo,
activo desde aproximadamente las **22:34:45 Madrid**. La verificación actual
confirma migración `20261124213431`, ausencia del antiguo bloque
`suppressed_arrival_batches` en claim y solo el cron nuevo
`recover-price-alert-work` entre los jobs de alertas. No reaparece el timeout
de claim después del cambio en esta ventana.

Los otros 35 no deben atribuirse automáticamente a claim: corresponden a
consultas diferentes. Los 34 de catálogo incluyen Carrefour (13), bonÀrea (6),
Gadis (4) y otras once operaciones individuales. El fallo del dashboard ocurrió
después del cambio de alertas y debe analizarse como consulta separada si vuelve
a aparecer. No se han ejecutado cargas de estrés ni aumentado timeouts.

Ninguno de estos 75 lleva user-agent nativo QuéFalta/okhttp o el identificador
`runtime=react-native`; hay workers, Node, navegadores y UA de bots. Eso no
demuestra ausencia de impacto indirecto ni que todos los navegadores sean bots.

## Salud y advisors

Proyecto `ACTIVE_HEALTHY`; advisors de salud sin avisos. Muestra SQL actual:
**28 conexiones cliente y cero sesiones bloqueadas**. Es una lectura puntual,
no una certificación de CPU, memoria o rendimiento de toda la jornada.

Separadamente, Security Advisor conserva 30 INFO de RLS sin policies y diez
hallazgos WARN: `pg_trgm` en public (1), funciones SECURITY DEFINER ejecutables
por authenticated (8) y protección de contraseñas filtradas desactivada (1).
Performance Advisor devuelve solo INFO: dos claves foráneas sin índice,
114 índices sin uso registrado y configuración absoluta de conexiones de Auth.
No son los avisos de API Gateway y no se han corregido dentro de este análisis.
Las funciones privilegiadas requieren revisión de autorización antes de decidir
si su exposición es intencional; el aviso por sí solo no prueba una vulnerabilidad.

## Prioridades

1. Manejar grupos no disponibles y evitar pantallas/referencias obsoletas.
2. Coordinar restauración de sesión con las consultas al volver a la app.
3. Mantener observación de la corrección de alertas; investigar las consultas de
   catálogo/dashboard si se repiten sus timeouts.
4. Tratar los rechazos sin API key como tráfico automatizado en la lectura de
   métricas. Investigar su origen si se quiere reducir el ruido, sin abrir acceso.

No se ha cambiado código de aplicación, datos, permisos, infraestructura,
schedulers, funciones ni migraciones. Sin build, OTA o commit. Solo se añade
documentación del diagnóstico. **`npx tsc --noEmit` correcto.**

## Evidencias y referencias

- [Contadores y verificaciones agregadas](api-gateway-2026-11-25-verificacion.json).
  Sin IP, IDs de cuentas, JWT, tokens de email ni URL crudas de peticiones.
- [API Gateway de QuéFalta](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/logs/edge-logs).
- [Logs de Postgres](https://supabase.com/dashboard/project/gkffvigcnsesbaihycay/logs/postgres-logs).
- [Corrección por publicación de catálogo](alertas-por-publicacion-2026-11-24.md).
- [Guía oficial de consultas y correlación de logs](https://supabase.com/docs/guides/observability/advanced-log-filtering).
- [Mover extensiones fuera de public](https://supabase.com/docs/guides/database/database-linter?lint=0014_extension_in_public).
- [Revisión de funciones SECURITY DEFINER expuestas](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable).
- [Protección de contraseñas filtradas](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
