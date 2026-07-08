import ContentRows from './content_rows'
import Constructor from '../interaction/constructor'
import Callback from './module/callback'
import Lang from './lang'
import TMDB from './api/sources/tmdb'
import MaskHelper from '../utils/mask'
import Arrays from '../utils/arrays'
import DownloadsMeta from '../utils/downloads_meta'
import Library from './api/sources/library'
import Torrent from '../interaction/torrent'
import LineModule from '../interaction/items/line/module/module'
import {
    qbit_get_torrents, qbit_set_active, files_url,
    badgeHtml, progressLabel, parseTitle, lookupPoster,
    sseSubscribe, sse_alive, openSeasonModal, normalize_qbit_path, VIDEO_RE
} from '../components/downloads'

// Строка «Загрузки» на главной: ЗЕРКАЛО верхнего уровня страницы загрузок — 1
// карточка = 1 загрузка (qbit-торрент). Те же постеры/прогресс/бейджи (классы
// downloads-card → вид идентичен), ЖИВОЙ прогресс через тот же SSE. БЕЗ управления
// (пауза/удаление — только на странице). Клик: фильм → играть, сериал → страница.

function torrentInfo(t){
    return {
        hash:       t.hash,
        progress:   t.progress || 0,
        paused:     /paus|stop/i.test(t.state || ''),
        dlspeed:    t.dlspeed || 0,
        category:   t.category,
        expires_at: t.expires_at
    }
}

function isDir(t){
    // files есть только в SSE-снапшоте; поллинг /info их не отдаёт, а
    // content_path у qbit БЕЗ трейлинг-слеша — сезонная папка («Silo S01»)
    // классифицировалась как файл и запускала плеер вместо выбора серии.
    // Надёжная эвристика: content_path/имя БЕЗ видео-расширения = папка
    // (расширение папки вроде «.265» видео-регэкспом не матчится).
    if(t.files && t.files.length) return t.files.length > 1
    if(/\/$/.test(t.content_path || '')) return true
    let cp = t.content_path || t.name || ''
    return cp !== '' && !VIDEO_RE.test(cp)
}

// HTML оверлеев (иконка/бейдж/прогресс) — те же классы, что на странице загрузок
function overlayHtml(info){
    let pct  = Math.round((info.progress || 0) * 100)
    let icon = pct < 100
        ? `<div class="downloads-card__state downloads-card__state--${info.paused ? 'pause' : 'play'}"><svg><use xlink:href="#sprite-${info.paused ? 'pause' : 'play'}"></use></svg></div>`
        : ''
    let bar  = pct < 100
        ? `<div class="downloads-card__pct">${progressLabel(pct, info)}</div><div class="downloads-card__bar${info.paused ? ' downloads-card__bar--paused' : ''}"><i style="width:${pct}%"></i></div>`
        : ''
    return icon + (badgeHtml(info) || '') + bar
}

// Перерисовать оверлеи существующей карточки на месте (без потери фокуса).
// Нативный DOM — надёжнее Palinka-$ для мультиселектора + мульти-рутовой вставки.
function repaintOverlays(cardEl, info){
    if(!cardEl || !cardEl.querySelectorAll) return
    // пропускаем, если оверлей не изменился (SSE шлёт снапшот ~1/сек) — без мерцания
    let pct = Math.round((info.progress || 0) * 100)
    let key = pct + '|' + (info.paused ? 1 : 0) + '|' + Math.round((info.dlspeed || 0) / 1024) + '|' + (info.category || '')
    if(cardEl.getAttribute('data-ovl') === key) return
    cardEl.setAttribute('data-ovl', key)
    cardEl.querySelectorAll('.downloads-card__state, .downloads-card__badge, .downloads-card__pct, .downloads-card__bar').forEach(e=> e.remove())
    let view = cardEl.querySelector('.card__view')
    if(view) view.insertAdjacentHTML('beforeend', overlayHtml(info))
}

