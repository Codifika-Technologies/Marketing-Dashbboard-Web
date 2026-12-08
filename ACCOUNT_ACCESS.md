# Confirmación de correo y usuarios de marketing

Decisión del cliente del 08/12/2026: confirmar el correo permite entrar directamente como asesor. Sustituye la aprobación manual de nuevas cuentas. Los administradores y las entradas deshabilitadas del listado privado conservan sus permisos.

## Funcionamiento

1. `/registro` recibe nombre y correo, sin contraseña. Registra una solicitud pendiente y envía un enlace mediante Mailgun.
2. El enlace caduca a los cinco minutos y se consume una sola vez. Better Auth conserva su identificador con hash. Antes de confirmarlo no se crea una identidad ni una sesión para el usuario nuevo.
3. La confirmación crea la cuenta y abre el espacio de asesor. En próximos accesos se solicita otro enlace desde `/iniciar-sesion`.
4. Los registros repetidos no sustituyen identidades, nombres confirmados ni permisos. El alta genérica y las contraseñas en el dominio público continúan bloqueadas.

El registro no permite elegir rol ni agente. El nuevo identificador de asesor se deriva del ID interno de usuario. Sus leads y archivos permanecen privados, y no se incorpora al reparto público de solicitudes del chatbot. Las campañas mantienen su interruptor independiente deshabilitado.

## Administración

La opción **Usuarios** solo aparece en sesiones administrativas reales. `GET /api/usuarios` comprueba de nuevo la sesión y el rol; devuelve 401 sin sesión y 403 para asesores. Permite buscar y paginar solicitudes pendientes y usuarios confirmados, consultar permisos, sesiones sin caducar, último inicio y los últimos 50 intentos de registro. Las sesiones vigentes no representan presencia en línea. La verificación acredita el control del correo, no la identidad laboral.

No se amplía el acceso a leads, archivos o campañas de otros usuarios. No se incorporan cambios de rol, borrados ni aprobación manual.

## Controles

- Origen estricto, tamaño JSON de 4096 bytes, validación de campos y honeypot.
- Tres registros por correo y veinte globales cada quince minutos; envío de enlaces limitado además a cinco por correo y cien globales en ese periodo. Claves de limitadores con hash.
- Correo de acceso sin rastreo de clics ni aperturas, sin credenciales en navegador o logs. Remitente y clave únicamente en el entorno privado del servidor.
- Intentos mínimos: correo declarado válido o nulo, resultado y fecha. Sin IP, contraseñas, tokens ni cuerpos de solicitudes; máximo 5,000 eventos y ventana de 30 días, con limpieza al recibir registros. Solicitudes pendientes sin cuenta de más de 30 días se limpian al registrar.
- Fechas de Better Auth normalizadas desde ISO o milisegundos para ordenar altas y excluir sesiones caducadas correctamente.
- Pruebas y capturas utilizan bases y buzón simulado temporales; nunca el almacenamiento operativo.

Para revocar una cuenta verificada, el operador puede añadir/deshabilitar su entrada en el listado privado de asesores con su ID interno de agente. Los administradores continúan definidos exclusivamente por ese archivo, fuera de Git. No existe elevación de permisos desde el formulario.

## Validación del 08/12/2026

Diez pruebas específicas correctas: registro, confirmación, acceso automático, rechazo de enlaces caducados/reutilizados, permisos, aislamiento de leads, fechas/sesiones, fallos de proveedor y límites. Dieciocho pruebas de regresión de autenticación, aprovisionamiento, worker y demostración correctas. Lint, TypeScript y compilación de producción correctos.

Playwright comprobó cuatro tamaños de registro (1440×900, 390×844, 320×568 y 844×390), administración en escritorio/móvil y siete comprobaciones funcionales: sin errores de consola, desbordamiento ni infracciones axe detectadas. Las capturas fueron inspeccionadas. El script genera evidencia local en `docs/qa/marketing/accounts`, excluida de Git. La prueba aislada no demuestra recepción de correo real; esta debe comprobarse por separado con un destinatario autorizado. Operación y configuración en [DEPLOYMENT.md](DEPLOYMENT.md).

El script `scripts/qa-marketing-accounts.mjs` requiere una compilación previa y Chromium de Playwright. Puede seleccionarse un ejecutable instalado mediante `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. El transporte simulado exige loopback y destinatarios `example.com`.

Referencias técnicas: [Magic Link de Better Auth](https://better-auth.com/docs/plugins/magic-link) y [API HTTP de Mailgun](https://documentation.mailgun.com/docs/mailgun/user-manual/sending-messages/send-http).
