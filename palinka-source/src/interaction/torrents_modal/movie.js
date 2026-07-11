import Template from '../template'
import Controller from '../../core/controller'
import Lang from '../../core/lang'
import Parser from '../../core/api/sources/parser'
import Utils from '../../utils/utils'
import DeviceInput from '../device_input'
import Shared from './shared'
import Actions from './actions'
import SearchCache from './search_cache'
import Library from '../../core/api/sources/library'   // local-first: скачано ли уже
import Noty from '../noty'
import Qbittorrent from '../qbittorrent'
import createChrome from './chrome'   // общий UI-плумбинг шапки/тела/якоря (DRY с series.js)
import ReleaseList from './release_list'   // окно раздач: вкладки трекеров + топ-1
import WatchFlow from './watch_flow'   // машина состояний «Смотреть»: RESOLVE_FILE+PLAY
import DownloadsMeta from '../../utils/downloads_meta'   // уборка меты отменённого add

/**
 * Movie Torrents Modal — выбор торрента для ФИЛЬМА. Два режима одной модалки:
 *   - 'watch'  («▶ Смотреть»):  поиск → выбор качества (если вариантов >1 и
 *     настройка «Качество автоплея» = «Спрашивать») → АВТО-ПЛЕЙ лучшей раздачи
 *     этого качества. Заданное в настройке качество → выбор пропускается.
 *   - 'browse' («☰ Раздачи»):   поиск → выбор качества → СПИСОК раздач → ручной
 *     выбор конкретной (тап = смотреть, кнопка = скачать в qBit).
 *
 * Навигация замкнута внутри окна; контроллер 'torrents-modal' отдельный, на
 * close возвращаемся к контроллеру страницы фильма.
 */

let html       = null
let card       = null
let buckets    = null
let mode       = 'browse'  // 'watch' (Смотреть) | 'browse' (Раздачи)
let step       = ''        // search | quality | list | empty
let opened     = false
let prev_ctrl  = 'content'
let last_focus = null      // строка, с которой открыли long-press меню
let quality_bucket = null  // выбранный бакет качества (для возврата фокуса)
let found_n    = 0         // всего релевантных раздач (после фильтра)
let shown_m    = 0         // показано (сумма по бакетам после ≤10-капа)
let anchor     = null      // кнопка-якорь («Смотреть»/«Раздачи»): шаги поиск+
                           // качество показываем поповером НАД ней, без затемнения
let search_candidates = [] // строки для поиска по очереди (primary + альт-названия)
let search_attempt    = 0  // индекс текущего кандидата; -1 = результат из кэша (без ретрая)
let merge_raw         = null // накопитель сырых раздач в режиме слияния (фолбэк): когда
                           // primary дал МАЛО, собираем по ВСЕМ именам и ранжируем общий пул
// Порог «мало релевантных раздач по primary-имени» → добрать альт-названиями (транслит
// TMDB-имени даёт единицы, реальные раздачи под англ./офиц. названием). MERGE_ENOUGH —
// ранний стоп слияния (набрали — не гоняем остальные медленные поиски).
const MERGE_MIN_ITEMS = 8
const MERGE_ENOUGH    = 14

function buildSearch(c){
    let year = ((c.release_date || '') + '').slice(0, 4)
    // Локализованное название ПРИОРИТЕТНЕЕ оригинала: русские трекеры индексируют
    // по нему, а поиск по оригиналу (особенно неанглийскому) часто даёт 0 —
    // «Parasite»/«Tar» → 0, «Паразиты»/«Тар» → 25/24. Матчинг релевантности всё
    // равно использует оба названия (movieQuery), так что точность сохраняется.
    let name = c.title || c.original_title || ''
    return (name + (year ? ' ' + year : '')).trim()
}

