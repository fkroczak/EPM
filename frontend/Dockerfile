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
RUN echo "Stand $EPM_STAND" && apk upgrade --no-cache
USER 101
COPY --from=bau /bau/dist /srv/web
