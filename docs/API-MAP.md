# API-MAP — контракт фронт ↔ PalinkaCore

Актуальность: 2026-07-01 (фаза 0 миссии v2). Источник истины — код:
`palinkacore/internal/controller/router.go` + `api/api.yaml` (бэк),
указанные файлы фронта (кто зовёт). Фронт ходит на `<origin>/lc/*`,
nginx проксирует на PalinkaCore (stripLCPrefixMiddleware снимает /lc).

## Поиск и настройки

| Метод/путь | Хендлер (бэк) | Кто зовёт (фронт) | Назначение |
|---|---|---|---|
| GET /api/v1/search?query=&type=&anim= | controller/search.go | core/api/sources/parser.js:57 | Агрегированный торрент-поиск, сырой список (★ считает клиент) |
| GET /api/v1/settings | search.go/settings | interaction/settings/trackers.js:78,159,227 | Настройки + search_sources (секреты редактируются) |
| PATCH /api/v1/settings | settings | trackers.js | Сохранение настроек/источников |

## qBittorrent-эмуляция (/api/v2) — путь «Смотреть»/«Скачать»

| Метод/путь | Хендлер | Кто зовёт | Назначение |
|---|---|---|---|
| POST /api/v2/torrents/add | qbittorrent.go | interaction/qbittorrent.js:132 | Добавить раздачу (category=online для «Смотреть», download для «Скачать») |
| GET /api/v2/torrents/info | qbittorrent_control.go | qbittorrent.js:95, components/downloads.js:334 | Список загрузок |
| GET /api/v2/torrents/files?hash= | qbittorrent_control.go | qbittorrent.js:74, downloads.js:353 | Файлы раздачи (+on_disk/complete/ext_audio-развесовка на фронте) |
| POST /api/v2/torrents/active | qbitTorrentsActive | qbittorrent.js:58, downloads.js:488 | НЕ-qbit: активный файл = голова загрузки; бампит ViewedAt (продлевает кэш) |
| POST /api/v2/torrents/start|stop|resume|pause | qbitTorrentsStart/Stop | downloads.js:434 | Пауза/возобновление |
| POST /api/v2/torrents/filePrio | qbitTorrentsFilePrio | downloads.js:450 | Приоритет файла |
| POST /api/v2/torrents/delete | qbitTorrentsDelete | qbittorrent.js:113, downloads.js:654 | Удалить раздачу |
| POST /api/v2/torrents/deleteFile | qbitTorrentsDeleteFile | downloads.js:469 | НЕ-qbit: удалить один файл |
| GET /api/v2/app/version | qbitAppVersion | qbittorrent.js:207 | Тест соединения («5.1.4») |

## Стрим и файлы

| Метод/путь | Хендлер | Кто зовёт | Назначение |
|---|---|---|---|
| GET /stream?link=&index=&preload | ts.go (tSStream) | interaction/library.js:82 (playUrl), torrent.js (преload-гейт) | Догоняющий стрим недокачанного файла; preload-окна 96–300МБ + хвост 8МБ |
| GET /files/* | files.go | library.js:70 | Отдача полностью скачанного файла с диска |
| DELETE /files/* | files.go | downloads.js (X-Delete-Token) | Удаление файла/папки (symlink-защита) |
| GET /hls/{hash}/{index}/* | hls.go | library.js:58 (file.ext_audio) | HLS-склейка видео + внешних рус-дорожек (ffmpeg -c copy, догоняющий режим) |
| GET /api/v1/stream/{hash} | handlers_stream.go | (резерв, основной путь — /stream) | Range-стрим с resumeForStreaming |
| GET /api/v1/library/lookup | library_lookup.go | library.js (lookup) | per-file on_disk/complete для карточки |
| GET /events (SSE) | events.go | downloads.js:391 | Снапшоты загрузок/стримов 1/с; поллинг-фоллбэк на /torrents/info |
| GET /echo | ts.go | torserver.js (опознание бэка) | Healthcheck (TS-остаток) |
| POST /cache | ts.go | interaction/player/info.js:118 (Torserver.cache) | Карта буфера в инфо-панели плеера (ЖИВОЙ, проверено 01.07) |

## TMDB / карточки / Главная

| Метод/путь | Хендлер | Кто зовёт | Назначение |
|---|---|---|---|
| GET /api/v1/home?lang= | home.go | core/api/sources/tmdb.js:351 | Серверная лента Главной (2ч TTL, prewarm), клиентский фоллбэк при ошибке |
| GET /api/v1/card?id=&type= | card.go | tmdb.js:687 | Полная карточка (12ч TTL) |
| GET /api/v1/tmdb?path= | tmdb.go | tmdb.js:154 (toProxy, флаг torr_tmdb_proxy) | Кэширующий TMDB-прокси (6ч TTL, SSRF-гард) |
| GET /api/v1/ratings?imdb= | ratings.go | interaction/omdb_ratings.js:20 | OMDb: IMDb/RT/Metacritic |

## Синк состояния (кросс-девайс)

| Метод/путь | Хендлер | Кто зовёт | Назначение |
|---|---|---|---|
| GET/PUT /api/v1/state[/{key}] | state.go (BBolt) | interaction/state_sync.js:63,89 | timeline/favorite: merge(server,local), debounce 1/с |
| GET/PUT /api/v1/history[/{id}] | history.go | interaction/watched_history.js:47,93 | Отметки просмотра серий |
| GET/PUT/DELETE /api/v1/downloads/meta[/{hash}] | downloads_meta.go | utils/downloads_meta.js:58,78,135 | TMDB-метаданные загрузок (постеры/бейджи) |

## Прочее (фронт не зовёт — сервис/отладка)

| Метод/путь | Назначение |
|---|---|
| POST /oauth/token | JWT (auth выключен в нашей инсталляции) |
| GET /api/v1/playlist | m3u-плейлист |
| GET /api/stats/memory, /api/stats/torrents/{hash} | статистика LRU/торрента |
| GET /api/system/info, /api/system/logs | версия, логи |
| GET /api/v1/torrents… (v1 CRUD, backup/restore) | TorrPlay-наследие; фронт использует qbit-эмуляцию v2 |
| /posters/*, статика web/ | плакаты, заглушка index |

## Источники поиска (search_sources в настройках)

Типы: `cardigann` (встроенные YAML: kinozal, rutracker, rutor, megapeer —
rutor/megapeer подлежат удалению в фазе 2), `jacred` (протокол JacRed:
внешний jac-red.ru — выключен, удаляется; mytracker
http://mytracker:9118 (сервис в общем compose) — основной источник RuTracker),
`prowlarr`/`torznab` (поддерживаются кодом, в нашей инсталляции не используются).
Транспорт трекеров: ECH-обход SNI (httpclient, PALINKACORE_DISABLE_ECH=1 — откл).
Агрегатор: фан-аут, 30с/источник, 60с общий, кэш 10м/90с/2м, singleflight,
дедуп preferResult (живой натив бьёт fallback-кэш).

## Инженерные договорённости

- Таймауты фронта: fetchTO 8с (чтение) / 15с (add/delete), Promise.race —
  AbortController нет на старых ТВ-WebKit.
- tSCorrectionMiddleware сбрасывает RawPath (%2B в имени файла → 404 иначе).
- Ключ Timeline: episodes_parser.js ↔ interaction/episode/episode.js —
  формулы обязаны совпадать.
