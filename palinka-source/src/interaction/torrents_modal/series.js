import Template from '../template'
import Controller from '../../core/controller'
import Lang from '../../core/lang'
import Parser from '../../core/api/sources/parser'
import Utils from '../../utils/utils'
import DeviceInput from '../device_input'
import Shared from './shared'
import DownloadsMeta from '../../utils/downloads_meta'
import Actions from './actions'
import SearchCache from './search_cache'
import Library from '../../core/api/sources/library'        // local-first: скачан ли сезон
import Qbittorrent from '../qbittorrent'                     // qbit-путь «Смотреть» (W6.1)
import Noty from '../noty'
import createChrome from './chrome'                          // общий UI-плумбинг (DRY с movie.js)
import ReleaseList from './release_list'                    // окно раздач: вкладки трекеров + топ-1
import AnimeUnits from './anime_units'                      // аниме: структура сезонов из выдачи
import WatchFlow from './watch_flow'                        // машина состояний «Смотреть»: шаг PLAY
import SerialRow from './serial_row'                         // общий рендер строки серии
import TMDB from '../../core/api/sources/tmdb'              // эпизоды сезона (имена/кадры)
import Timeline from '../timeline'                          // память просмотра серии
import Torserver from '../torserver'                        // parse → № серии + ключ Timeline
import Storage from '../../core/storage/storage'

/**
 * Series Torrents Modal — выбор торрента для СЕРИАЛА (и аниме-сериала). Два
 * режима одной модалки:
 *   - 'watch'  («▶ Смотреть»):  поиск → выбор СЕЗОНА (если сезонов >1) → выбор
 *     КАЧЕСТВА (если вариантов >1 и настройка «Качество автоплея» = «Спрашивать»)
 *     → АВТО-ПЛЕЙ лучшей раздачи сезона (qbitWatch → окно серий раздачи).
 *   - 'browse' («☰ Раздачи»):   поиск → сезон → качество → СПИСОК раздач сезона →
 *     ручной выбор конкретной.
 *
 * Поиск делается ОДИН раз (по названию сериала) при открытии окна — все сезоны
 * приходят в одном ответе, выбор сезона лишь фильтрует кэш (Shared.filterSeries:
 * точный сезон + год; аниме — по абсолютному диапазону серий, опции anim).
 */

let html         = null
let card         = null
let seasons      = null   // [{number,title,episodes,year,absStart,absEnd}]
let results      = null   // сырые Results от Parser (весь сериал), кэш
let units        = null   // аниме: структура сезонов из выдачи (anime_units), null = TMDB
let units_known  = true   // структура известна (кэш/не-аниме/анализ прошёл); false → ждём поиск
let searching    = false
let search_error = ''
let season_cur   = null   // выбранный сезон
let buckets      = null
let mode         = 'browse'  // 'watch' (Смотреть) | 'browse' (Раздачи)
let step         = ''     // season | search | quality | list | empty
let opened       = false
// Кэш-раздачи, добавленные «Смотреть» РАДИ списка серий в этой сессии окна, но
// ещё не запущенные (hash → true). Запуск серии снимает запись (раздача нужна),
// закрытие окна — удаляет оставшиеся (полистал и ушёл, ничего не качал → следов
// нет). Переиспользованные (added=false) и «Скачать» сюда не попадают.
let watch_cleanup = {}
let lookup_pending = false   // lookup сезона в полёте (гард гонки с onResults, F6)
let prev_ctrl    = 'full_start'
let last_focus   = null   // строка, с которой открыли long-press меню
let quality_bucket = null // выбранный бакет качества (для возврата фокуса)
let found_n      = 0      // всего релевантных раздач сезона (после фильтра)
let shown_m      = 0      // показано (сумма по бакетам после ≤10-капа)
let anchor       = null   // кнопка-якорь: шаги сезон/поиск/качество — поповером
                          // НАД ней без затемнения; список раздач — центр. модалка
let search_candidates = [] // строки для поиска по очереди (primary + альт-названия)
let search_attempt    = 0  // индекс текущего кандидата; -1 = из кэша (без ретрая)
let search_query      = '' // победившая строка поиска (Phase 1) и переоткрытие из кэша
let merge_raw         = null // накопитель сырья в режиме слияния: когда primary дал
                           // 0 раздач — собираем пул по ВСЕМ именам-кандидатам
let want_packs        = false // ждём показа вкладки «Пак сезонов» (кликнули, пока шёл поиск)

function seriesName(c){
    // Локализованное название приоритетнее: русские трекеры индексируют по нему,
    // поиск по original_name (англ.) для неанглоязычных релизов часто пуст.
    return (c.name || c.title || c.original_name || c.original_title || '').trim()
}

// Все названия шоу (лок+orig+региональные из TMDB) — для матчинга релевантности
// в Shared.filterSeries: отсекают одноимённые/спин-офф, но ловят релиз, названный
// любым из вариантов (языконезависимо).
function seriesTitles(c){
    return [c && c.name, c && c.original_name, c && c.title, c && c.original_title].concat(Shared.altTitles(c))
}

// Кандидаты для ПОИСКА (по очереди при 0 сырых раздач). Первый — seriesName
// (локализованное). Дальше — альт-названия (orig + TMDB alternative_titles): для
// аниме/иностранного TMDB-имя часто ≠ трекерному. Кириллические вперёд (RU-трекеры
// индексируют по-русски), не-латиницу/кириллицу (яп./кит./кор.) пропускаем, кэп 5.
function searchCandidates(c){
    let prim = seriesName(c)
    let out  = [prim]
    let seen = {}
    seen[prim.toLowerCase()] = 1
    let alts = [c.original_name, c.title, c.original_title].concat(Shared.altTitles(c))
        .map(t => ((t || '') + '').trim())
        .filter(t => t && /[a-zа-яё]/i.test(t))
    let cyr = alts.filter(t => /[а-яё]/i.test(t))
    let lat = alts.filter(t => !/[а-яё]/i.test(t))
    cyr.concat(lat).forEach(t => {
        let key = t.toLowerCase()
        if(seen[key] || out.length >= 5) return
        seen[key] = 1
        out.push(t)
    })
    return out
}