// ================= card-компонент (как Episode: Constructor + Card + Callback) =====
const CardModule = {
    onCreate: function(){
        let t      = this.data.torrent
        let meta   = this.data.meta
        let info   = torrentInfo(t)
        let dir    = isDir(t)
        let parsed = parseTitle(t.name || '', dir)

        this.html = $(`<div class="card selector downloads-card downloads-card--loaded downloads-card--row">
            <div class="card__view">
                <img class="card__img" />
                <div class="downloads-card__placeholder">${dir ? '📁' : '🎬'}</div>
                ${overlayHtml(info)}
            </div>
            <div class="card__title"></div>
            <div class="card__age"></div>
        </div>`)

        this.html.attr('data-hash', t.hash)

        let img = this.html.find('.card__img')[0]   // [0] — raw-элемент (есть .style/.src), как в buildCard
        if(img){
            img.style.opacity = '0'
            img.onload  = ()=>{ img.style.opacity = '1' }
            img.onerror = ()=>{ img.removeAttribute('src') }
        }

        let title  = (meta && meta.title) || parsed.title || t.name || ''
        let year   = (meta && meta.year) || parsed.year || ''

        // Сезон сериала — как на странице загрузок (зеркало downloads.js:1360):
        // постер СЕЗОНА (meta.poster_path от TMDB season; meta.poster — общий
        // постер сериала) и подпись «Название · Сезон N». Иначе карточки двух
        // сезонов на Главной выглядели одинаково и без указания сезона.
        let is_season = !!(meta && meta.type === 'tv' && meta.season)
        if(is_season){
            let season_label = meta.season_title || (Lang.translate('torrents_modal_season') + ' ' + meta.season)
            title = title ? (title + ' · ' + season_label) : season_label
        }
        let poster = ''
        if(meta){
            if(is_season && meta.poster_path) poster = TMDB.img(meta.poster_path, 'w342')
            else poster = meta.poster || (meta.poster_path ? TMDB.img(meta.poster_path, 'w342') : '')
        }

        this.html.find('.card__title').text(title)
        if(year) this.html.find('.card__age').text(year)

        if(img && poster) img.src = poster
        else if(img) lookupPoster(t.name || '', dir).then(d=>{
            if(!d) return
            if(d.poster) img.src = d.poster
            if(d.title)  this.html.find('.card__title').text(d.title)
            if(d.year)   this.html.find('.card__age').text(d.year)
        })
    },

    onDestroy: function(){
        let img = this.html && this.html.find('.card__img')[0]
        if(img){ img.onload = ()=>{}; img.onerror = ()=>{}; img.src = '' }
    }
}

const CardMap  = { Card: CardModule, Callback }
const CardMask = new MaskHelper(Arrays.getKeys(CardMap))
class DownloadCard extends Constructor(CardMap) {}

// ================= клик по карточке =================
function openItem(data){
    let t = data.torrent

    if(isDir(t)){
        // сериал-папка → модалка списка серий ПРЯМО НА ГЛАВНОЙ (без перехода).
        // folder_rel = нормализованный content_path (а НЕ t.name!) — иначе match_torrent
        // не находит торрент и модалка показывает только скачанные файлы вместо ВСЕХ серий.
        // ВАЖНО: с ТРЕЙЛИНГ-СЛЕШЕМ — модалка строит путь серии как `folder_rel + базаФайла`
        // БЕЗ разделителя (строка 1037), без слеша получится битый путь → ошибка плеера.
        // title — локализованное имя из меты («Извне», не «From»).
        let rel = normalize_qbit_path(t.content_path) || t.name
        if(rel && rel.slice(-1) !== '/') rel += '/'
        openSeasonModal({ name: t.name, type: 'directory' }, rel, { title: data.meta && data.meta.title })
        return
    }

    let meta     = data.meta || {}
    let complete = (t.progress || 0) >= 1
    // poster_path из меты: без него история просмотров хранила карточку
    // без постера (серая заглушка в «Истории»).
    let movie    = meta.id ? { id: meta.id, title: meta.title || t.name, original_title: meta.original_title || meta.title || '', poster_path: meta.poster_path || '', poster: meta.poster || '' } : {}

    if(t.hash) qbit_set_active(t.hash, 0)

    let url = t.hash
        ? Library.playUrl({ hash: t.hash }, { on_disk: !complete, complete, index: 0, name: t.name, path: t.name })
        : files_url(t.name)

    Torrent.playLocal(movie, { url, name: t.name, path: t.name, title: meta.title || t.name, length: t.size || 0 })
}

