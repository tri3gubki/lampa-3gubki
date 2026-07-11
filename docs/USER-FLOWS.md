# USER-FLOWS — карта пользовательских сценариев

Актуальность: 2026-07-01 (фаза 0 миссии v2). Формат: сценарий → цепочка
модулей (фронт `palinka-source/src/`, бэк `palinkacore/internal/`).
Это навигационная карта для тестов и рефакторинга; детали контракта —
в docs/API-MAP.md.

## 1. Главная

`app.js` → Activity home → `tmdb.js:351` GET /api/v1/home (бэк:
`controller/home.go`, discover-ленты, merge/dedup, TTL 2ч + prewarm) →
полки; при ошибке — клиентский фоллбэк на прямой TMDB (`torr_tmdb_proxy`).
Полка загрузок: `interaction/serial_row.js`/downloads_row (SSE + поллинг).

## 2. Поиск

Live-ввод → TMDB-подсказки → карточки. Поиск-попап: Back из карточки
закрывает весь попап — ФИЧА (закреплено). Торрент-поиск начинается только
из карточки («Смотреть»/«Раздачи»), не из общего поиска.

## 3. Карточка

Card.show → `tmdb.js:687` GET /api/v1/card (бэк `card.go`, TTL 12ч) +
`omdb_ratings.js` GET /api/v1/ratings + `watched_history.js` гидрация.
Кнопки: «Смотреть» → флоу 4; «Раздачи» → флоу 5.

## 4. «Смотреть» (управляемый автовыбор) — сердце продукта

Явная машина состояний (контракт — `torrents_modal/watch_flow.js`):
`SEARCH → PICK → PREPARE (actions.qbitWatch: reuse/add/poll-meta, счётчик
раздающих, отказы noseeds/generic) → RESOLVE_FILE (movie: крупнейший файл;
series: окно серий) → PLAY (WatchFlow.playFile — ЕДИНСТВЕННАЯ точка:
активация головы → playUrl-маршрут → преload-гейт → плеер)`. Local-first
путь (уже скачано) минует SEARCH..PREPARE и входит сразу в PLAY.

```
torrents_modal/movie.js | series.js
  → shared.js: search (search_cache.js), фильтры, bucketize по качеству,
    выбор ★ (release.js: детекторы/relevance/score; heavyFloor: Remux<30 /
    BluRay<20 сидеров не топ-1 при живой лёгкой альтернативе; битрейт-гейт W31)
  → [сериал] выбор сезона → выбор качества (или torr_autoplay_quality)
  → actions.js: qbitWatch(item):
      downloads_meta PUT → qbit add (category=online) →
      поллинг /torrents/files (~2с, до 60с DHT) → onReady
  → library.js playUrl(file):
      file.ext_audio → /hls/{hash}/{index}/master.m3u8   (аниме ext-озвучка)
      file.complete → /files/{path}                       (с диска)
      иначе        → /stream?link=&index=&preload         (догоняющий)
  → torrent.js preload-гейт (панель буферизации) → Player.play
  → бэк: resumeForStreaming (handlers_stream.go) снимает паузу, голова
    загрузки на активный файл (downloader, окно 256 кусков)
```

## 5. «Раздачи» (ручной выбор)

Тот же поиск/bucketize, но полный список: тяжёлые малосидовые релизы
остаются (гейт действует только на авто-★). Выбор раздачи → qbitWatch.

## 6. Просмотр и перемотка

Встроенный плеер (hls.js: `player/video.js:563` — выбор аудиодорожки для
/hls) или внешний (externalPlayer.js: IINA на Mac — позицию НЕ возвращает,
ограничение платформы; ViMu на ТВ — возвращает). Перемотка недокачанного:
Range → /stream → resumeForStreaming переставляет окно загрузки.
Инфо-панель буфера: player/info.js → Torserver.cache → POST /cache
(карта кусков, ЖИВОЙ путь).

## 7. Загрузки

`components/downloads.js`: SSE /events (1/с) + поллинг-фоллбэк
/torrents/info (кэш 4с). Бейджи: «⏳ N дн.» (category=online, janitor
удаляет через 48ч от последнего ViewedAt; ViewedAt бампится на
/torrents/active) | «Сохранено» (category=download, вечно). Модалка
раздачи: per-file прогресс, Play (→ playUrl), pause/resume, delete
(+ DELETE /files с X-Delete-Token).

## 8. История / продолжить просмотр / кросс-девайс

`watched_history.js` (history API, гидрация раз в сессию, fire-and-forget
PUT) + `state_sync.js` (state API: timeline/favorite, merge server+local,
debounce). Ключ Timeline: `utils/episodes_parser.js` из имени файла —
формула ОБЯЗАНА совпадать с `interaction/episode/episode.js`. Прогресс
после рестарта бэка — из piececompletion (progressFromDisk), до подгрузки
торрента.

## 9. Навигация пультом

`core/controller.js` (ENGINE): стрелки/Enter/Back. Модалка раздач:
влево/вправо — бакеты качества, вверх/вниз — раздачи, Back — на карточку.
Поиск-попап: Back закрывает попап (фича). Платформы: desktop Chrome,
LG webOS, Android/Google TV.

## 10. Настройки (доработки)

`settings/server.js`: qbittorrent_url/torrserver_url (авто `<origin>/lc`,
app.js ensureHomelabDefaults), torrserver_preload, delete-token.
`settings/profile.js`: torr_autoplay_quality ('ask'), torr_profile_hdr/
voice/priority. Прочие флаги: torr_state_sync, torr_tmdb_proxy
(дефолты ВКЛ, '0' — откл → фоллбэк). trackers.js: управление
search_sources через /api/v1/settings.

## Поисковый стек (целевой, фаза 2)

kinozal (cardigann, живой скрейп с логином, ECH) + rutracker via mytracker
(локальный индекс :9118, JacRed-протокол; свежесть — id-discovery по
публичному API + rolling refresh сидеров + metadata-resync онгоингов).
Удаляются: rutor, megapeer, внешний jacred, беларусский туннель.
