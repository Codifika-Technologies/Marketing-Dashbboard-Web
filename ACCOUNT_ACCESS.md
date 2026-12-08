# Registro con contraseña y aprobación administrativa

Decisión actual del cliente del 08/12/2026: registro con nombre, correo y contraseña; acceso únicamente tras aprobación administrativa. **Sustituye el acceso automático por enlace de correo.** Mailgun queda disponible para campañas y no interviene en registro o login.

1. /registro recibe nombre, correo, contraseña de 12–128 caracteres y confirmación. Crea la cuenta pendiente, con hash de Better Auth y sin sesión.
2. El administrador abre Usuarios y elige Aprobar, Rechazar o Suspender. La decisión y el administrador quedan en un historial privado.
3. Después de aprobar, el asesor inicia sesión con correo y contraseña. Suspender o rechazar elimina sus sesiones; cada solicitud vuelve a comprobar el permiso.
4. Los administradores siguen definidos solo en el listado privado. El formulario público no inicializa ni sustituye sus contraseñas, ni permite elegir roles.
5. Los registros repetidos no reemplazan contraseñas, nombres o permisos. Las cuentas públicas antiguas verificadas que no figuren en el listado autorizado quedan pendientes. Cuentas antiguas sin contraseña requieren configuración privada antes de habilitarlas. No hay recuperación de contraseña por correo en este flujo.

La aprobación no prueba el control del correo. El administrador debe comprobar que la solicitud corresponde al equipo. Los asesores conservan sus espacios privados y no se incorporan al reparto público del chatbot. Las campañas siguen deshabilitadas.

## Inicializar la contraseña del administrador

Solo un operador con acceso al servidor puede ejecutar scripts/set-admin-password.mjs desde apps/marketing, usando Node 24 y el entorno privado de producción. La terminal solicita correo y contraseña oculta con confirmación. Solo admite administradores habilitados en el listado privado, y nunca reemplaza una contraseña existente. No introducir contraseñas como argumentos ni en Git, chat o archivos de ejemplo. create-advisor.mjs conserva su uso exclusivamente local.

## Controles y validación

Origen estricto, límites persistentes, JSON acotado, honeypot, alta genérica y enlaces bloqueados, autorización administrativa en servidor, revocación y auditoría. Los intentos se conservan hasta 30 días y 5,000 eventos, sin contraseñas, tokens, IP ni cuerpos de formularios.

Diez pruebas específicas correctas: registro pendiente, contraseñas, protección de administradores y duplicados, aprobación, aislamiento comercial y revocación. Lint, TypeScript y build de producción correctos. Playwright comprobó registro sin scroll a 1440×900, 390×844, 320×568 y 844×390, y Usuarios en escritorio/móvil: cero infracciones axe y errores de consola. Datos aislados; cero correos enviados.
