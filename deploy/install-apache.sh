#!/usr/bin/env bash
set -euo pipefail
if [ "$(id -u)" != 0 ]; then printf 'Run with sudo and the service username.\n' >&2; exit 1; fi
owner="${1:?Service username required}"
id "$owner" >/dev/null
if [ "$owner" = root ]; then printf 'A non-root service user is required.\n' >&2; exit 1; fi
curl --fail --silent --output /dev/null http://127.0.0.1:3004/iniciar-sesion
site=/etc/apache2/sites-available/codifika-marketing.conf
acme=/var/lib/codifika-marketing/acme
if [ -e "$site" ]; then cp -p "$site" "$site.backup.$(date +%Y%m%d%H%M%S)"; fi
install -d -m 755 "$acme/.well-known/acme-challenge"
a2enmod proxy proxy_http headers ssl >/dev/null
cat > "$site" <<'APACHE'
<VirtualHost *:80>
    ServerName marketing.codifika.net
    ProxyPreserveHost On
    LimitRequestBody 6291456
    Alias /.well-known/acme-challenge/ /var/lib/codifika-marketing/acme/.well-known/acme-challenge/
    <Directory /var/lib/codifika-marketing/acme/.well-known/acme-challenge/>
        Require all granted
        Options None
        AllowOverride None
    </Directory>
    ProxyPass /.well-known/acme-challenge/ !
    ProxyPass / http://127.0.0.1:3004/
    ProxyPassReverse / http://127.0.0.1:3004/
    ErrorLog ${APACHE_LOG_DIR}/codifika-marketing-error.log
    CustomLog ${APACHE_LOG_DIR}/codifika-marketing-access.log "%a %t \"%m %U %H\" %>s %b"
</VirtualHost>
APACHE
a2ensite codifika-marketing.conf >/dev/null
apache2ctl configtest
systemctl reload apache2
certbot certonly --webroot --webroot-path "$acme" --domain marketing.codifika.net --non-interactive --keep-until-expiring
test -f /etc/letsencrypt/live/marketing.codifika.net/fullchain.pem
cat > "$site" <<'APACHE'
<VirtualHost *:80>
    ServerName marketing.codifika.net
    Alias /.well-known/acme-challenge/ /var/lib/codifika-marketing/acme/.well-known/acme-challenge/
    <Directory /var/lib/codifika-marketing/acme/.well-known/acme-challenge/>
        Require all granted
        Options None
        AllowOverride None
    </Directory>
    RedirectMatch permanent ^/(?!\.well-known/acme-challenge/)(.*)$ https://marketing.codifika.net/$1
    CustomLog ${APACHE_LOG_DIR}/codifika-marketing-access.log "%a %t \"%m %U %H\" %>s %b"
</VirtualHost>
<VirtualHost *:443>
    ServerName marketing.codifika.net
    SSLEngine On
    SSLCertificateFile /etc/letsencrypt/live/marketing.codifika.net/fullchain.pem
    SSLCertificateKeyFile /etc/letsencrypt/live/marketing.codifika.net/privkey.pem
    IncludeOptional /etc/letsencrypt/options-ssl-apache.conf
    SSLProtocol -all +TLSv1.2 +TLSv1.3
    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto "https"
    Header always set Strict-Transport-Security "max-age=86400"
    LimitRequestBody 6291456
    ProxyPass / http://127.0.0.1:3004/
    ProxyPassReverse / http://127.0.0.1:3004/
    ErrorLog ${APACHE_LOG_DIR}/codifika-marketing-error.log
    CustomLog ${APACHE_LOG_DIR}/codifika-marketing-access.log "%a %t \"%m %U %H\" %>s %b"
</VirtualHost>
APACHE
apache2ctl configtest
systemctl reload apache2
loginctl enable-linger "$owner"
install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/letsencrypt/renewal-hooks/deploy/codifika-marketing-reload <<'HOOK'
#!/bin/sh
if [ "$RENEWED_LINEAGE" = /etc/letsencrypt/live/marketing.codifika.net ]; then
    apache2ctl configtest && systemctl reload apache2
fi
HOOK
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/codifika-marketing-reload
curl --fail --silent --output /dev/null https://marketing.codifika.net/iniciar-sesion
printf 'Marketing HTTPS configured; existing virtual hosts preserved.\n'