/**
 * Список сезонов из TMDB-карточки. Спецвыпуски (сезон 0) пропускаются.
 * year — год выхода сезона, нужен фильтру для дисамбигуации одноимённых
 * сериалов (см. Shared.filterSeries).
 */
function buildSeasons(c){
    let list = []

    if(Array.isArray(c.seasons) && c.seasons.length){
        c.seasons.forEach(s => {
            if(!s || s.season_number == null) return
            // Сезон 0 в TMDB — «Спецматериалы» (Specials); пользователю нужны сезоны.
            if(s.season_number === 0) return

            let year = parseInt(((s.air_date || '') + '').slice(0, 4)) || 0
            if(!year && s.season_number === 1) year = parseInt(((c.first_air_date || '') + '').slice(0, 4)) || 0

            list.push({
                number:      s.season_number,
                // Всегда «Сезон N», а НЕ тематическое имя из TMDB (у Доктор Кто
                // сезон 13 называется «Поток»/Flux — путало в выборе сезона).
                title:       Lang.translate('torrents_modal_season') + ' ' + s.season_number,
                // Имя арки (TMDB) — для матчинга арочных релизов (opts.seasonName).
                name:        s.name || '',
                episodes:    s.episode_count || 0,
                year:        year,
                poster_path: s.poster_path || ''   // постер именно сезона (TMDB)
            })
        })
    }

    if(!list.length){
        let n    = c.number_of_seasons || 1
        let year = parseInt(((c.first_air_date || '') + '').slice(0, 4)) || 0

        for(let i = 1; i <= n; i++){
            list.push({
                number:   i,
                title:    Lang.translate('torrents_modal_season') + ' ' + i,
                episodes: 0,
                year:     i === 1 ? year : 0
            })
        }
    }

    list.sort((a, b) => a.number - b.number)

    // ГОД без даты (TMDB у длинных аниме половину сезонов отдаёт без air_date —
    // Ван-Пис S2..S7 null): интерполируем по соседям с известными датами
    // (примерно сезон в год). Оценка помечается _yearEst — фильтр использует
    // её с РАСШИРЕННЫМ допуском. Без года Netflix «Ван-Пис 2 сезон 2026»
    // проходил в S2 аниме 1999 года (репорт 2026-07-02).
    if(list.some(s => s.year)){
        list.forEach((s, i) => {
            if(s.year) return
            let L = null, R = null
            for(let j = i - 1; j >= 0; j--) if(list[j].year){ L = list[j]; break }
            for(let j = i + 1; j < list.length; j++) if(list[j].year){ R = list[j]; break }
            let y = 0
            if(L && R) y = Math.round(L.year + (R.year - L.year) * (s.number - L.number) / (R.number - L.number))
            else if(L) y = L.year + (s.number - L.number)
            else if(R) y = R.year - (R.number - s.number)
            if(y > 0){ s.year = y; s._yearEst = true }
        })
    }

    // Абсолютные диапазоны серий (кумулятив episode_count) — для АНИМЕ, где на
    // Kinozal сквозная нумерация («1-1000 серии»), а не TMDB-сезоны. Сезон N
    // покрывает абсолютные серии absStart..absEnd; по ним матчим (см. filterSeries).
    let acc = 0
    for(let i = 0; i < list.length; i++){
        list[i].absStart = acc + 1
        acc += (list[i].episodes || 0)
        list[i].absEnd = acc
    }
    return list
}

// Общий UI-плумбинг (chrome.js): bodyEl/attachWheel/setTitle/setCounter/refocus/
// scrollFocused/positionAnchored/updateAnchorFade/setAnchored — идентичны с
// movie.js, вынесены в фабрику. Живые геттеры читают текущее состояние модуля.
let chrome = createChrome({
    html:    ()=> html,
    anchor:  ()=> anchor,
    counter: ()=> ({found: found_n, shown: shown_m})
})
let { bodyEl, attachWheel, setTitle, setCounter, refocus, scrollFocused,
      positionAnchored, updateAnchorFade, setAnchored } = chrome

function addController(){
    Controller.add('torrents-modal', {
        toggle: ()=>{
            Controller.collectionSet(html)
            // last_focus — чтобы при возврате из long-press меню фокус
            // встал на ту же строку, а не на первую.
            Controller.collectionFocus(last_focus || false, html)
            scrollFocused()
        },
        // Navigator.move + доводка фокуса в видимую область (скролл тела).
        up:    ()=> { Navigator.move('up');    scrollFocused() },
        down:  ()=> { Navigator.move('down');  scrollFocused() },
        left:  ()=> { Navigator.move('left');  scrollFocused() },
        right: ()=> { Navigator.move('right'); scrollFocused() },
        back:  onBack
    })

    Controller.toggle('torrents-modal')
}

function onBack(){
    // list → quality (если качеств >1)
    if(step === 'list' && buckets && buckets.length > 1) return renderQuality()
    // quality / search / empty / list(одно качество) → назад к выбору сезона.
    // Число пунктов — по displaySeasons: у аниме один TMDB-сезон может быть
    // разбит юнитами на части (список есть, хоть seasons.length === 1).
    if(step !== 'season' && seasons && displaySeasons().length > 1) return renderSeasons()

    close()
}

// ===== Шаги =====