// Кандидаты для ПОИСКА (одна строка за запрос, перебираются по очереди при 0).
// Первый — buildSearch (локализованное TMDB-имя + год; для большинства фильмов
// совпадает с трекерами). Дальше — альт-названия (оригинал + TMDB
// alternative_titles) БЕЗ года: для аниме/иностранного TMDB-перевод часто ≠
// трекерному («Истребитель демонов» vs «Клинок рассекающий демонов / Kimetsu no
// Yaiba»). Не-латиницу/кириллицу (яп./кит./кор.) пропускаем — трекеры её не
// индексируют. Точность даёт фильтр релевантности (год + все названия).
function searchCandidates(c){
    let prim = buildSearch(c)
    let out  = [prim]
    let seen = {}
    seen[prim.toLowerCase()] = 1
    seen[((c.title || '') + '').toLowerCase()] = 1   // локализованное уже в prim
    let alts = [c.original_title].concat(Shared.altTitles(c))
        .map(t => ((t || '') + '').trim())
        .filter(t => t && /[a-zа-яё]/i.test(t))      // только латиница/кириллица (яп./кит./кор. трекеры не индексируют)
    // Кириллические альты — ВПЕРЁД: RU-трекеры индексируют по-русски («Клинок,
    // рассекающий демонов»), и нужное имя часто среди RU-вариантов TMDB. Латиница
    // (англ./ромадзи) — после (для романизированных частей трекерных названий).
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

// Названия (оригинал + локализованное) и год — для матчинга релевантности в
// Shared.filterMovies: отсекают чужие раздачи того же года/качества.
function movieQuery(c){
    let year = parseInt((((c && c.release_date) || '') + '').slice(0, 4), 10) || 0
    // Названия для матчинга: оригинал + локализованное + региональные варианты
    // из TMDB (alternative_titles) — релиз могут назвать любым из них.
    // runtime (мин) из TMDB — для оценки битрейта видео при ранжировании.
    return {titles: [c && c.original_title, c && c.title].concat(Shared.altTitles(c)), year: year, runtime: (c && c.runtime) || 0, anim: Shared.isAnim(c)}
}

// Объект поиска для Parser (один и тот же для обоих режимов). Ранжирование ★
// считает клиент (Shared.filterMovies/topReleases) — сервер отдаёт только список.
function searchObject(c){
    let object = { url: '', component: 'torrents', search: search_candidates[search_attempt] || buildSearch(c), movie: c, page: 1 }
    if(!object.movie.genres) object.movie.genres = []   // Parser обращается к genres
    return object
}

// Общий UI-плумбинг (chrome.js): bodyEl/attachWheel/setTitle/setCounter/refocus/
// scrollFocused/positionAnchored/updateAnchorFade/setAnchored — идентичны с
// series.js, вынесены в фабрику. Живые геттеры читают текущее состояние модуля.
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
    // Из списка раздач → назад к выбору качества (если качеств >1).
    if(step === 'list' && buckets && buckets.length > 1) renderQuality()
    else close()
}

// ===== Шаги =====

function renderSearch(){
    step = 'search'
    setTitle(card.title || card.name || '')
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
    setAnchored(true)   // поиск — компактным поповером у кнопки
}

