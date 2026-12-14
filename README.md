# CODIFIKA · Marketing Dashboard

Portal comercial independiente: leads, oportunidades, archivos privados, contactos y preparación de campañas de correo. Cada asesor consulta su propio espacio. El registro solicita nombre, correo y contraseña; el administrador aprueba el acceso desde Usuarios. El inicio de sesión usa correo y contraseña, sin depender del correo. Los administradores conservan un directorio privado de usuarios, sesiones e intentos. Detalle en [ACCOUNT_ACCESS.md](ACCOUNT_ACCESS.md).

Este repositorio contiene código, recursos públicos autorizados y pruebas con datos ficticios. No contiene credenciales, bases de datos, listas privadas de asesores ni archivos de clientes. No incluye la web corporativa. Los módulos de `lib/` son dependencias de negocio necesarias del portal y conservan sus rutas originales.

## Desarrollo y validación

Requiere Node.js 24.22 o superior y npm. Instalar desde la raíz:

```sh
npm ci
npm run dev
```

Disponible en `http://127.0.0.1:3004`. La configuración se documenta en `apps/marketing/.env.example`; crear un archivo `.env.local` propio si hace falta. No utilizar modo local en un dominio público.

```sh
npm run lint
npm run typecheck
npm test
npm run security:scan
npm run build
npm run qa:registration
```

Las pruebas crean almacenamiento temporal y bloquean o simulan correo. El control visual requiere Chromium de Playwright; se puede indicar otro ejecutable instalado con `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. La ruta `/vista-previa` contiene exclusivamente ejemplos identificados como ficticios, sin conexión a datos reales.

`node scripts/qa-campaign-confirmation.mjs` comprueba la revisión final en seis anchos con Edge headless y datos temporales. Mantiene el envío desactivado, simula la disponibilidad para revisar las variantes de UI e intercepta la confirmación sin iniciar un worker ni enviar correos. Los resultados y capturas quedan en `docs/qa/campaign-confirmation`, excluido de Git.

## Producción

Las campañas admiten Amazon SES con un destinatario por petición, remitente asociado a la cuenta aprobada, bajas, supresión y eventos SNS firmados. La confirmación conserva una copia de la audiencia; las campañas confirmadas se pueden pausar y reanudar sin volver a enviar los destinatarios procesados. Los resultados inciertos requieren revisión.

Para confirmar se escribe `ENVIAR N`, con el número exacto de destinatarios revisados. Se aceptan mayúsculas, minúsculas y espacios adicionales en cliente y servidor; un número diferente o una revisión desactualizada se rechazan. La revisión muestra el cupo disponible, la selección de vista previa, la confirmación válida y los motivos que impiden enviar. Escribir la frase no pone la campaña en cola: siempre se requiere pulsar el botón.

Los cupos iniciales son 300 intentos por asesor y 3,000 compartidos en las últimas 24 horas, a un ritmo global de un mensaje por segundo. Son límites de la aplicación y deben contrastarse con la cuota y reputación reales de SES. El proceso de campañas requiere un supervisor separado; se incluye `deploy/codifika-marketing-worker.service`, que no debe iniciarse con los envíos desactivados. El diagnóstico `npm run check:ses` comprueba parámetros privados sin enviar correos ni consultar AWS. No acredita la conexión real de SNS ni autoriza activar campañas.

Destino autorizado: `https://marketing.codifika.net`. Se necesita un servidor Node con almacenamiento persistente, HTTPS y un proxy configurado exclusivamente para ese hostname. No es una exportación estática y no debe instalarse en un filesystem efímero sin adaptar la persistencia.

La autorización para publicar no implica que el despliegue ya se haya realizado. Consultar [DEPLOYMENT.md](DEPLOYMENT.md) y verificar el entorno antes de modificar servicios existentes. Conservar la web principal y los registros de correo, incluido el MX de `marketing.codifika.net`.

## Recursos

Marca y visualizaciones originales de CODIFIKA. Iconos Lucide bajo ISC. Fuentes Inter y Manrope bajo sus licencias OFL incluidas en `apps/marketing/public/fonts`. Recursos proporcionados por CODIFIKA para este proyecto; la publicación del código no concede una licencia adicional sobre su marca ni sus datos.
