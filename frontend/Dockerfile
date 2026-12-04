# EPM Web: baut das Frontend und liefert es mit Nginx aus.
# Die Nginx-Konfiguration (TLS, API-Weiterleitung, Sicherheitsköpfe) kommt aus /srv/epm/nginx/epm.conf.
#   docker build -t epm-web:0.2.0 frontend
FROM node:24-alpine AS bau
WORKDIR /bau
ENV npm_config_fund=false npm_config_audit=false npm_config_update_notifier=false
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine
# Sicherheitsupdates von Alpine, die jünger sind als das Basis-Image (EPM_STAND von epm-update: neu je Tag)
ARG EPM_STAND=0
USER root
# nginx selbst kommt aus dem Paketarchiv von nginx.org (wie im offiziellen Image) – dessen Korrekturen erscheinen oft Wochen vor
# einem neuen Basis-Image (nginx 1.30.7, „nginx2root“, 18.11.2026). Das Image legt nginx und seine Module auf die genaue
# Version fest (/etc/apk/world); für die Aktualisierung gilt stattdessen „neueste von nginx.org“ (Kennung @nginx, damit
# nicht das anders aufgebaute nginx von Alpine kommt). Klappt das nicht, bleibt alles beim Stand des Images – die
# Sicherheitsprüfung meldet das. Danach die Rechte wie im Image (läuft ohne root, Benutzer 101).
RUN echo "Stand $EPM_STAND" \
 && apk upgrade --no-cache \
 && cp /etc/apk/world /tmp/world \
 && if wget -q -O /etc/apk/keys/nginx_signing.rsa.pub https://nginx.org/keys/nginx_signing.rsa.pub \
      && echo "@nginx https://nginx.org/packages/alpine/v$(cut -d. -f1,2 /etc/alpine-release)/main" >> /etc/apk/repositories \
      && sed -i -E 's/^(nginx(-module-[a-z0-9-]+)?)=.*$/\1@nginx/' /etc/apk/world \
      && apk upgrade --no-cache; then \
      sed -i 's/@nginx$//' /etc/apk/world; \
    else cp /tmp/world /etc/apk/world; echo "WARNUNG: nginx.org nicht erreichbar – nginx wie im Basis-Image"; fi \
 && rm -f /tmp/world /etc/apk/keys/nginx_signing.rsa.pub && sed -i '/nginx.org\/packages/d' /etc/apk/repositories \
 && chown -R 101:0 /var/cache/nginx && chmod -R g+w /var/cache/nginx \
 && nginx -v
USER 101
COPY --from=bau /bau/dist /srv/web
