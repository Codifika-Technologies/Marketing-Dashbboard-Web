# Publicación en marketing.codifika.net

## Inventario previo

Revisar por SSH el sistema, proxy existente, contenedores, puertos 80/443/3004, memoria y disco. Respaldar la configuración afectada y conservar los servicios de web y correo. No instalar otro proxy en los mismos puertos ni reiniciar todo el servidor para añadir el portal. Las instrucciones siguientes son una preparación; el destino y método efectivos dependen de ese inventario.

## Entorno privado

Usar un secreto de autenticación productivo nuevo, distinto del local, y los parámetros de Mailgun del dominio/remitente verificado. Preparar `/etc/codifika-marketing.env` con permisos restringidos, fuera del repositorio:

```dotenv
MARKETING_ORIGIN=https://marketing.codifika.net
MARKETING_LOCAL_MODE=false
MARKETING_AUTH_SECRET=
MARKETING_DATA_DIR=/var/lib/codifika-marketing/auth
CODIFIKA_DATA_DIR=/var/lib/codifika-marketing/business
MAILGUN_API_KEY=
MAILGUN_DOMAIN=
MAILGUN_FROM=
MAILGUN_REGION=us
MAILGUN_WEBHOOK_SIGNING_KEY=
MARKETING_SEND_ENABLED=false
NEXT_PUBLIC_WEBSITE_URL=https://codifika.net
```

No completar estos valores en Git. Provisionar las listas privadas `advisors.json` y `agents.json` de forma segura, con identificadores coincidentes; no copiar bases ni contraseñas de desarrollo. Sin secreto y correo configurado, el acceso productivo permanece cerrado. La página puede publicarse antes, pero no debe anunciarse el acceso como operativo hasta verificarlo con un destinatario autorizado.

Cada entrada de `advisors.json` tiene `email`, `name`, `agentId`, `role` (`admin` o `advisor`) y `enabled`. Cada entrada de `agents.json` tiene `id`, `name`, `enabled` y opcionalmente `capacity` y `bookingUrl`. Consultar los validadores de `auth.ts` y `lib/server/sales.ts`; nunca provisionar identidades a partir de nombres supuestos.

## Servicio

El `Dockerfile` utiliza Node 24, compila en un entorno Linux, omite dependencias de desarrollo y ejecuta el portal con usuario sin privilegios. `compose.yaml` conserva datos en un volumen privado y publica únicamente `127.0.0.1:3004`. Preparar el entorno antes de iniciar:

```sh
docker compose build
docker compose up -d marketing
curl --fail --silent --output /dev/null http://127.0.0.1:3004/iniciar-sesion
```

No arrancar el proceso de campañas al publicar la web. El envío sigue deshabilitado. Las campañas requieren configuración y validación separadas; una campaña confirmada puede generar comunicaciones irreversibles.

Si el hosting utiliza Node supervisado en lugar de Docker, ejecutar `npm ci`, `npm run build` y `npm start` bajo un usuario de servicio propio, con las mismas variables y directorios persistentes. El proceso de producción escucha en loopback 3004 por defecto. No copiar `node_modules` de Windows a Linux. Mantener `lib/import-worker.mjs` y las fuentes del CLI disponibles.

## Dominio y proxy

Configurar un virtual host HTTPS de `marketing.codifika.net` hacia el puerto local de la aplicación, utilizando el proxy ya instalado. Permitir el tamaño requerido de carga (unos 6 MB) y omitir o redactar las queries de los enlaces de acceso y baja en los logs. Usar cookies seguras y conservar los encabezados de seguridad de la aplicación.

Añadir A/AAAA exclusivamente al destino confirmado del hosting. Conservar el MX y TXT del subdominio. No añadir un CNAME convencional junto a esos registros. Verificar el dominio y obtener/renovar un certificado válido antes de anunciar disponible HTTPS; mantener intactos los demás virtual hosts y buzones.

## Verificación y reversión

Comprobar HTTPS, login, registro, rechazo de endpoints privados sin sesión, diseño responsive, recursos y consola. Probar el acceso por correo solo con un destinatario autorizado. Revisar también la web principal y el correo existente después del cambio. No declarar habilitado el correo por disponer de MX.

Conservar la revisión anterior para revertir exclusivamente el servicio del portal y su virtual host/DNS nuevo si fuera necesario. No eliminar volúmenes ni ejecutar `docker compose down -v`. Mantener respaldos consistentes de SQLite y archivos; no copiar bases activas de forma inconsistente.

Los leads de la web y el portal solo se comparten si ambos utilizan el mismo volumen privado local. Alojar estas aplicaciones en máquinas distintas requiere una integración autenticada o una base común; este repositorio no afirma haberla desplegado.