// Список пунктов окна сезонов: TMDB-сезоны, а при активных юнитах (аниме) —
// с разбиением многочастных на «Сезон N · Часть P» (+ «целиком») и с
// дополнительными сезонами из выдачи (ТВ-N сверх TMDB).
function displaySeasons(){
    if(!units) return seasons
    let out = []
    let addWithParts = (base)=>{
        let pu = units.parts[base.number]
        if(!pu) return out.push(base)
        if(pu.whole) out.push(Object.assign({}, base, {_unitWhole: true,
            title: base.title + ' · ' + Lang.translate('torrents_modal_whole')}))
        pu.parts.forEach(p => out.push(Object.assign({}, base, {_unitPart: p,
            title: base.title + ' · ' + Lang.translate('torrents_modal_part') + ' ' + p})))
    }
    seasons.forEach(addWithParts)
    units.extraSeasons.forEach(n => addWithParts({
        number: n,
        title: Lang.translate('torrents_modal_season') + ' ' + n,
        episodes: 0, year: 0
    }))
    // «Съехавшая» ТВ-ось (Гинтама; финал Хвоста Феи = ТВ-3 2018 при TMDB S3
    // 2011): трекерные ТВ-N — отдельные пункты В КОНЦЕ списка, матчятся своей
    // осью (opts.tvUnit), год из релизов — для узнаваемости.
    ;(units.tvUnits || []).forEach(u => out.push({
        number: u.n,
        title: 'ТВ-' + u.n + (u.year ? ' · ' + u.year : ''),
        episodes: 0, year: u.year || 0,
        _tvUnit: true
    }))
    out.sort((a, b) => ((a._tvUnit ? 1 : 0) - (b._tvUnit ? 1 : 0)) || (a.number - b.number) || ((a._unitPart || 0) - (b._unitPart || 0)))
    return out
}

// Тот же юнит в перестроенном списке (номер сезона + часть/целиком).
function sameUnit(a, b){
    return !!a && !!b && a.number === b.number &&
        (a._unitPart || 0) === (b._unitPart || 0) && !!a._unitWhole === !!b._unitWhole &&
        !!a._tvUnit === !!b._tvUnit
}

function renderSeasons(){
    step = 'season'
    want_packs = false
    let slist = displaySeasons()
    // Фокус-стек back: при возврате с качества/списка встаём на РАНЕЕ
    // выбранный сезон, а не на первый (season_cur обнуляем уже после).
    let back_idx = 0
    if(season_cur) for(let i = 0; i < slist.length; i++){ if(sameUnit(slist[i], season_cur)){ back_idx = i; break } }
    season_cur = null
    setTitle(Lang.translate('torrents_modal_season_choose'))
    setCounter(false)

    let body = bodyEl().empty()
    body.append('<div class="torrents-modal__list"></div>')
    let list = body.find('.torrents-modal__list')

    slist.forEach(season => {
        let el = $(
            '<div class="torrents-modal__season selector">' +
                '<div class="torrents-modal__season-label"></div>' +
                '<div class="torrents-modal__season-count"></div>' +
            '</div>'
        )
        el.attr('data-season', season.number)
        el.find('.torrents-modal__season-label').text(season.title)

        // Счётчик серий сезона на юните-ЧАСТИ вводил бы в заблуждение (часть ≠ сезон).
        if(season.episodes && !season._unitPart && !season._unitWhole) el.find('.torrents-modal__season-count').text(season.episodes)
        else el.find('.torrents-modal__season-count').remove()

        el.on('hover:enter', ()=> pickSeason(season))
        list.append(el)
    })

    // «Пак сезонов» — отдельная вкладка, ТОЛЬКО «Раздачи» (пак = скачивание всего
    // сериала, не «одна серия → сразу плеер»). Поиск ещё идёт → показываем
    // оптимистично; пришли результаты без паков → пункт уберёт refreshPackRow.
    if(mode === 'browse' && (results == null || packsExist())){
        let pk = $(
            '<div class="torrents-modal__season torrents-modal__season--packs selector">' +
                '<div class="torrents-modal__season-label">📦 ' + Lang.translate('torrents_modal_packs') + '</div>' +
            '</div>'
        )
        pk.on('hover:enter', ()=> pickPacks())
        list.append(pk)
    }

    refocus(list.find('.selector').eq(back_idx < 0 ? 0 : back_idx)[0])
    setAnchored(true)   // выбор сезона — поповером НАД кнопкой (≤6 видно, скролл)

    // Бейдж «⬇» на сезонах, что уже скачаны (батч-lookup). Async — дорисуем по ответу.
    if(card && card.id){
        Library.lookup(card, 'tv', null, (res) => {
            if(!opened || step !== 'season' || !res || !res.seasons) return
            res.seasons.forEach(sn => {
                let row = list.find('.torrents-modal__season[data-season="' + sn + '"]')
                if(row.length && !row.find('.torrents-modal__season-dl').length){
                    row.find('.torrents-modal__season-label')
                        .after('<div class="torrents-modal__season-dl" title="Скачано">⬇</div>')
                }
            })
        })
    }
}

function renderSearch(){
    step = 'search'
    setTitle(season_cur ? season_cur.title : (card.name || card.title || ''))
    setCounter(false)

    bodyEl().html(
        '<div class="torrents-modal__status">' +
            '<div class="torrents-modal__spinner"></div>' +
            '<div class="torrents-modal__status-text">' +
                Lang.translate('torrents_modal_searching') +
            '</div>' +
        '</div>'
    )

    refocus(false)
    setAnchored(true)
}

function renderEmpty(msg){
    step = 'empty'
    setTitle(season_cur ? season_cur.title : (card.name || card.title || ''))
    setCounter(false)

    bodyEl().html(
        '<div class="torrents-modal__status">' +
            '<div class="torrents-modal__status-text">' +
                (msg || Lang.translate('torrents_modal_nofound')) +
            '</div>' +
        '</div>'
    )

    refocus(false)
    setAnchored(true)
}

function renderQuality(){
    step = 'quality'
    setTitle(Lang.translate('torrents_modal_quality'))
    setCounter(true)

    let body = bodyEl().empty()
    body.append('<div class="torrents-modal__list"></div>')
    let list = body.find('.torrents-modal__list')

    buckets.forEach(bucket => {
        let el = $(
            '<div class="torrents-modal__quality selector">' +
                '<div class="torrents-modal__quality-label"></div>' +
                '<div class="torrents-modal__quality-count"></div>' +
            '</div>'
        )
        el.find('.torrents-modal__quality-label').text(bucket.label)
        el.find('.torrents-modal__quality-count').text(bucket.items.length)
        // «Смотреть» → сразу плеер лучшей раздачи качества; «Раздачи» → список.
        el.on('hover:enter', ()=> mode === 'watch' ? playBucket(bucket) : renderList(bucket))
        list.append(el)
    })

    // При возврате со списка — фокус на ранее выбранном качестве.
    let idx = quality_bucket ? buckets.indexOf(quality_bucket) : 0
    refocus(list.find('.selector').eq(idx < 0 ? 0 : idx)[0])
    setAnchored(true)   // выбор качества — поповером НАД кнопкой (мокап)
}