// ================= данные строки =================
function buildResults(torrents){
    // ДЕДУП: один и тот же контент мог попасть в qBit несколькими раздачами (разные
    // хэши того же сезона — след старого бага повторного «Смотреть»). На главной —
    // ОДНА карточка на контент. Ключ: meta(id+сезон), иначе полное имя (разные
    // сезоны имеют разные имена → не схлопнутся). Из дублей оставляем самый «живой»
    // (больше прогресс). Страница «Загрузки» и так сворачивает их (рисует с диска).
    let uniq = [], idx = {}
    ;(torrents || []).filter(t=> t && t.hash && t.name).forEach(t=>{
        let meta = null
        try { meta = DownloadsMeta.get(t.hash) } catch(e){}
        let key = (meta && meta.id != null)
            ? 'm:' + meta.id + ':' + (meta.season != null ? meta.season : '')
            : 'n:' + String(t.name).toLowerCase().trim()
        if(idx[key] == null){ idx[key] = uniq.length; uniq.push({t, meta}) }
        else if((t.progress || 0) > (uniq[idx[key]].t.progress || 0)) uniq[idx[key]] = {t, meta}
    })
    return uniq.map(({t, meta})=>{
        let data = { id: t.hash, torrent: t, meta }
        data.params = {
            createInstance: (item)=> new DownloadCard(item),
            module: CardMask.only('Card', 'Callback'),
            emit: { onlyEnter: ()=> openItem(data), onlyFocus: ()=>{} }
        }
        return data
    })
}

// ================= живой прогресс =================
let _torrents = []
let _poll     = null

// Перекрашиваем оверлеи у ВСЕХ карточек строки (ищем в DOM по data-hash — наши
// карточки помечены им; карточки страницы помечены data-rel, их не трогаем).
function applyState(torrents){
    _torrents = torrents || []
    let cards = document.querySelectorAll('.downloads-card[data-hash]')
    if(!cards.length) return
    let byHash = {}
    _torrents.forEach(t=> byHash[t.hash] = t)
    cards.forEach(cardEl=>{
        let h = cardEl.getAttribute('data-hash')
        if(h && byHash[h]) repaintOverlays(cardEl, torrentInfo(byHash[h]))
    })
}

function onSnap(snap){
    applyState((snap && snap.downloads) || [])
}

// Фоллбэк-поллинг (как 4с у страницы) — на случай, если SSE на Главной не поднялся.
// Интервал живёт до конца сессии (полка пересоздаётся при каждом входе на
// Главную), поэтому СЕТЬ дёргаем только пока карточки полки реально на экране:
// зритель ушёл в каталог/карточку — тик вхолостую, без запросов.
function startPoll(){
    if(_poll) return
    _poll = setInterval(()=>{
        if(!document.querySelector('.downloads-card[data-hash]')) return
        qbit_get_torrents((err, torrents)=>{ if(!err && torrents) applyState(torrents) }, !sse_alive())
    }, 4000)
}

function init(){
    // Тёплый старт + подписка на живые снапшоты.
    sseSubscribe(onSnap)
    qbit_get_torrents((err, torrents)=>{ if(!err && torrents) _torrents = torrents }, true)

    ContentRows.add({
        name: 'downloads',
        title: Lang.translate('menu_downloads'),
        index: 1,                 // рядом с личными (Продолжить/Расписание)
        screen: ['home_downloads'],   // вкладка «Загрузки» Главной (редизайн 2026-07-04)
        call: ()=>{
            try {
                // самоисцеление кэша (если qbit_base поднялся позже init) — для след. входа
                qbit_get_torrents((err, torrents)=>{ if(!err && torrents) _torrents = torrents }, true)
                // поднять SSE именно на Главной (на init qbit_base мог быть пуст) + поллинг-фоллбэк
                sseSubscribe(onSnap)
                startPoll()

                if(!_torrents.length) return   // нет загрузок → строки нет
                return function(call){
                    // Гидрация серверной меты ДО построения карточек: на холодном
                    // старте DownloadsMeta._server ещё пуст, get() падал в
                    // localStorage/фоллбэк-парсинг имени → общий постер сериала
                    // без сезона; после захода на страницу Загрузок (она гидрирует)
                    // всё «чинилось» — репорт владельца 2026-07-02. Страховочный
                    // таймер: зависший fetch меты не должен вешать полку.
                    let built = false
                    let build = ()=>{
                        if(built) return
                        built = true
                        buildAndCall(call)
                    }
                    DownloadsMeta.hydrate(build)
                    setTimeout(build, 3000)
                }
            }
            catch(e){ return }   // любая ошибка логики загрузок не должна ломать Главную
        }
    })
}

function buildAndCall(call){
    let results = buildResults(_torrents)
    call({
        results,
        title: Lang.translate('menu_downloads'),
        is_downloads_row: true,
        // кликабельный заголовок → страница загрузок
        open: { component: 'downloads', title: Lang.translate('menu_downloads') },
        icon_svg:     '<svg><use xlink:href="#sprite-download"></use></svg>',
        icon_bgcolor: '#fff',
        icon_color:   '#2ea3f2',
        params: { module: LineModule.toggle(LineModule.MASK.base, 'Icon') }
    })
}

export default { init }
