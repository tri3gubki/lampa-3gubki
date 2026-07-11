# Минимальный Dockerfile для самостоятельной сборки Palinka из исходников
# (yumata/lampa-source). Никаких кастомных правок исходников — голый upstream.
# Когда понадобится наша кастомизация — правки идут прямо в palinka-source/src/.

# ===== STAGE 1: build =====
FROM node:20-alpine AS build
WORKDIR /app

COPY palinka-source/ .

# legacy-peer-deps — у апстрим-движка старые зависимости с конфликтами в npm v8+
RUN npm install --legacy-peer-deps

# gulp build — наш кастомный task (см. exports.build в gulpfile.js):
# rollup-сборка app.js → плагины → SCSS → языки → sync_web → pack_github.
# Один pack_github не работает: ему нужен dest/app.js от merge-шага.
RUN npx gulp build

# Генерируем favicon.ico (16/32/64) и apple-touch-icon.png (180×180)
# из логотипа PALINKA. Тёмный фон #1d1f20 — как у самой страницы.
RUN apk add --no-cache imagemagick librsvg \
 && convert -background "#1d1f20" -density 400 \
      -resize 124x124 -gravity center -extent 180x180 \
      build/github/palinka/img/logo-icon.svg \
      build/github/palinka/apple-touch-icon.png \
 && convert -background "#1d1f20" -density 400 \
      -resize 56x56 -gravity center -extent 64x64 \
      build/github/palinka/img/logo-icon.svg \
      /tmp/favicon-base.png \
 && convert /tmp/favicon-base.png -define icon:auto-resize=16,32,48,64 \
      build/github/palinka/favicon.ico

# ===== STAGE 2: serve =====
FROM nginx:alpine

COPY --from=build /app/build/github/palinka/ /usr/share/nginx/html/

# nginx-конфиг как ШАБЛОН — официальный entrypoint nginx-alpine envsubst'ит
# /etc/nginx/templates/*.template в /etc/nginx/conf.d/, подменяя в нём
# ${VAR}-плейсхолдеры на значения env. Фильтр ^PALINKACORE_ оставляет нативные
# nginx-переменные ($host, $scheme, $http_range и т.д.) нетронутыми.
# Подмены:
#  - {PREFIX}/{domain} в /msx/start.json (sub_filter, не envsubst — runtime)
#  - PALINKACORE_TMDB_API_KEY / PALINKACORE_CDNMOVIES_TOKEN → подставляются в
#    sub_filter правила, которые на лету патчат JS-выдачу.
COPY palinka.conf /etc/nginx/templates/default.conf.template
ENV NGINX_ENVSUBST_FILTER="^PALINKACORE_"
# Дефолт TMDB-ключа — публичный ключ апстрим-движка (открыт в коде
# yumata/lampa-source): образ работает и при голом `docker run`, без compose/.env.
ENV PALINKACORE_TMDB_API_KEY=4ef0d7355d9ffb5151e987764708ce96

EXPOSE 80
# /index.html всегда доступен, nginx даже без проксирования к бэку.
# 127.0.0.1, а НЕ localhost: localhost внутри образа резолвится в IPv6 ::1
# первым, а nginx слушает только IPv4 0.0.0.0:80 → ложный unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget --quiet --tries=1 --spider http://127.0.0.1/ || exit 1