function renderList(bucket){
    step = 'list'
    quality_bucket = bucket
    setTitle((season_cur ? season_cur.title + ' · ' : '') + bucket.label)
    setCounter(true)

    let body = bodyEl().empty()
    body.append('<div class="torrents-modal__list"></div>')
    let list = body.find('.torrents-modal__list')

    // Вкладки источника ([★ Топ] [Кинозал·N] [Рутрекер·M]) + оригинальные
    // имена релизов — общий компонент release_list.js (рендер един с series.js).
    ReleaseList.render(list, bucket, {
        onWatch:    (item)=> pickTorrent(item, true),
        onDownload: (item)=> Actions.sendToQbit(item, buildMeta()),
        refocus:    (el)=> refocus(el),
        onRelayout: ()=> positionAnchored()
    })
    setAnchored(true)   // список раздач — компактный поповер ~3 строки + peek/скролл
}

// ===== Поиск (весь сериал, в фоне) =====

// Объект поиска для Parser/кэша (один и тот же для модалки и префетча).
function searchObject(c){
    let object = { url: '', component: 'torrents', search: search_query || seriesName(c), movie: c, page: 1 }
    if(!object.movie.genres) object.movie.genres = []   // Parser обращается к genres
    return object
}

// Порог «мало раздач по primary-имени» → добрать альт-названиями (см. onResults).
// Хорошее совпадение имени даёт десятки раздач; транслит/неточное TMDB-имя — единицы.
const MERGE_MIN_RAW = 8
// Набрали столько сырых раздач при слиянии → стоп. Выше MERGE_MIN_RAW: «достаточно».
// rutracker отключён нативно (берётся из jac-red) → лишние поиски дёшевы (~1с), можно
// добирать имена щедрее ради полноты выдачи.
const MERGE_ENOUGH = 14

function startSearch(){
    searching    = true
    results      = null
    units        = null
    search_error = ''

    // Кэш по карточке: тёплый → мгновенно (финал; восстанавливаем победившую
    // строку из data._query — её шлёт по-сезонный запрос). Иначе — перебор
    // кандидатов названий: primary, при 0 раздач → альт-названия (фолбэк).
    let cached = SearchCache.peek(card)
    if(cached){
        search_attempt = -1
        search_query   = cached._query || seriesName(card)
        return onResults(cached)
    }
    search_candidates = searchCandidates(card)
    search_attempt    = 0
    search_query      = search_candidates[0]
    Parser.get(searchObject(card), onResults, onError)
}

// Дедуп раздач из РАЗНЫХ имён-поисков (одна раздача попадает по нескольким
// названиям). Ключ — magnet, иначе название+размер.
function dedupResults(arr){
    let seen = {}, out = []
    for(let i = 0; i < (arr || []).length; i++){
        let it  = arr[i]
        let key = it.MagnetUri || ((it.Title || '') + '|' + (it.Size || 0))
        if(seen[key]) continue
        seen[key] = 1
        out.push(it)
    }
    return out
}

function onResults(data){
    if(!opened) return

    // Все источники упали → ошибка связи, не кэшируем (зеркало movie.js).
    if(data && data.AllFailed){ merge_raw = null; return onError(Lang.translate('torrent_parser_no_responce')) }

    // Режим СЛИЯНИЯ: primary дал 0 раздач → копим сырьё со ВСЕХ имён-кандидатов в
    // общий пул (а не «стоп на первом имени с раздачами» — он упускал лучший релиз
    // под другим названием). Пул затем фильтруется по выбранному сезону.
    if(merge_raw !== null){
        merge_raw = merge_raw.concat((data && data.Results) || [])
        // Ещё кандидаты И пока НЕ набрали достаточно → следующий поиск. Ранний стоп
        // (MERGE_ENOUGH): нашли вдоволь под альт-именем → не гоняем остальные имена
        // (каждый поиск медленный — rutracker ~14с). Так Уидоус-Бэй = 2 поиска, не 5.
        if(merge_raw.length < MERGE_ENOUGH && search_attempt < search_candidates.length - 1){
            search_attempt++
            search_query = search_candidates[search_attempt]
            return Parser.get(searchObject(card), onResults, onError)
        }
        data = { Results: dedupResults(merge_raw) }   // имена кончились / набрали → пул
        merge_raw = null
    }

    let raw = (data && data.Results) || []

    // Старт СЛИЯНИЯ: свежий поиск (не из кэша), МАЛО сырых раздач по primary-имени
    // (не только 0!), есть ещё кандидаты → собираем пул по альт-названиям. Причина:
    // локализованное TMDB-имя бывает ТРАНСЛИТОМ («Уидоус-Бэй»), которого на трекерах
    // почти нет — там «Бухта вдов / Widow's Bay» (репорт: 1 раздача vs 67 по англ.).
    // Порог MERGE_MIN_RAW: хорошее совпадение даёт десятки раздач, транслит — единицы.
    // Пер-сезонная пустота сюда НЕ относится — это маппинг сезонов.
    if(raw.length < MERGE_MIN_RAW && search_attempt >= 0 && search_attempt < search_candidates.length - 1){
        merge_raw = raw.slice()
        search_attempt++
        search_query = search_candidates[search_attempt]
        return Parser.get(searchObject(card), onResults, onError)
    }
    // Финал → кэшируем (с победившей строкой) для мгновенного переоткрытия.
    if(search_attempt >= 0){
        if(data) data._query = search_query
        SearchCache.set(card, data)
    }

    searching = false
    results   = raw

    // Аниме: структура «сезонов» из фактической выдачи (доп. ТВ-сезоны сверх
    // TMDB, многочастные сезоны). null = совпадает с TMDB → UI прежний.
    let units_prev = units
    if(Shared.isAnim(card)){
        units = AnimeUnits.analyze(results, seasons, seriesTitles(card))
        unitsCacheSet(card.id, units)
    } else units = null
    units_known = true

    // Ждут вкладку «Пак сезонов» на спиннере — рисуем.
    if(want_packs && step === 'search') return renderPacks()
    // Пользователь уже выбрал сезон и ждёт на спиннере. lookup_pending —
    // решение отдаём колбэку lookup (он сам вызовет showSeason/локальное окно).
    if(season_cur && step === 'search' && !lookup_pending) return showSeason()
    // Ждали НАСТОЯЩУЮ структуру сезонов на спиннере (аниме без кэша) — рисуем
    // список ОДИН раз, сразу правильный (или сразу в сезон, если он один).
    if(step === 'search' && !season_cur && !want_packs){
        let sl = displaySeasons()
        return sl.length === 1 ? pickSeason(sl[0]) : renderSeasons()
    }
    // Экран выбора сезона уже виден (кэш юнитов): перерисовать ТОЛЬКО если
    // свежий анализ отличается от закэшированного (иначе никакой подмены);
    // заодно убрать пункт «Пак сезонов», если паков не оказалось.
    if(step === 'season'){
        if(JSON.stringify(units) !== JSON.stringify(units_prev)) return renderSeasons()
        refreshPackRow()
    }
}

