# Downloads UX — архитектура (ветка `refactor-cleanup-2026-05`)

> Внутренний dev-notes документ. Описывает раздел «Загрузки» и связанные
> окна/анимации фронтенда Palinka (форк yumata/lampa-source). Ветка
> `refactor-cleanup-2026-05` НЕ смержена в `torrents-modal-refactor` — черновик.
>
> ВАЖНО про сборку: правим ТОЛЬКО `src/`. ES6 → babel preset-env → ES5, но БЕЗ
> ES7+ runtime-полифиллов — не использовать `padStart` / `.at()` / `flatMap` /
> итерацию `Map` на старом WebKit (Smart TV). Коммитим только `src/*`;
> сгенерированные артефакты (public/, plugins/*/css, build/, перегенерации lang)
> откатываем через `git checkout HEAD -- ...`.

## Ключевые файлы

| Файл | Роль |
|------|------|
| `src/components/downloads.js` | Раздел «Загрузки»: грид карточек, оверлеи прогресса, live-refresh, модалка сезона, меню действий |
| `src/utils/downloads_meta.js` | NEW. localStorage-кэш метаданных с TMDB-карточки по infohash |
| `src/interaction/torrents_modal/movie.js` / `series.js` | Строки найденных торрентов + inline-кнопка «Скачать» + `buildMeta()` |
| `src/interaction/torrents_modal/actions.js` | `sendToQbit(item, meta)` — кладёт meta по infohash перед отправкой в qBit |
| `src/interaction/select.js` | Опции `anchor`/`anchorBelow` для привязки окна к кнопке; фикс «выезда» окон |
| `src/interaction/activity/activity.js` | `confirmExit(anchor)` — окно выхода под кнопкой |
| `src/sass/components/downloads.scss` | Стили карточек/оверлеев/модалки сезона |
| `src/sass/components/selectbox/box.scss` | Единая анимация окон (origin → center) + `.selectbox--anchored` |

## Метаданные с карточки

Авто-детект сериала/сезона по имени папки не всегда срабатывает, поэтому
метаданные берём с TMDB-карточки, с которой пользователь запустил скачивание:

1. `torrents_modal/movie.js`+`series.js` `buildMeta()` собирает meta. Для
   сериала: `season_cur.poster_path` (постер СЕЗОНА, не всего шоу) + год сезона
   + `season_title`.
2. `actions.sendToQbit(item, meta)` → `DownloadsMeta.set(infohash, meta)` в
   localStorage (`downloads_meta_v1`). `infohash(item)` парсит btih из magnet
   или поля `InfoHash`.
3. `downloads.js` `buildCard` рисует постер/название из meta.
   `resolveTvContextFor(folder_path, done)` (module-level) — фолбэк-автодетект,
   когда meta нет.

### ⚠️ Автодетект и СВЕЖИЕ устройства

`DownloadsMeta` хранится в localStorage ТОГО устройства, где запускали
скачивание. На другом устройстве (ТВ, или ПК после очистки кэша) meta нет —
работает только **автодетект** по имени папки через TMDB
(`lookupPoster`/`resolveTvContextFor` → `parseTitle`).

`parseTitle` обрезает имя релиза до названия по эвристике **«граница
названия»**: режет по самому раннему маркеру релиза (`S05` / `2160p` / год).
Это надёжнее стоп-листа — release-тегов (AMZN, NF, ATVP, DSNP, HMAX, DDP5.1,
Atmos, …) десятки, а маркеры границы стабильны. Старый стоп-лист оставлял
`AMZN` → запрос «The Boys AMZN» → 0 результатов TMDB → пустые постеры.

Картинки TMDB идут НАПРЯМУЮ на `image.tmdb.org` (прокси нет); API-ключ
инъектится nginx `sub_filter` (плейсхолдер `__PALINKACORE_TMDB_API_KEY__`).
Автодетект показывает постер ШОУ + стоп-кадры серий, но НЕ постер сезона и не
«· Сезон N» — это только из meta.

### Серверное хранение meta (device-independent)

Чтобы постеры/сезон были на ЛЮБОМ устройстве (телевизор — где смотрят), meta
теперь хранится и на бэке (PalinkaCore), общая для всех устройств в сети.
`utils/downloads_meta.js` двухуровневый:

- **Сервер** — главный источник: `GET /api/v1/downloads/meta` (bulk),
  `PUT /api/v1/downloads/meta/{hash}`. Бэк: bbolt-бакет `downloads_meta`,
  `DeleteTorrent` каскадно чистит запись.
- **localStorage** — быстрый кэш и фоллбэк, когда сервер недоступен.

Потоки:
- `hydrate(done)` — тянет серверную карту `{hash→meta}` в модульный `_server`.
  Вызывается в `downloads.js self.load` ДО `fetch_listing`, потому что
  `buildCard`/`resolveTvContextFor` читают `get()` синхронно. **Lazy-sync**:
  локальные записи, которых нет на сервере, до-заливаются на сервер — так ПК с
  ранее сохранённой meta наполняет сервер, и телевизор сразу видит обложки.
- `set(hash, meta)` — пишет в localStorage И `PUT` на сервер. infohash известен
  для magnet; для http `.torrent` — нет (как и раньше, остаётся автодетект).
- `get(hash)` — сервер приоритетнее localStorage.

## Оверлеи прогресса

- Бейдж `%` (верх-лево) + тонкий бар по низу постера —
  `.downloads-card__pct` / `.downloads-card__bar`.
- Зелёный = качается, **янтарный (`--paused`) = пауза**.
- Бар **скруглён и вписан** (`border-radius:0.32em`, inset
  `left/right/bottom:0.5em`) — НЕ залезает на белую focus-обводку карточки.
- `card_info()` собирает `progress` / `paused` / `hash`;
  `paused = torrent_paused || priority===0`. Пауза торрента отражается на сериях.

## Live-обновление без перезагрузки

4-секундный polling: `startRefresh` / `stopRefresh` / `refreshOverlays` /
`updateCardOverlay`, привязаны к `self.start` / `pause` / `resume` / `destroy`.
Карточки помечены атрибутом `data-rel` для адресного апдейта оверлея.
`performToggle` красит бар **оптимистично сразу** (не ждёт следующего поллинга):
пауза → бар янтарный мгновенно.

## Завершённые файлы (100%)

Только удаление — нет оверлея прогресса и тоггла паузы. Фикс залипшего меню
после паузы серии: `promptActions` дотягивает список файлов с `force` (а не из
очищенного кэша); `onReload` протянут через `confirmDelete` / `performDelete`.

## Модалка сезона (вместо новой страницы)

Папка-сезон в «Загрузках» открывается МОДАЛКОЙ, а не переходом на новую
страницу — `openSeasonModal(folder_entry, folder_rel)` в `downloads.js`:

- Оверлей `.downloads-modal` (зеркалит torrents-modal: width 64em, fade+scale
  из центра, на мобилке — bottom-sheet).
- Свой `Scroll` + `Controller` под именем `'downloads-season'`.
- `buildEpisodeCard` — стоп-кадры `still_path` 16:9 (`.downloads-card--episode`).
- `modalRefresh` — тот же 4s-polling для серий.
- `close` → `Controller.toggle(prev)`.

### ⚠️ Высота `.scroll` в модалке (иначе не скроллит)

`Palinka.Scroll` меряет `html.offsetHeight` своего `.scroll`
(`mscroll.render()`) как высоту вьюпорта. Если `.scroll` НЕ ограничен по
высоте, его `offsetHeight` == высоте всего контента → Scroll думает, что всё
влезает, и скролл вниз не работает. Поэтому тело модалки — flex-колонка, а
`.scroll` тянется на её высоту:

```scss
.downloads-modal__body{ display:flex; flex-direction:column }
.downloads-modal__body > .scroll{ flex:1; min-height:0 }
```

Само окно опущено от верхнего трея: `.downloads-modal__content`
`margin: 6em auto 3em` + `max-height: calc(100vh - 9em)`.

### Раскрытие окна уже целиком (без мелькания пустого окна)

Окно НЕ раскрывается при создании. Пока грузятся листинг/торренты/TMDB-превью,
оно невидимо (`opacity:0`), виден глобальный `Loading`-спиннер. `.animate`
(плавный fade) добавляется только в `finish()` — после того как карточки
построены И их превью-картинки догрузились. За ожидание картинок отвечает
module-level `waitImagesLoaded(container, done, capMs=600)`: ждёт `load`/`error`
всех `<img src>` (через `addEventListener`, чтобы не перетереть собственные
`onload` карточек) либо таймаут-страховку. Так окно появляется сразу
прорисованным, а не «узким пустым → растёт → дорисовываются превью».

Торрент-модалка под это не попадает: поиск по трекерам идёт секунды, поэтому
она показывает полноразмерное окно со спиннером «Поиск…» (результаты
предзагрузить нельзя). Selectbox-окна (сезон/качество) появляются с уже готовыми
данными.

### ⚠️ Гоча с фокусом при открытии модалки

`Controller.toggle()` ставит фокус в СВОЁМ callback, который выполняется ПОЗЖЕ
любого явного `collectionFocus`, поэтому ручной фокус перезатирается на
`mlast || false` (= ничего). Правильно:

```js
mlast = grid.find('.selector')[0]      // выставить ДО toggle
Controller.toggle('downloads-season')  // callback сам сфокусирует mlast
```

Не вызывать `collectionSet/collectionFocus` вручную после toggle.

Возврат/Esc проверены на реальной навигации (keydown 27 → модалка закрыта,
controller → `content`, фокус возвращается на корневую карточку). Требование
владельца: «важно не сломать управление, возвраты и т.д. на всех платформах» —
поэтому модалка самодостаточна, рабочий `buildCard` НЕ трогали.

## Окна и анимации

- **Меню действий «Загрузки»** — `Select.show({ anchor })`: привязка к вызвавшей
  карточке, без заголовка и подписей, только кнопки. Пустой title прячет
  `.selectbox__head`.
- **Окно выхода** — `confirmExit(anchor)` (activity.js), head.js `.open--exit`:
  выпадающим списком ПОД кнопкой выхода (`anchorBelow`, не на верхний трей), без
  слова «Выход», только «Да выйти» / «Отмена».
- **Торрент-модалка** — убрано подменю «Действие»; inline-кнопка «Скачать»
  (`torrents_modal_download_short`) в строке каждого торрента: тап по строке =
  смотреть, кнопка = скачать в qBit. Строка — flex
  `.torrents-modal__torrent` + `.torrents-modal__torrent-download`.
- **Единая анимация всех окон** — чистый **fade на месте** (только opacity).
  Раньше был fade+scale(0.95→1), но в glass-теме у окон
  `backdrop-filter: blur(1.6em)`, а `transform: scale()` поверх backdrop-filter
  заставляет WebKit на ТВ переcompos-ить фон → **мигание всего экрана** при
  открытии (заметнее на странице загрузок — фон сам набит backdrop-filter).
  Убрана scale-дельта во всех окнах: `box.scss` / `settings.scss` /
  `search/popup.scss` (`scale(0.95)`→`scale(1)`) + keyframe `animation-modal`
  (`animation.scss`, opacity-only) + `.downloads-modal__content`. Стекло и
  позиционирование сохранены. Заодно: `.downloads-modal__layer` fade-ит opacity
  синхронно с окном (не «щёлкает»); у бейджей карточек загрузок
  (`__state`/`__pct`) убран `backdrop-filter` → solid-фон (меньше слоёв
  перекомпоновки). ⚠️ Мигание — WebKit-specific на ТВ, в браузере/preview не
  воспроизводится → проверяет владелец на ТВ.
- Ранее: устранён рандомный «выезд» окон — `transition: transform` ловил
  служебные изменения в `bind()`. Фикс в `select.js show()`: глушить transition
  на время настройки окна (`content.css('transition','none')` → setup → reflow
  → вернуть), затем включать перед открытием.

## Опции anchor в select.js

`positionAnchored`: по умолчанию окно справа от якоря, выровнено по верху;
`anchorBelow` — под якорем, выровнено по правому краю. Модификатор
`.selectbox--anchored`. Во время настройки окна transition заглушён (см. выше).
