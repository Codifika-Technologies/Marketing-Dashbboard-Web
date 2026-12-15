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

`node scripts/qa-campaign-confirmation.mjs` comprueba la revisión final en seis anchos con Edge headless y datos temporales. Mantiene el envío desactivado, simula la disponibilidad para revisar las variantes de UI e intercepta la publicación sin iniciar un worker ni enviar correos. Los resultados y capturas quedan en `docs/qa/campaign-publication-local`, excluido de Git.

## Producción

Las campañas admiten Amazon SES con un destinatario por petición, remitente asociado a la cuenta aprobada, bajas, supresión y eventos SNS firmados. La confirmación conserva una copia de la audiencia; las campañas confirmadas se pueden pausar y reanudar sin volver a enviar los destinatarios procesados. Los resultados inciertos requieren revisión.

La revisión final utiliza **Publicar y enviar campaña** y retira «Ver demostración» del dashboard. El botón se habilita cuando la campaña está lista; el clic publica todos sus destinatarios elegibles revisados, conservando los límites de envío. El servidor exige intención explícita, cantidad exacta y revisión vigente; rechaza listas modificadas y publicaciones duplicadas. La selección de vista previa solo cambia el correo consultado.

El correo utiliza HTML con estilos inline y tabla de hasta 600 px, contenido de hasta 560 px e imágenes de firma de hasta 240 px. Conserva proporciones, dimensiones menores, adaptación móvil y los recursos CID privados. La vista previa usa el mismo formato; una firma antigua sin sección explícita necesita reeditarse para obtener el límite específico. `node scripts/qa-email-layout.mjs` valida el HTML sin enviar correo; `CODIFIKA_QA_EMAIL_IMAGES=true node scripts/qa-campaign-confirmation.mjs` prueba además carga, revisión y publicación interceptada con dos PNG ficticios.

Los cupos iniciales son 300 intentos por asesor y 3,000 compartidos en las últimas 24 horas, a un ritmo global de un mensaje por segundo. Son límites de la aplicación y deben contrastarse con la cuota y reputación reales de SES. El proceso de campañas requiere un supervisor separado; se incluye `deploy/codifika-marketing-worker.service`, que no debe iniciarse con los envíos desactivados. El diagnóstico `npm run check:ses` comprueba parámetros privados sin enviar correos ni consultar AWS. No acredita la conexión real de SNS ni autoriza activar campañas.

Destino autorizado: `https://marketing.codifika.net`. Se necesita un servidor Node con almacenamiento persistente, HTTPS y un proxy configurado exclusivamente para ese hostname. No es una exportación estática y no debe instalarse en un filesystem efímero sin adaptar la persistencia.

La autorización para publicar no implica que el despliegue ya se haya realizado. Consultar [DEPLOYMENT.md](DEPLOYMENT.md) y verificar el entorno antes de modificar servicios existentes. Conservar la web principal y los registros de correo, incluido el MX de `marketing.codifika.net`.

## Recursos

Marca y visualizaciones originales de CODIFIKA. Iconos Lucide bajo ISC. Fuentes Inter y Manrope bajo sus licencias OFL incluidas en `apps/marketing/public/fonts`. Recursos proporcionados por CODIFIKA para este proyecto; la publicación del código no concede una licencia adicional sobre su marca ni sus datos.


## Perfil de usuario

Nombre visible, cargo y teléfono opcionales, color del avatar y firma de texto predeterminada para nuevas campañas. El bloque de usuario y el avatar superior abren Configuración. El correo, rol y aprobación permanecen administrados por los controles existentes. La firma se puede modificar por campaña y no altera mensajes ya guardados.

Cambio de contraseña con validación de la actual, rotación de cookie HttpOnly y cierre de otras sesiones; también se pueden cerrar otras sesiones conservando la actual. La API privada limita entradas y frecuencia y no entrega tokens en su JSON.

Validación aislada: `node --test tests/marketing-profile.test.mjs` y `node scripts/qa-marketing-profile.mjs` (requiere build y Edge local). Estos flujos usan datos ficticios y envío apagado.


## Gestión de tarjetas de campañas

Las tarjetas permiten archivar y restaurar campañas, y eliminar borradores sin destinatarios con confirmación. Sin archivar y Archivadas separan las vistas. Las campañas activas deben pausarse y terminar sus mensajes en tránsito antes de archivarlas; restaurar no reanuda ni repite envíos. Se conservan bajas, intentos, eventos, contactos y archivos privados.

Validación aislada: `node --test tests/marketing-campaign-management.test.mjs` y, después del build, `node scripts/qa-campaign-management.mjs`. Envíos reales y worker apagados.