function onError(text){
    if(!opened) return
    searching    = false
    results      = []
    search_error = text || ''

    if(want_packs && step === 'search') return renderPacks()
    if(season_cur && step === 'search') return showSeason()
    // Ждали структуру сезонов (аниме без кэша), а поиск упал — показываем
    // TMDB-список (лучше, чем вечный спиннер); юниты доедут в другой раз.
    if(step === 'search' && !season_cur && !want_packs){
        units_known = true
        renderSeasons()
    }
}

// ===== Кэш структуры сезонов аниме (юниты) =====
// Чтобы при открытии НЕ показывать TMDB-список, который через секунду
// подменяется юнитами (репорт владельца 2026-07-02): первый раз ждём поиск
// (обычный спиннер), а повторные открытия берут структуру отсюда мгновенно.
// null в кэше — тоже знание («анализ был: структура совпадает с TMDB»).
const UNITS_CACHE_KEY = 'anime_units_cache_v1'
const UNITS_TTL = 12 * 60 * 60 * 1000   // структура меняется редко (новая часть)
const UNITS_MAX = 60

function unitsCacheAll(){
    try{ return JSON.parse(window.localStorage.getItem(UNITS_CACHE_KEY)) || {} }
    catch(e){ return {} }
}
function unitsCacheGet(id){
    if(id == null) return {found: false, units: null}
    let e = unitsCacheAll()[String(id)]
    if(!e || (Date.now() - (e.ts || 0)) > UNITS_TTL) return {found: false, units: null}
    return {found: true, units: e.u || null}
}
function unitsCacheSet(id, u){
    if(id == null) return
    let all = unitsCacheAll()
    all[String(id)] = {u: u, ts: Date.now()}
    let keys = Object.keys(all)
    if(keys.length > UNITS_MAX){
        keys.sort((a, b) => (all[a].ts || 0) - (all[b].ts || 0))
            .slice(0, keys.length - UNITS_MAX)
            .forEach(k => delete all[k])
    }
    try{ window.localStorage.setItem(UNITS_CACHE_KEY, JSON.stringify(all)) }catch(e){}
}

// ===== Выбор сезона =====

function pickSeason(season){
    season_cur = season

    if(mode === 'watch'){
        // Local-first: выбранный сезон уже скачан? → локальное окно серий (играть
        // с диска), БЕЗ поиска. Не скачан → обычный поток (поиск/фильтр).
        // «Раздачи» (browse) всегда ищет — путь для другого качества.
        renderSearch()   // спиннер на время lookup
        // Гард гонки: пока lookup сезона в полёте, onResults НЕ должен запускать
        // showSeason — иначе оба колбэка (поиск и lookup) вызывали showSeason →
        // двойной playBucket→qbitWatch (AUDIT-2026-07-09 F6).
        lookup_pending = true
        Library.lookup(card, 'tv', season.number, (local) => {
            lookup_pending = false
            if(!opened || season_cur !== season) return   // сменили сезон / закрыли
            // Локальное окно — только если есть серии РЕАЛЬНО на диске (on_disk).
            // Удалённые/нескачанные (есть лишь в метаданных торрента) не считаем.
            if(local && local.files && local.files.some(f => f.on_disk)){
                return renderLocalEpisodes(local)
            }
            // не скачан → как раньше
            if(searching || results == null) return renderSearch()
            showSeason()
        })
        return
    }

    // Поиск ещё идёт — спиннер; showSeason() вызовется из onResults/onError.
    if(searching || results == null) return renderSearch()

    showSeason()
}

// ===== Локальное окно серий (скачанный сезон) =====

// Скачанный сезон → строки .torrent-serial (как окно стрима) из local.files,
// тап = играть локальный файл. TMDB-эпизоды дают имена/кадры; № серии и ключ
// Timeline — через Torserver.parse (общий со стримом → continue-watching единый).
function renderLocalEpisodes(local){
    renderSearch()   // спиннер пока тянем TMDB-сезон (ставит step='search')
    step = 'local'   // переопределяем ПОСЛЕ renderSearch — для onBack и guard'а callback
    setTitle(season_cur ? season_cur.title : (card.name || card.title || ''))
    setCounter(false)

    let sn   = season_cur.number
    let lang = Storage.field('tmdb_lang') || Storage.field('language') || 'en'

    let draw = (byNum) => { if(opened && step === 'local') drawLocalEpisodes(local, byNum) }

    TMDB.get('tv/' + card.id + '/season/' + sn, {language: lang},
        (data) => {
            let byNum = {}
            if(data && Array.isArray(data.episodes)) data.episodes.forEach(e => { byNum[e.episode_number] = e })
            draw(byNum)
        },
        () => draw({})   // без TMDB — имена из файлов
    )
}