function renderEmpty(msg){
    step = 'empty'
    setTitle(card.title || card.name || '')
    setCounter(false)

    bodyEl().html(
        '<div class="torrents-modal__status">' +
            '<div class="torrents-modal__status-text">' +
                (msg || Lang.translate('torrents_modal_nofound')) +
            '</div>' +
        '</div>'
    )

    refocus(false)
    setAnchored(true)   // компактное «не найдено» у кнопки + репозиция под размер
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
    setTitle(bucket.label)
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

// ===== Результат поиска =====

function onResults(data){
    if(!opened) return

    // Все источники упали → показываем ошибку связи (renderEmpty с текстом),
    // НЕ кэшируем и не гоняем merge по альт-именам (бэку всё равно плохо).
    if(data && data.AllFailed){ merge_raw = null; return onError(Lang.translate('torrent_parser_no_responce')) }

    // Режим СЛИЯНИЯ (фолбэк): primary дал 0 → копим раздачи со ВСЕХ имён-кандидатов
    // в общий пул. Иначе бралась первая попавшаяся раздача, а не лучшая по другому
    // имени (репорт: «121 сидер с rutracker не виден»).
    if(merge_raw !== null){
        merge_raw = merge_raw.concat((data && data.Results) || [])
        // Ещё кандидаты И пока НЕ набрали достаточно → следующий поиск. Ранний стоп
        // (MERGE_ENOUGH): набрали вдоволь под альт-именем → не гоняем остальные имена
        // (каждый поиск медленный — rutracker ~14с).
        if(merge_raw.length < MERGE_ENOUGH && search_attempt < search_candidates.length - 1){
            search_attempt++
            renderSearch()
            return Parser.get(searchObject(card), onResults, onError)
        }
        data = { Results: dedupResults(merge_raw) }   // имена кончились / набрали → пул
        merge_raw = null
    }

    let results = data && data.Results
    // ★ считает клиент: фильтр релевантности + бакетизация/топ-1. Сервер отдаёт
    // только список раздач (серверное ранжирование удалено — единый расчёт здесь).
    {
        let items = Shared.filterMovies(results, movieQuery(card))
        buckets   = Shared.topReleases(items, 10)
        found_n   = items.length
    }
    shown_m   = buckets.reduce((s, b) => s + b.items.length, 0)

    if(shown_m < MERGE_MIN_ITEMS){
        // МАЛО релевантных раздач (не только 0!) и есть ещё кандидаты → запускаем
        // СЛИЯНИЕ: копим раздачи со всех имён, потом ранжируем общий пул. Причина та
        // же, что у сериалов: локализованное TMDB-имя бывает ТРАНСЛИТОМ, которого на
        // трекерах почти нет — реальные раздачи под англ./офиц. названием (другое имя).
        if(search_attempt >= 0 && search_attempt < search_candidates.length - 1){
            merge_raw = (results || []).slice()
            search_attempt++
            renderSearch()
            return Parser.get(searchObject(card), onResults, onError)
        }
        // Исчерпано (или из кэша) → кэшируем финал, чтобы переоткрытие не дёргало
        // трекеры повторно. search_attempt < 0 (из кэша) уже закэшировано — не трогаем.
        if(search_attempt >= 0) SearchCache.set(card, data)
        // МАЛО ≠ НИЧЕГО: порог MERGE_MIN_ITEMS только ТРИГГЕРИТ добор альт-именами.
        // Когда имена кончились, показываем всё, что есть — «Торренты не найдены»
        // честно только при ПУСТЫХ бакетах (репорт: у фильма было 3 бакета с ★
        // при shown_m=7 < 8 — и зритель видел «не найдены»).
        if(!shown_m) return renderEmpty()
    }

    if(search_attempt >= 0) SearchCache.set(card, data)   // успех (в т.ч. фолбэк) → кэшируем финал

    if(mode === 'watch'){
        let auto = Shared.autoBucket(buckets)
        if(auto) return playBucket(auto)        // качество задано / одно — сразу плеер
        return renderQuality()                  // «Спрашивать» + несколько — выбор
    }

    // Раздачи: одно качество — сразу список, иначе выбор качества.
    if(buckets.length === 1) return renderList(buckets[0])
    renderQuality()
}

function onError(text){
    if(!opened) return
    renderEmpty(Lang.translate('torrent_error_connect') + ': ' + text)
}

// ===== Выбор торрента =====

/**
 * TMDB-метаданные фильма для привязки к скачиваемой раздаче (страница
 * «Загрузки» возьмёт обложку/название отсюда, не парся имя папки).
 */
function buildMeta(){
    if(!card) return null
    return {
        type:        'movie',
        original_title: card.original_title || card.original_name || '',
        id:          card.id,
        title:       card.title || card.name || '',
        poster:      card.poster || card.img || '',
        poster_path: card.poster_path || '',
        year:        ((card.release_date || card.first_air_date || '') + '').slice(0, 4)
    }
}

// «Смотреть»: авто-плей лучшей (★) раздачи выбранного бакета качества.
// Берём помеченную bucketize ._best (первую ЖИВУЮ по баллу), а не сырой [0]:
// [0] может быть мёртвым (0 сидеров) — его не скачать. Фоллбэк на [0], если
// ★ почему-то не помечена.
function playBucket(bucket){
    let items = bucket && bucket.items
    if(!items || !items.length) return
    let item = items[0]
    for(let i = 0; i < items.length; i++){ if(items[i]._best){ item = items[i]; break } }
    pickTorrent(item)
}

// manual=true — зритель сам выбрал строку в «Раздачах»: qbitWatch не должен
// подменять её другим торрентом карточки по мете (reuse только точного hash).
function pickTorrent(item, manual){
    let movie  = card
    let target = prev_ctrl   // контроллер страницы фильма ('full_start')
    let meta   = buildMeta()

    // Единый qbit-путь просмотра (W6.3, TorrServer-путь снесён): раздача
    // добавляется как ОБЫЧНАЯ загрузка, главный видеофайл играется догоняющим
    // стримом с преload-гейтом (скачанный — мгновенно с диска).
    if(!Qbittorrent.configured()){
        Noty.show(Lang.translate('qbittorrent_no_url'))
        return
    }

    close()
    // Авто-уборка (как watch_cleanup в series): раздача, добавленная этим
    // «Смотреть», но так и не запущенная (Back в «Подготовке…» или провал),
    // удаляется — иначе фильм целиком качался фоном до 48ч-janitor.
    let watch_added = null
    let watch_abort = () => {
        if(!watch_added) return
        try { Qbittorrent.remove(watch_added) } catch(e){}
        try { DownloadsMeta.del(watch_added) } catch(e){}
        watch_added = null
    }
    Actions.qbitWatch(item, meta, (local) => {
        watch_added = null   // просмотр запущен — раздача легитимный кэш
        // RESOLVE_FILE + PLAY — общий финальный шаг машины (watch_flow.js).
        WatchFlow.playFile(movie, local, WatchFlow.mainFile(local), movie.title || movie.name || '')
        // Возврат фокуса на страницу фильма — ТОЛЬКО если playLocal не открыл окно
        // буферизации (стрим): оно владеет контроллером 'loading' и само вернёт
        // фокус при закрытии (Back). Иначе синхронный toggle перехватывал фокус —
        // окно буфера висело, а Back листал карточку (регресс после W8.4, когда
        // убрали асинхронный диалог Select). Игра с диска → внешний плеер: 'loading'
        // не появляется, фокус возвращаем мы.
        try{ if(Controller.enabled().name !== 'loading') Controller.toggle(target) }catch(e){}
    }, (reason) => {
        watch_abort()
        Noty.show(Lang.translate(reason === 'noseeds' ? 'watch_qbit_noseeds' : 'watch_qbit_failed'))
        try{ Controller.toggle(target) }catch(e){}
    }, (hash, added) => {
        if(added && hash) watch_added = hash
    }, {reuse: !manual, onCancel: watch_abort})
}

// ===== Открытие / закрытие =====

/**
 * Открыть окно выбора раздачи.
 * @param {object} movie
 * @param {{mode?:string}} [opts] — mode: 'watch' (Смотреть, авто-плей) |
 *   'browse' (Раздачи, ручной выбор; по умолчанию).
 */
function open(movie, opts){
    if(opened) return
    opts       = opts || {}
    opened     = true
    card       = movie
    mode       = opts.mode === 'watch' ? 'watch' : 'browse'
    anchor     = opts.anchor || null
    buckets    = null
    step       = ''
    last_focus = null
    quality_bucket = null

    let enabled = Controller.enabled()
    prev_ctrl = (enabled && enabled.name) ? enabled.name : 'content'

    // Local-first: проверяем «скачан ли фильм» ДО открытия ЛЮБОГО окна. Если
    // скачан — играем с диска, окно качества/поиска НЕ создаётся вовсе (раньше
    // оно мелькало на долю секунды, т.к. открывалось до проверки). Не скачан →
    // строим окно и ищем. «Раздачи» (browse) всегда ищет — путь для др. качества.
    if(mode === 'watch'){
        Library.lookup(card, 'movie', null, (local) => {
            if(!opened) return   // успели закрыть/отменить
            // Играем локально ТОЛЬКО если файл реально на диске (on_disk). Иначе
            // (удалён / не скачан) — обычный поиск. Без этого удалённый фильм
            // «находился» бы и докачивался заново.
            if(local && local.files && local.files.length && local.files[0].on_disk){
                let c = card, f = local.files[0]
                // Окно не открывали — просто сбрасываем состояние и играем.
                opened = false; card = null; anchor = null
                Noty.show(Lang.translate('watch_playing_downloaded'))
                // PLAY — тот же общий шаг машины, что и после qbitWatch.
                WatchFlow.playFile(c, local, f, c.title || c.name || '')
                return
            }
            buildModal()   // не скачано → обычное окно + поиск
        })
        return
    }

    buildModal()
}

// Создаёт окно торрент-модалки и запускает поиск. Вынесено из open(), чтобы в
// режиме «Смотреть» окно НЕ создавалось, пока local-first lookup не решит, что
// фильм не скачан (иначе окно мелькает перед локальным плеером).
function buildModal(){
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
    renderSearch()

    // Кэш по карточке: тёплый → мгновенно (финальный результат). Иначе — перебор
    // кандидатов названий: primary, при 0 раздач — альт-названия (фолбэк для аниме/
    // иностранного, где TMDB-имя ≠ трекерному). Финал кэшируем (onResults → set).
    merge_raw = null   // на случай переоткрытия после прерванного слияния
    let cached = SearchCache.peek(card)
    if(cached){ search_attempt = -1; return onResults(cached) }   // из кэша → без ретрая
    search_candidates = searchCandidates(card)
    search_attempt = 0
    Parser.get(searchObject(card), onResults, onError)
}

function close(){
    if(!opened) return
    opened = false

    Parser.clear()

    if(html){
        html.remove()
        html = null
    }

    // Возврат к контроллеру страницы фильма. Имя 'torrents-modal'
    // отдельное — 'content' страницы фильма не перетёрт, просто
    // переключаемся обратно.
    try{ Controller.toggle(prev_ctrl) }
    catch(e){ try{ Controller.toggle('content') }catch(e2){} }

    card    = null
    buckets = null
    step    = ''
    anchor  = null
}

export default {
    open,
    close
}