function drawLocalEpisodes(local, byNum){
    let sn   = season_cur.number
    let body = bodyEl().empty()
    let listEl = $('<div class="torrents-modal__list"></div>')
    body.append(listEl)

    // Файлы → {file, ep, view}, по № серии. Показываем ВСЕ серии торрента, а не
    // только скачанные (репорт: при докачке сезона окно показывало 2 серии из 8 —
    // остальные нельзя было ни включить, ни увидеть). Недокачанные играются
    // догоняющим стримом (Library.playUrl: on_disk → /files, иначе /stream с
    // докачкой — reader тянет куски нужной серии параллельно текущей загрузке).
    let rows = local.files.map(f => {
        // season_hint: выбранный сезон из меты — имя файла в паках без SxxEyy
        // сезона не содержит, дефолт «1» разъезжался с модалкой Загрузок (F5).
        let info = Torserver.parse({movie: card, files: [], filename: f.name, path: f.name, is_file: false, season_hint: sn})
        return {file: f, ep: info.episode || 0, view: Timeline.view(info.hash)}
    }).sort((a, b) => (a.ep || 0) - (b.ep || 0))

    rows.forEach(r => {
        let ep    = byNum[r.ep]
        let still = ep && ep.still_path ? TMDB.img(ep.still_path, 'w300') : ''
        let element = {
            img:      still,
            fname:    ep ? (ep.name || r.file.name) : r.file.name,
            season:   sn,
            air_date: ep && ep.air_date ? (Utils.parseTime ? Utils.parseTime(ep.air_date).full : ep.air_date) : '--',
            size:     Utils.bytesToSize(r.file.length),
            exe:      (r.file.name.split('.').pop() || '').toLowerCase(),
            episode:  r.ep || ''
        }
        let row = SerialRow.build(element, r.view)

        let img = row.find('.torrent-serial__img')[0]
        if(img){
            if(still){ img.onload = () => img.classList.add('loaded'); img.src = still }
            else img.style.display = 'none'
        }

        row.on('hover:focus', (e) => { last_focus = e.target; scrollFocused() })
        row.on('hover:enter', () => {
            // Серию ВКЛЮЧИЛИ → раздача нужна, снимаем её с авто-уборки.
            if(local.hash) delete watch_cleanup[local.hash]
            // PLAY — общий финальный шаг машины (watch_flow.js): активация
            // головы загрузки + маршрут + гейт + плеер.
            WatchFlow.playFile(card, local, r.file, element.fname, sn)
        })
        listEl.append(row)
    })

    refocus(listEl.find('.selector')[0])
    setAnchored(true)
}

function showSeason(){
    if(search_error){
        return renderEmpty(Lang.translate('torrent_error_connect') + ': ' + search_error)
    }

    // ★ считает клиент: общий поиск (Phase 1) уже собрал весь сырой пул в `results`,
    // тут просто фильтруем его по выбранному сезону и ранжируем — мгновенно, без
    // отдельного сетевого запроса на сезон.
    finishSeason()
}

// Отфильтровать `results` по текущему сезону, построить бакеты, отрисовать шаг.
function finishSeason(){
    {
        let titles = seriesTitles(card)
        // Аниме: на Kinozal сквозная нумерация серий — матчим сезон по абсолютному
        // диапазону (absStart..absEnd), а не по номеру; саб не штрафуем в score.
        // anim (TMDB жанр 16 ИЛИ ja) — для score (саб не штрафуем) и категории трекера.
        // jp (ТОЛЬКО ja-оригинал) — для МАТЧИНГА сезона по абсолютному диапазону серий
        // (японское аниме на Kinozal = сквозная нумерация). Западная анимация (Рик и
        // Морти, Симпсоны, Гриффины) использует НОРМАЛЬНЫЕ «Сезон N» — её матчим точным
        // сезоном, иначе многосезонные паки (перекрывающие диапазон серий) лезут в выдачу.
        // Имя арки — только НЕтиповое («Тысячелетняя кровавая война», не «Сезон 2»).
        let arc = ((season_cur.name || '') + '').trim()
        if(/^(сезон|season|часть|part|book|глава)\s*\d+$/i.test(arc) || arc.toLowerCase() === 'спецматериалы' || arc.toLowerCase() === 'specials') arc = ''
        let opts = { anim: Shared.isAnim(card), jp: card.original_language === 'ja', absStart: season_cur.absStart, absEnd: season_cur.absEnd,
                     seasonName: arc,                                                        // арочные сезоны (Блич TYBW)
                     yearEst: !!season_cur._yearEst,                                          // год сезона — оценка (интерполяция)
                     tvUnit: season_cur._tvUnit ? season_cur.number : 0,                     // «съехавшая» ТВ-ось
                     part: season_cur._unitPart || 0, partWhole: !!season_cur._unitWhole,   // юниты аниме (anime_units)
                     runtime: (Array.isArray(card.episode_run_time) && card.episode_run_time[0]) || 0,   // мин/эпизод (TMDB) — для битрейт-прокси паков
                     seasonEpisodes: season_cur.episodes || 0 }   // серий в сезоне (TMDB) — полнота онгоинга
        // Многосезонные паки вынесены в отдельную вкладку «Пак сезонов» (renderPacks):
        // в отдельном сезоне — ТОЛЬКО одиночные раздачи этого сезона, без сборников.
        let items  = Shared.filterSeries(results, season_cur.number, season_cur.year, titles, opts)

        // Пак-фолбэк ★ (R10): одиночки сезона полумёртвые (< 10 сидеров) →
        // подмешиваем многосезонные сборники, содержащие сезон — живой пак
        // лучше 1-сидерной одиночки (кейс R&M S2; логика SINGLE_OK/PACK_OK в
        // bucketize решит сама). Ровно этот путь гоняют снапшот-корпус и
        // регламентная валидация — прод раньше от них расходился.
        if(!items.some(it => (it.Seeders || 0) >= 10)){
            let packs = Shared.filterSeriesPacks(results, season_cur.number, season_cur.year, titles, opts)
            packs.forEach(x => { x._pack = true })
            items = items.concat(packs)
        }

        buckets = Shared.topReleases(items, 10)
        found_n = items.length
    }
    shown_m = buckets.reduce((s, b) => s + b.items.length, 0)

    if(!buckets.length){
        // Отдельной раздачи сезона нет. Если есть многосезонные сборники — сезон
        // может лежать только внутри них → подсказываем вкладку «Пак сезонов».
        if(packsExist()) return renderEmpty(Lang.translate('torrents_modal_season_only_pack'))
        return renderEmpty()
    }

    if(mode === 'watch'){
        let auto = Shared.autoBucket(buckets)
        if(auto) return playBucket(auto)        // качество задано / одно — сразу плеер
        return renderQuality()                  // «Спрашивать» + несколько — выбор
    }

    // Раздачи: одно качество — сразу список, иначе выбор качества.
    if(buckets.length === 1) return renderList(buckets[0])
    renderQuality()
}

// ===== Пак сезонов (отдельная вкладка, только режим «Раздачи») =====

function packOpts(){
    return { anim: Shared.isAnim(card), jp: card.original_language === 'ja',
             runtime: (Array.isArray(card.episode_run_time) && card.episode_run_time[0]) || 0 }
}

// Есть ли многосезонные сборники в собранных раздачах (для показа пункта «Пак сезонов»).
function packsExist(){
    return !!(results && Shared.seasonPacks(results, seriesTitles(card), packOpts()).length)
}

// Клик «Пак сезонов»: поиск ещё идёт → спиннер (дорисуем из onResults), иначе сразу.
function pickPacks(){
    season_cur = null
    want_packs = true
    if(searching || results == null) return renderSearch()
    renderPacks()
}

// Список многосезонных паков: охват (все вышедшие сезоны) → качество → сидеры; ★ —
// лучший. Пак = скачать весь сериал, поэтому тап по строке = скачать (НЕ играть).
function renderPacks(){
    step = 'packs'
    want_packs = false
    season_cur = null
    quality_bucket = null

    let packs = Shared.seasonPacks(results || [], seriesTitles(card), packOpts())
    found_n = packs.length
    shown_m = packs.length
    setTitle(Lang.translate('torrents_modal_packs'))
    setCounter(true)

    if(!packs.length) return renderEmpty(Lang.translate('torrents_modal_packs_empty'))

    let body = bodyEl().empty()
    body.append('<div class="torrents-modal__list"></div>')
    let list = body.find('.torrents-modal__list')
    let base = (card && (card.name || card.title)) || ''

    let rows = packs.map(item => {
        let cv = item._cover
        let rtitle = base + ' · ' + Lang.translate('torrents_modal_season') + ' ' + cv.from + '–' + cv.to
        let row = $(
            '<div class="torrents-modal__torrent-row">' +
                '<div class="torrents-modal__torrent selector">' +
                    '<div class="torrents-modal__torrent-title"></div>' +
                    '<div class="torrents-modal__torrent-badges"></div>' +
                    '<div class="torrents-modal__torrent-meta">' +
                        '<span class="torrents-modal__torrent-seeds"></span>' +
                        '<span class="torrents-modal__torrent-size"></span>' +
                        '<span class="torrents-modal__torrent-tracker"></span>' +
                    '</div>' +
                '</div>' +
                '<div class="torrents-modal__torrent-download selector">' +
                    '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 3v11m0 0l-4-4m4 4l4-4M5 20h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
                    '<span>' + Lang.translate('torrents_modal_download_short') + '</span>' +
                '</div>' +
            '</div>'
        )
        row.find('.torrents-modal__torrent-title').text(rtitle)
        let bwrap = row.find('.torrents-modal__torrent-badges')
        Shared.badges(item).forEach(b => bwrap.append($('<span class="torrents-modal__badge"></span>').addClass('is-' + b.kind).text(b.label)))
        row.find('.torrents-modal__torrent-seeds')
            .addClass('is-health-' + Shared.seedHealth(item.Seeders))
            .text(Lang.translate('torrent_item_seeds') + ': ' + (item.Seeders || 0))
        row.find('.torrents-modal__torrent-size').text(Utils.bytesToSize(item.Size || 0))
        row.find('.torrents-modal__torrent-tracker').text(item.Tracker || '')
        if(item._best){
            row.find('.torrents-modal__torrent').addClass('is-best')
               .prepend('<div class="torrents-modal__torrent-best">★ ' + Lang.translate('torrents_modal_best') + '</div>')
        }
        let dl = ()=> Actions.sendToQbit(item, buildMeta())   // пак = скачивание всего сериала
        row.find('.torrents-modal__torrent').on('hover:enter', dl)
        row.find('.torrents-modal__torrent-download').on('hover:enter', dl)
        return row[0]
    })
    list.append(rows)
    refocus(list.find('.selector').eq(0)[0])
    setAnchored(true)
}

// На экране выбора сезона убираем пункт «Пак сезонов», если по факту паков нет.
function refreshPackRow(){
    if(!html) return
    let row = html.find('.torrents-modal__season--packs')
    if(row.length && !packsExist()) row.remove()
}

// ===== Выбор торрента =====

/**
 * TMDB-метаданные сериала + выбранного сезона для привязки к скачиваемой
 * раздаче (страница «Загрузки» возьмёт обложку/название/сезон отсюда —
 * надёжнее парсинга имени папки, плюс сразу знаем номер сезона для эпизодов).
 */
function buildMeta(){
    if(!card) return null

    // Постер и год — приоритетно от ВЫБРАННОГО СЕЗОНА (TMDB season.poster_path /
    // air_date), а не от шоу: на странице «Загрузки» карточка сезона должна
    // показывать именно постер сезона и его год. Фоллбэк — постер/год шоу.
    let season_year = season_cur && season_cur.year ? String(season_cur.year) : ''
    let show_year   = ((card.first_air_date || card.release_date || '') + '').slice(0, 4)

    return {
        type:         'tv',
        id:           card.id,
        title:        card.name || card.title || '',
        // original_title — ключ Timeline-хеша серий (см. episodes_parser):
        // по нему окно Загрузок видит ТУ ЖЕ память просмотра, что окно стрима.
        original_title: card.original_name || card.original_title || '',
        poster:       card.poster || card.img || '',
        poster_path:  (season_cur && season_cur.poster_path) || card.poster_path || '',
        year:         season_year || show_year,
        season:       season_cur ? season_cur.number : null,
        season_title: season_cur ? season_cur.title : ''
    }
}

// «Смотреть»: авто-плей лучшей (★) раздачи выбранного бакета качества сезона.
// Берём помеченную bucketize ._best (первую ЖИВУЮ по баллу), а не сырой [0]:
// [0] может быть мёртвым (0 сидеров). Фоллбэк на [0], если ★ не помечена.
function playBucket(bucket){
    let items = bucket && bucket.items
    if(!items || !items.length) return
    let item = items[0]
    for(let i = 0; i < items.length; i++){ if(items[i]._best){ item = items[i]; break } }
    pickTorrent(item)
}

// manual=true — зритель сам выбрал строку в «Раздачах»: qbitWatch не должен
// подменять её другим торрентом карточки+сезона по мете (reuse только точного hash).
function pickTorrent(item, manual){
    // Единый qbit-путь просмотра (W6.3, TorrServer-путь снесён): сезон
    // добавляется как ОБЫЧНАЯ загрузка, окно остаётся открытым и показывает
    // СЕРИИ раздачи (то же локальное окно, что у уже скачанного сезона) —
    // серии играются догоняющим стримом с преload-гейтом, скачанные — мгновенно.
    if(!Qbittorrent.configured()){
        Noty.show(Lang.translate('qbittorrent_no_url'))
        return
    }

    Actions.qbitWatch(item, buildMeta(), (local) => {
        if(!opened) return                   // окно успели закрыть — авто-уберём по watch_cleanup
        renderLocalEpisodes(local)
    }, (reason) => {
        if(!opened) return
        renderEmpty(Lang.translate(reason === 'noseeds' ? 'watch_qbit_noseeds' : 'watch_qbit_failed'))
    }, (hash, added) => {
        // Запоминаем добавленную (а не переиспользованную) раздачу для авто-уборки.
        if(added && hash) watch_cleanup[hash] = true
    }, {reuse: !manual})
}

// ===== Открытие / закрытие =====

/**
 * Открыть окно выбора раздачи сериала.
 * @param {object} series
 * @param {{mode?:string}} [opts] — mode: 'watch' (Смотреть, авто-плей лучшей
 *   раздачи сезона) | 'browse' (Раздачи, ручной выбор; по умолчанию).
 */
function open(series, opts){
    if(opened) return
    opts         = opts || {}
    opened       = true
    card         = series
    mode         = opts.mode === 'watch' ? 'watch' : 'browse'
    anchor       = opts.anchor || null
    seasons      = buildSeasons(series)
    results      = null
    units        = null
    searching    = false
    search_error = ''
    season_cur   = null
    buckets      = null
    merge_raw    = null   // на случай переоткрытия после прерванного слияния
    want_packs   = false
    step         = ''
    last_focus   = null
    watch_cleanup = {}    // новая сессия окна — список авто-уборки чист
    lookup_pending = false
    quality_bucket = null

    let enabled = Controller.enabled()
    prev_ctrl = (enabled && enabled.name) ? enabled.name : 'full_start'

    html = Template.get('torrents_modal')
    $('body').append(html)
    attachWheel()

    // Клик по затемнённому фону — закрыть.
    html.find('.torrents-modal__layer').on('click', (e)=>{
        if(DeviceInput.canClick(e.originalEvent)) close()
    })

    // Колесо/тачпад прокручивает тело модалки. Нативный overflow на Маке не
    // срабатывал (TV-навигация ловит фокус, не скролл); мышью — скролл + клик по
    // строке. passive:false для preventDefault, чтобы не уезжал фон страницы.
    let scrollBody = html.find('.torrents-modal__body')[0]
    if(scrollBody) scrollBody.addEventListener('wheel', (e)=>{
        if(!e.deltaY) return
        let dy = e.deltaMode === 1 ? e.deltaY * 32 : (e.deltaMode === 2 ? e.deltaY * scrollBody.clientHeight : e.deltaY)
        scrollBody.scrollTop += dy
        e.preventDefault()
        updateAnchorFade()
    }, {passive: false})

    addController()

    // Аниме: структура сезонов из кэша юнитов (мгновенно и без подмены).
    // Кэша нет → ждём поиск (спиннер), список рисуем ОДИН раз уже настоящим.
    if(Shared.isAnim(card)){
        let uc = unitsCacheGet(card.id)
        units       = uc.units
        units_known = uc.found
    } else {
        units       = null
        units_known = true
    }

    // Поиск всего сериала — сразу, в фоне (пока выбирается сезон).
    startSearch()

    if(!units_known) renderSearch()   // аниме без кэша структуры: ждём выдачу
    // Один сезон (с учётом юнитов) — шаг выбора пропускаем.
    else if(displaySeasons().length === 1) pickSeason(displaySeasons()[0])
    else renderSeasons()
}

function close(){
    if(!opened) return
    opened = false

    // Авто-уборка: раздачи, добавленные «Смотреть» ради списка серий, но так и не
    // запущенные (полистал и закрыл). Реальные загрузки («Скачать») и включённые
    // серии сюда не попадают — added=false / снято при запуске серии. Тихо.
    Object.keys(watch_cleanup).forEach((h) => {
        try { Qbittorrent.remove(h) } catch(e){}
        try { DownloadsMeta.del(h) } catch(e){}
    })
    watch_cleanup = {}

    Parser.clear()

    if(html){
        html.remove()
        html = null
    }

    // Возврат к контроллеру страницы сериала.
    try{ Controller.toggle(prev_ctrl) }
    catch(e){ try{ Controller.toggle('content') }catch(e2){} }

    card         = null
    seasons      = null
    results      = null
    season_cur   = null
    buckets      = null
    merge_raw    = null
    step         = ''
    anchor       = null
}

export default {
    open,
    close
}
