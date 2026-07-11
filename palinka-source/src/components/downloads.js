import Controller from '../core/controller'
import Scroll from '../interaction/scroll'
import Activity from '../interaction/activity/activity'
import Lang from '../core/lang'
import Background from '../interaction/background'
import Storage from '../core/storage/storage'
import Player from '../interaction/player'
import Select from '../interaction/select'
import Noty from '../interaction/noty'
import Loading from '../interaction/loading'
import TMDB from '../core/api/sources/tmdb'
import Utils from '../utils/utils'
import DownloadsMeta from '../utils/downloads_meta'
import DownloadsPending from '../utils/downloads_pending'   // pending-загрузки для мгновенной заглушки «Подготовка…»
import DeviceInput from '../interaction/device_input'
import SerialRow from '../interaction/torrents_modal/serial_row'   // общий рендер строки серии (как окно стрима) + Timeline
import TimelineHash from '../utils/timeline_hash'                  // единый TMDB-id ключ прогресса (W8)
import Library from '../core/api/sources/library'                  // playUrl: догоняющий стрим недокачанной серии
import Torrent from '../interaction/torrent'                       // preload: буферизационный гейт перед плеером
import fetchTO from '../utils/fetch_to'
import EpisodesParser from '../utils/episodes_parser'   // общий парсер имён серий (понимает «- 001 [»)

const VIDEO_RE = /\.(mkv|mp4|avi|mov|m4v|webm|ts|m2ts|mpeg|mpg|wmv|flv|3gp|3g2|vob|ogv)$/i
// Внешняя рус-озвучка ОТДЕЛЬНЫМИ файлами (зеркало actions.js и бэка): у видео
// есть сосед-аудио с тем же стеблем имени → играть через /hls (склейка на бэке),
// иначе внешний плеер слышит только оригинал. Без этого ext-аниме из «Загрузок»
// теряло дубляж (AUDIT-2026-07-09 F4).
const EXT_AUDIO_RE = /\.(mka|aac|ac3|eac3|dts|flac|mp3|m4a|opus|wav)$/i
function file_stem(name){ return String(name || '').split('/').pop().replace(/\.[^.]+$/, '').toLowerCase() }
function has_ext_audio(files, name){
    if(!Array.isArray(files) || !name) return false
    let stem = file_stem(name)
    return files.some(f => EXT_AUDIO_RE.test(f.name || '') && file_stem(f.name) === stem)
}
const TMDB_CACHE_KEY = 'downloads_tmdb_cache'
const TMDB_CACHE_VERSION = 3
const TMDB_CACHE_MAX = 500
const TMDB_CACHE_TTL = 30 * 24 * 60 * 60 * 1000   // 30 дней
const SEASON_CACHE_KEY = 'downloads_season_cache'

function qbit_base(){
    return (Storage.field('qbittorrent_url') || '').replace(/\/+$/, '')
}

function delete_token(){
    return Storage.field('qbittorrent_delete_token') || ''
}

function files_url(rel_path){
    let base = qbit_base()
    if(!base) return ''
    let encoded = String(rel_path || '').split('/').map(s => s ? encodeURIComponent(s) : '').join('/')
    if(encoded.charAt(0) !== '/') encoded = '/' + encoded
    return base + '/files' + encoded
}

function size_human(bytes){
    if(!bytes || isNaN(bytes)) return ''
    let n = parseFloat(bytes), units = ['Б','КБ','МБ','ГБ','ТБ'], i = 0
    while(n >= 1024 && i < units.length - 1){ n /= 1024; i++ }
    let dec = (n < 10 && i > 0) ? 2 : (n < 100 ? 1 : 0)
    return n.toFixed(dec) + ' ' + units[i]
}

function strip_trail(p){
    if(!p || p === '/') return p
    return p.charAt(p.length - 1) === '/' ? p.slice(0, -1) : p
}

function normalize_qbit_path(content_path){
    if(typeof content_path !== 'string' || !content_path) return ''
    if(content_path.indexOf('/downloads') === 0){
        let rest = content_path.slice('/downloads'.length)
        return rest || '/'
    }
    return content_path
}

/**
 * Распарсить имя файла/папки в TMDB-запрос: чистое название + год.
 *   "Crime.101.2026.x265.WEB-DL.2160p.HDR10Plus.mkv"  → {title:"Crime 101", year:2026}
 *   "Kimetsu.no.Yaiba.s01.2019.BDRip.1080p"           → {title:"Kimetsu no Yaiba", year:2019}
 *   "ONE.PIECE.S02.2160p.DV.HDR"                       → {title:"ONE PIECE", year:null}
 */
function parseTitle(name, isDir){
    let s = name
    if(!isDir) s = s.replace(/\.[^.]+$/, '')               // убрать .mkv
    s = s.replace(/[._]+/g, ' ')                            // точки/подчёркивания → пробелы

    // Год берём из любого места (для приоритизации в поиске), но он же — один из
    // маркеров конца названия.
    let yearMatch = s.match(/\b(19\d{2}|20\d{2})\b/)
    let year = yearMatch ? parseInt(yearMatch[1], 10) : null

    // Граница конца названия = САМЫЙ РАННИЙ из маркеров релиза: сезон/эпизод
    // (S05, season 5), разрешение (2160p/1080p/...) или год. Всё, что правее —
    // технические теги (AMZN, NF, ATVP, WEB-DL, DDP5.1, Atmos, кодеки,
    // релиз-группа), не часть названия. Это надёжнее стоп-листа: новых тегов
    // у релизеров десятки, а маркеры границы стабильны.
    let cut = s.length
    ;[
        /\b[sS]\d{1,2}([eE]\d{1,3})?\b/,                    // S05 / S05E01
        /\bseason\s*\d+\b/i,                                // season 5
        /\b\d{3,4}[pP]\b/,                                  // 2160p / 1080p / 720p
        /\b(19\d{2}|20\d{2})\b/                             // год
    ].forEach(re => {
        let m = s.match(re)
        if(m && m.index < cut) cut = m.index
    })
    s = s.slice(0, cut)

    s = s.replace(/[\(\[\{][^)\]\}]*[\)\]\}]/g, '')         // снести [GROUP], (TAG)
    s = s.replace(/[-_]+\w+$/, '')                          // -RELEASEGROUP в конце
    s = s.replace(/\s+/g, ' ').trim()

    return {title: s, year}
}

/**
 * Кеш TMDB-матчей в localStorage. Структура:
 *   {v: 1, items: { "<cache_key>": {poster, title, ts} }}
 * cache_key = название файла/папки (как есть). LRU не нужен — TTL обрезает.
 */
function loadCache(){
    try{
        let raw = window.localStorage.getItem(TMDB_CACHE_KEY)
        if(!raw) return {v: TMDB_CACHE_VERSION, items: {}}
        let parsed = JSON.parse(raw)
        if(parsed.v !== TMDB_CACHE_VERSION) return {v: TMDB_CACHE_VERSION, items: {}}
        return parsed
    }
    catch(e){
        return {v: TMDB_CACHE_VERSION, items: {}}
    }
}

function saveCache(cache){
    try{
        // Тримим до TMDB_CACHE_MAX по timestamp (старшее — выкидываем)
        let keys = Object.keys(cache.items)
        if(keys.length > TMDB_CACHE_MAX){
            let sorted = keys.sort((a, b) => (cache.items[a].ts || 0) - (cache.items[b].ts || 0))
            let drop = sorted.slice(0, keys.length - TMDB_CACHE_MAX)
            drop.forEach(k => delete cache.items[k])
        }
        window.localStorage.setItem(TMDB_CACHE_KEY, JSON.stringify(cache))
    }
    catch(e){}
}

let _cache = null
function cacheGet(name){
    if(!_cache) _cache = loadCache()
    let entry = _cache.items[name]
    if(!entry) return null
    if(Date.now() - (entry.ts || 0) > TMDB_CACHE_TTL) return null
    return entry
}
function cacheSet(name, data){
    if(!_cache) _cache = loadCache()
    _cache.items[name] = Object.assign({}, data, {ts: Date.now()})
    saveCache(_cache)
}

/**
 * Найти постер для имени через TMDB. Кешированно. Resolve(null) если не нашли.
 */
function lookupPoster(name, isDir){
    let cached = cacheGet(name)
    if(cached) return Promise.resolve(cached)

    let parsed = parseTitle(name, isDir)
    if(!parsed.title || parsed.title.length < 2){
        cacheSet(name, {poster: null, title: null, miss: true})
        return Promise.resolve({poster: null, title: null})
    }

    return new Promise((resolve) => {
        TMDB.multi({
            query: encodeURIComponent(parsed.title),
            language: Storage.field('tmdb_lang') || Storage.field('language') || 'en'
        }, (data) => {
            let pick = null

            if(data && data.results && data.results.length){
                // Приоритет: совпадение года, потом первый результат
                if(parsed.year){
                    pick = data.results.find(r => {
                        let d = (r.release_date || r.first_air_date || '') + ''
                        return d.slice(0, 4) === String(parsed.year)
                    }) || data.results[0]
                }
                else{
                    pick = data.results[0]
                }
            }

            let pickYear = ''
            if(pick){
                let d = (pick.release_date || pick.first_air_date || '') + ''
                pickYear = d.slice(0, 4)
            }

            let entry = {
                poster:     pick && pick.poster_path ? TMDB.img(pick.poster_path, 'w342') : null,
                title:      pick ? (pick.title || pick.name) : null,
                year:       pickYear || null,
                tmdb_id:    pick ? pick.id : null,
                media_type: pick ? pick.media_type : null,
                miss:       !pick
            }

            cacheSet(name, entry)
            resolve(entry)
        }, () => {
            // На ошибке TMDB просто резолвим без постера, не кешируем
            // (возможно сеть моргнула — пусть в следующий раз попробует)
            resolve({poster: null, title: null})
        })
    })
}

/**
 * Парсит номер сезона из имени папки. "Show.S02.HDR" → 2, "season 3" → 3.
 * Если не найдено — возвращает null (caller дефолтит в 1).
 */
function parseSeasonNum(name){
    let m = name.match(/[sS](\d{1,2})\b/)
    if(m) return parseInt(m[1], 10)
    m = name.match(/season\s*(\d{1,2})/i)
    if(m) return parseInt(m[1], 10)
    return null
}

/**
 * Парсит номер эпизода из имени файла. Поддерживает S01E05, 1x05, E05.
 */
function parseEpisodeNum(name){
    let m = name.match(/[sS]\d{1,2}[eE](\d{1,3})/)
    if(m) return parseInt(m[1], 10)
    m = name.match(/\b\d{1,2}x(\d{1,3})\b/)
    if(m) return parseInt(m[1], 10)
    m = name.match(/[eE](\d{1,3})/)
    if(m) return parseInt(m[1], 10)
    // Фолбэк — общий парсер имён серий: аниме-паки размечены «- 001 [...]»
    // (Ван-Пис «Большой Куш - 001 [Special Edition HD]») — локальные паттерны
    // выше это не понимали → серии оставались без имён/кадров TMDB (репорт
    // 2026-07-02).
    try{
        let pe = EpisodesParser.parse({movie: {number_of_seasons: 1}, files: [], filename: name, path: name, is_file: true})
        if(pe && pe.episode) return pe.episode
    }catch(e){}
    return null
}

/**
 * Кеш season-данных {tv_id_season → episodes[]} в localStorage.
 * Эпизоды в TMDB не часто меняются, длинный TTL.
 */
function loadSeasonCache(){
    try{
        let raw = window.localStorage.getItem(SEASON_CACHE_KEY)
        return raw ? JSON.parse(raw) : {}
    }
    catch(e){ return {} }
}
function saveSeasonCache(c){
    try{ window.localStorage.setItem(SEASON_CACHE_KEY, JSON.stringify(c)) }
    catch(e){}
}

function fetchSeason(tv_id, season, on_done){
    let cache = loadSeasonCache()
    let key = tv_id + '_' + season
    if(cache[key] && Date.now() - (cache[key].ts || 0) < TMDB_CACHE_TTL){
        return on_done(cache[key].episodes)
    }

    let lang = Storage.field('tmdb_lang') || Storage.field('language') || 'en'
    TMDB.get('tv/' + tv_id + '/season/' + season, {language: lang}, (data) => {
        if(data && Array.isArray(data.episodes)){
            cache[key] = {episodes: data.episodes, ts: Date.now()}
            saveSeasonCache(cache)
            on_done(data.episodes)
        }
        else on_done(null)
    }, () => on_done(null))
}

// fetch с таймаутом (Promise.race — без AbortController ради старых WebKit на ТВ):
// при лежащем/висящем бэке страница «Загрузки» не должна молча зависать —
// через ms обработчик ошибки срабатывает и UI деградирует штатно.


function fetch_listing(dir, on_ok, on_err){
    let url = files_url(dir)
    if(!url) return on_err('no_url')
    if(url.charAt(url.length - 1) !== '/') url += '/'

    fetchTO(url, {headers: {'Accept': 'application/json'}}).then(res => {
        if(!res.ok) throw new Error('HTTP ' + res.status)
        return res.json()
    }).then(data => on_ok(Array.isArray(data) ? data : []))
      .catch(err => on_err(err.message || 'fetch_failed'))
}

function match_torrent(target_rel, torrents){
    let target = strip_trail(target_rel)
    if(!target) return null
    let best = null, best_len = -1
    torrents.forEach(t => {
        let qrel = strip_trail(normalize_qbit_path(t.content_path))
        if(!qrel) return
        let kind = null
        if(qrel === target) kind = 'exact'
        else if(target.indexOf(qrel + '/') === 0) kind = 'parent_of_target'
        else if(qrel.indexOf(target + '/') === 0) kind = 'child_of_target'
        if(kind && qrel.length > best_len){
            best = {torrent: t, kind}
            best_len = qrel.length
        }
    })
    return best
}

// ===== qBit-state кеш на 8 сек =====
// Один GET /torrents/info на load() страницы используется всеми карточками
// для определения play/pause-state. После toggle инвалидируем.
const QBIT_TTL = 8 * 1000
let _torrents_cache = {data: null, ts: 0}
let _files_cache    = {}     // {hash: {data, ts}}

function qbit_invalidate(){
    _torrents_cache = {data: null, ts: 0}
    _files_cache    = {}
}

function qbit_get_torrents(on_done, force){
    let base = qbit_base()
    if(!base) return on_done('no_url', [])

    let now = Date.now()
    if(!force && _torrents_cache.data && (now - _torrents_cache.ts) < QBIT_TTL){
        return on_done(null, _torrents_cache.data)
    }

    fetchTO(base + '/api/v2/torrents/info').then(res => {
        if(!res.ok) throw new Error('HTTP ' + res.status)
        return res.json()
    }).then(data => {
        let arr = Array.isArray(data) ? data : []
        _torrents_cache = {data: arr, ts: Date.now()}
        on_done(null, arr)
    }).catch(err => on_done(err.message, []))
}

function qbit_get_files(hash, on_done, force){
    if(!hash) return on_done('no_hash', [])

    let now = Date.now()
    let cached = _files_cache[hash]
    if(!force && cached && (now - cached.ts) < QBIT_TTL){
        return on_done(null, cached.data)
    }

    let url = qbit_base() + '/api/v2/torrents/files?hash=' + encodeURIComponent(hash)
    fetchTO(url).then(res => {
        if(!res.ok) throw new Error('HTTP ' + res.status)
        return res.json()
    }).then(data => {
        let arr = Array.isArray(data) ? data : []
        // qBit ниже 4.5 не отдаёт index в /files — добавляем позиционный
        // (нужен для filePrio)
        arr.forEach((f, i) => { if(typeof f.index !== 'number') f.index = i })
        _files_cache[hash] = {data: arr, ts: Date.now()}
        on_done(null, arr)
    }).catch(err => on_done(err.message, []))
}

// ===== SSE-канал состояния (PalinkaCore GET /events) =====
// Снапшот раз в секунду питает _torrents_cache/_files_cache теми же формами
// данных, что qBit-эмуляция → все потребители (оверлеи, модалка, card_info)
// читают тёплый кеш БЕЗ HTTP. 4-сек поллинг остаётся фоллбэком, когда SSE
// недоступен (бэк без /events, обрыв соединения).
let _sse = null
let _sse_ok = false
let _sse_on_update = null         // колбэк корневого экрана (refreshOverlays)
let _sse_on_update_modal = null   // колбэк открытой модалки сезона
let _sse_subs = []                // внешние подписчики снапшота (строка «Загрузки» на главной)

function sse_alive(){ return _sse_ok }

// Подписка на снапшот состояния для ВНЕШНИХ потребителей (главная). Идемпотентно
// поднимает SSE. cb(snap) зовётся на каждом снапшоте; snap.downloads = массив qbit.
function sseSubscribe(cb){
    if(typeof cb === 'function' && _sse_subs.indexOf(cb) < 0) _sse_subs.push(cb)
    sse_connect()
}
function sseUnsubscribe(cb){
    let i = _sse_subs.indexOf(cb)
    if(i >= 0) _sse_subs.splice(i, 1)
}

function sse_connect(){
    if(_sse || typeof EventSource === 'undefined') return
    let base = qbit_base()
    if(!base) return
    try { _sse = new EventSource(base + '/events') } catch(e){ _sse = null; return }
    _sse.onmessage = (e)=>{
        let snap
        try { snap = JSON.parse(e.data) } catch(err){ return }
        if(!snap || !Array.isArray(snap.downloads)) return
        _sse_ok = true
        let now = Date.now()
        _torrents_cache = {data: snap.downloads, ts: now}
        snap.downloads.forEach(d=>{
            if(Array.isArray(d.files)) _files_cache[d.hash] = {data: d.files, ts: now}
        })
        if(_sse_on_update) _sse_on_update()
        if(_sse_on_update_modal) _sse_on_update_modal()
        if(_sse_subs.length) _sse_subs.forEach(cb=>{ try{ cb(snap) }catch(e){} })
    }
    // Временный обрыв EventSource переподключает сам (readyState=CONNECTING);
    // на это время вернёмся на поллинг. Но при ФАТАЛЬНОМ обрыве (например, 502
    // во время рестарта бэка) браузер переводит его в CLOSED и больше не
    // пытается — тогда сбрасываем _sse, и фолбэк-поллер (4с) пересоздаст
    // соединение через sse_connect(), когда бэк вернётся.
    _sse.onerror = ()=>{
        _sse_ok = false
        if(_sse && _sse.readyState === EventSource.CLOSED){
            try{ _sse.close() }catch(e){}
            _sse = null
        }
    }
}

function sse_disconnect(){
    if(_sse){ try{ _sse.close() }catch(e){} _sse = null }
    _sse_ok = false
    _sse_on_update = null
    _sse_on_update_modal = null
}

function qbit_set_torrent_state(hash, action, on_done){
    let body = new URLSearchParams()
    body.set('hashes', hash)
    fetchTO(qbit_base() + '/api/v2/torrents/' + action, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    }).then(res => {
        if(!res.ok) throw new Error('HTTP ' + res.status)
        qbit_invalidate()
        on_done(null)
    }).catch(err => on_done(err.message))
}

function qbit_set_file_priority(hash, file_index, priority, on_done){
    let body = new URLSearchParams()
    body.set('hash', hash)
    body.set('id', String(file_index))
    body.set('priority', String(priority))
    fetchTO(qbit_base() + '/api/v2/torrents/filePrio', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    }).then(res => {
        if(!res.ok) throw new Error('HTTP ' + res.status)
        delete _files_cache[hash]
        on_done(null)
    }).catch(err => on_done(err.message))
}

// Удалить ОДНУ серию из многофайлового торрента КОНСИСТЕНТНО (бэк ставит файлу
// priority 0, чистит данные с диска И сбрасывает готовность кусков). Обычное
// удаление файла через /files оставляло движку «куски готовы» → серия
// возвращалась с прежним % и игралась битьём. on_done(err|null).
function qbit_delete_file(hash, file_index, on_done){
    let body = new URLSearchParams()
    body.set('hash', hash)
    body.set('id', String(file_index))
    fetchTO(qbit_base() + '/api/v2/torrents/deleteFile', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    }, 60000).then(res => {
        if(!res.ok) throw new Error('HTTP ' + res.status)
        delete _files_cache[hash]
        on_done(null)
    }).catch(err => on_done(err.message))
}

// «Зритель включил файл N» → голова последовательной загрузки + снять паузу
// (W7). Нужно при игре с диска: /files бэк не дёргает, сам бы не возобновил.
// Best-effort, тихо.
function qbit_set_active(hash, file_index){
    if(!qbit_base() || !hash) return
    let body = new URLSearchParams()
    body.set('hash', hash)
    body.set('id', String(file_index || 0))
    fetchTO(qbit_base() + '/api/v2/torrents/active', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    }).then(()=> qbit_invalidate()).catch(()=>{})
}

/**
 * Внутри списка files торрента ищет файл соответствующий target_rel.
 * qBit отдаёт file.name относительно save_path ('Show/E01.mkv'),
 * target — абсолютный rel-путь '/Show/E01.mkv'.
 */
function match_file_in_torrent(target_rel, torrent, files){
    if(!files || !files.length) return null
    let t_rel = strip_trail(target_rel)
    let t_no_slash = t_rel.replace(/^\/+/, '')
    let qrel = strip_trail(normalize_qbit_path(torrent.content_path))
    let t_under_root = (t_rel.indexOf(qrel + '/') === 0) ? t_rel.slice(qrel.length + 1) : ''

    for(let i = 0; i < files.length; i++){
        let f = files[i]
        let n = String(f.name || '')
        if(n === t_no_slash)   return f
        if(n === t_under_root) return f
        // suffix-match как fallback
        if(n.length && t_no_slash.length && t_no_slash.slice(-n.length) === n) return f
    }
    return null
}

function torrent_paused(t){
    if(!t) return false
    let s = String(t.state || '')
    return s === 'pausedDL' || s === 'pausedUP' ||
           s === 'stoppedDL' || s === 'stoppedUP' ||
           s === 'paused' || s === 'stopped'
}

function torrent_downloading(t){
    if(!t) return false
    let s = String(t.state || '')
    return s === 'downloading' || s === 'stalledDL' || s === 'metaDL' ||
           s === 'queuedDL' || s === 'forcedDL'
}

function progress_completed(obj){
    if(!obj) return false
    let p = parseFloat(obj.progress)
    return !isNaN(p) && p >= 0.999
}

/**
 * Возвращает {ctrl, paused} для карточки или null если кнопку показывать
 * не нужно (нет в qBit / уже скачано / неподдерживаемое state как error/checking).
 *   ctrl = {mode:'torrent'|'file', hash, file_index?}  — что отправлять при toggle
 *   paused = текущее состояние paused/downloading
 */
function compute_state(rel_path, torrents, files_by_hash){
    let m = match_torrent(rel_path, torrents)
    if(!m) return null

    let t = m.torrent

    if(m.kind === 'parent_of_target'){
        // Файл-внутри-multi-file торрента — per-file state
        let files = files_by_hash[t.hash]
        if(!files) return null
        let f = match_file_in_torrent(rel_path, t, files)
        if(!f) return null
        if(progress_completed(f)) return null   // файл уже скачан → кнопки нет
        // Файл на паузе если: весь торрент на паузе ЛИБО приоритет файла = 0.
        // Раньше учитывался только priority — при паузе всего торрента эпизоды
        // ошибочно показывались как «качается».
        let paused = torrent_paused(t) || (f.priority === 0)
        return {
            ctrl: {mode: 'file', hash: t.hash, file_index: f.index},
            paused
        }
    }

    // exact или child_of_target → весь торрент
    if(progress_completed(t)) return null
    if(!torrent_paused(t) && !torrent_downloading(t)) return null   // error/checking/seeding-of-complete

    return {
        ctrl: {mode: 'torrent', hash: t.hash},
        paused: torrent_paused(t)
    }
}

/**
 * Данные для оверлея карточки: infohash (для DownloadsMeta-lookup), прогресс
 * скачивания (0..1) и пауза. В отличие от compute_state работает для любой
 * карточки (включая полностью скачанные) и не решает, показывать ли кнопку.
 *   - файл-в-торренте → прогресс/пауза этого файла (для серий по отдельности)
 *   - целый торрент   → прогресс/пауза торрента
 * @returns {{hash:string, progress:number, paused:boolean}|null}
 */
function card_info(rel_path, torrents, files_by_hash){
    let m = match_torrent(rel_path, torrents)
    if(!m) return null

    let t = m.torrent

    if(m.kind === 'parent_of_target'){
        let files = files_by_hash[t.hash]
        let f = files && match_file_in_torrent(rel_path, t, files)
        if(f){
            let p = parseFloat(f.progress)
            return {
                hash: t.hash,
                progress: isNaN(p) ? 0 : p,
                paused: torrent_paused(t) || (f.priority === 0),
                // Скорость берём ПОФАЙЛОВУЮ (f.dlspeed): бэк (W7) ставит её только
                // активному файлу → метка «N МБ/с» рисуется на одной качающейся
                // серии, а не на всех. Старый бэк без f.dlspeed → 0 (без метки).
                dlspeed: f.dlspeed || 0
            }
        }
    }

    let p = parseFloat(t.progress)
    return {
        hash: t.hash,
        progress: isNaN(p) ? 0 : p,
        paused: torrent_paused(t),
        dlspeed: t.dlspeed || 0,
        category: t.category || '',       // 'online' = кэш (2 дня), иначе постоянно
        expires_at: t.expires_at || 0     // unix-сек авто-удаления (только кэш)
    }
}

// Бейдж кэш/навсегда поверх постера (W8) — компактная иконка-пилюля.
// Кэш ('online') — ⏳ N (дней до авто-удаления, продлевается при просмотре).
// Навсегда ('download') — 🔖 (без текста). Неизвестная категория (старые
// торренты до W8) — без бейджа, чтобы не врать «Сохранено» на онлайн-кэше.
function badgeHtml(info){
    if(!info) return ''
    if(info.category === 'online'){
        // Только песочные часы — «файл временный (кэш)». Срок в подсказке (title).
        let tip = Lang.translate('downloads_badge_cache')
        if(info.expires_at){
            let days = Math.ceil((info.expires_at * 1000 - Date.now()) / 86400000)
            if(days > 0) tip += ' · ' + days + ' ' + Lang.translate('downloads_badge_days')
        }
        return `<div class="downloads-card__badge downloads-card__badge--cache" title="${tip}">⏳</div>`
    }
    if(info.category === 'download'){
        return `<div class="downloads-card__badge downloads-card__badge--saved" title="${Lang.translate('downloads_badge_saved')}">🔖</div>`
    }
    return ''
}

// «4% · 1.34 Мбит/с» — скорость приходит из SSE (dlspeed торрента) раз в секунду.
// Единица — ВСЕГДА Мбит/с (как панель буфера), Utils.speedMbit (единый формат).
function progressLabel(pct, info){
    let label = pct + '%'
    if(info && info.dlspeed > 0 && !info.paused) label += ' · ' + Utils.speedMbit(info.dlspeed)
    return label
}

function qbit_delete(hash, on_ok, on_err){
    let body = new URLSearchParams()
    body.set('hashes', hash)
    body.set('deleteFiles', 'true')
    // Удаление больших сезонов с диска бывает долгим — таймаут с запасом (30с).
    fetchTO(qbit_base() + '/api/v2/torrents/delete', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    }, 30000).then(res => {
        if(!res.ok) throw new Error('HTTP ' + res.status)
        on_ok()
    }).catch(err => on_err(err.message))
}

function webdav_delete(rel_path, is_dir, on_ok, on_err){
    let url = files_url(rel_path)
    if(is_dir && url.charAt(url.length - 1) !== '/') url += '/'
    let token = delete_token()
    if(!token) return on_err('пустой токен в настройках qBittorrent')

    let headers = {'X-Delete-Token': token}
    if(is_dir) headers['Depth'] = 'infinity'
    fetchTO(url, {method: 'DELETE', headers}, 30000).then(res => {
        if(res.ok || res.status === 204 || res.status === 404) on_ok()
        else if(res.status === 403) throw new Error('403 — неверный токен удаления')
        else throw new Error('HTTP ' + res.status)
    }).catch(err => {
        // "Failed to fetch" в Chrome/Safari означает CORS-блок: nginx вернул
        // 403 без CORS-заголовков. Подсказываем пользователю что искать.
        let msg = err.message || String(err)
        if(/failed to fetch/i.test(msg)) msg = 'CORS-блок (вероятно неверный токен удаления)'
        on_err(msg)
    })
}

/**
 * Резолвит TV-контекст (эпизоды сезона) для конкретной папки folder_path:
 * сначала по сохранённым метаданным (infohash → tv_id+season), затем парсинг
 * имени через TMDB. Колбэк done(ctx|null, meta|null), ctx = {tv_id, season,
 * episodes:{num→ep}}. Ничего не мутирует — используется и страницей, и
 * модалкой сезона.
 */
function resolveTvContextFor(folder_path, done){
    if(!folder_path || folder_path === '/') return done(null, null)

    let segs = folder_path.replace(/\/+$/, '').split('/').filter(Boolean)
    if(!segs.length) return done(null, null)
    let folder = segs[segs.length - 1]

    let applyTv = (tv_id, season, meta) => {
        fetchSeason(tv_id, season, (eps) => {
            let ctx = null
            if(eps && eps.length){
                let by_num = {}
                eps.forEach(ep => {
                    if(typeof ep.episode_number === 'number') by_num[ep.episode_number] = ep
                })
                ctx = {tv_id, season, episodes: by_num, original_title: (meta && meta.original_title) || '',
                       // постер шоу — фолбэк для серий без кадра TMDB (сквозные паки)
                       poster: (meta && (meta.poster || (meta.poster_path ? TMDB.img(meta.poster_path, 'w300') : ''))) || ''}
            }
            done(ctx, meta)
        })
    }

    // 1) Сохранённые метаданные (infohash торрента папки) — точный tv_id+сезон.
    qbit_get_torrents((err, torrents) => {
        let meta = null
        if(!err && torrents){
            let m = match_torrent(folder_path, torrents)
            if(m && m.torrent) meta = DownloadsMeta.get(m.torrent.hash)
        }
        if(meta && meta.type === 'tv' && meta.id){
            return applyTv(meta.id, meta.season || parseSeasonNum(folder) || 1, meta)
        }

        // 2) Фоллбэк: парсинг имени папки через TMDB.
        lookupPoster(folder, true).then(entry => {
            if(!entry || entry.miss || !entry.tmdb_id || entry.media_type !== 'tv') return done(null, null)
            applyTv(entry.tmdb_id, parseSeasonNum(folder) || 1, null)
        })
    }, true)
}

/**
 * Дождаться загрузки <img> внутри container (или сработать по таймауту-страховке
 * capMs), затем вызвать done() один раз. Нужно чтобы попап-окно показывалось уже
 * с прорисованными превью, а не догружало их «на глазах».
 * Использует addEventListener (НЕ перетирает собственные onload/onerror карточек).
 */
function waitImagesLoaded(container, done, capMs){
    let imgs = container.find('img').toArray().filter(i => i.getAttribute('src'))
    let pending = imgs.length
    let fired = false
    let finish = () => { if(fired) return; fired = true; done() }
    if(!pending) return finish()
    let dec = () => { if(--pending <= 0) finish() }
    imgs.forEach(i => {
        if(i.complete) return dec()           // уже в кэше (или сразу ошибка)
        i.addEventListener('load', dec)
        i.addEventListener('error', dec)
    })
    setTimeout(finish, capMs || 600)          // страховка — не ждать вечно
}

/**
 * Компонент «Загрузки».
 * @param {*} object — { path?: string }
 */
// openSeasonModal вынесена на модульный уровень (используется и страницей, и строкой
// «Загрузки» Главной). opts.onLongPress — меню серии (страница даёт promptActions,
// строка — нет); opts.title — локализованное название.
function openSeasonModal(folder_entry, folder_rel, opts){
    opts = opts || {}
    let prev = (Controller.enabled() && Controller.enabled().name) || 'content'

    let mscroll = new Scroll({mask: true, over: true})
    let modal = $(`<div class="downloads-modal">
        <div class="downloads-modal__layer"></div>
        <div class="downloads-modal__content">
            <div class="downloads-modal__head"><div class="downloads-modal__title"></div></div>
            <div class="downloads-modal__body"></div>
        </div>
    </div>`)
    modal.find('.downloads-modal__body').append(mscroll.render())
    $('body').append(modal)

    let mlast  = null
    let mtimer = null
    let closed = false

    let folderParsed = parseTitle(folder_entry.name, true)
    modal.find('.downloads-modal__title').text(opts.title || folderParsed.title || folder_entry.name)

    let stopTimer = () => { if(mtimer){ clearInterval(mtimer); mtimer = null } }

    let close = () => {
        if(closed) return
        closed = true
        stopTimer()
        _sse_on_update_modal = null
        modal.removeClass('animate')
        setTimeout(() => { try{ modal.remove() }catch(e){} mscroll.destroy() }, 250)
        try{ Controller.toggle(prev) }
        catch(e){ try{ Controller.toggle('content') }catch(e2){} }
    }

    // Контроллер модалки: только Navigator.move (на краях no-op, фокус не
    // покидает окно), Назад — закрыть. Возврат — в prev-контроллер.
    Controller.add('downloads-season', {
        toggle: () => {
            Controller.collectionSet(modal)
            Controller.collectionFocus(mlast || false, modal)
        },
        up:    () => Navigator.move('up'),
        down:  () => Navigator.move('down'),
        left:  () => Navigator.move('left'),
        right: () => Navigator.move('right'),
        back:  close
    })

    modal.find('.downloads-modal__layer').on('click', (e) => {
        if(DeviceInput.canClick(e.originalEvent)) close()
    })

    // Окно НЕ раскрываем здесь: пока грузятся листинг/торренты/TMDB-превью
    // показан глобальный Loading-спиннер, а окно остаётся невидимым
    // (opacity:0). Раскрываем (.animate) в finish() — уже целиком готовым,
    // чтобы не мелькало пустое «узкое» окно до прорисовки серий.

    // Карточка серии в модалке (стоп-кадр + прогресс, тап=смотреть,
    // long-press=пауза/удаление). Лёгкая копия логики страницы — изолирована,
    // чтобы не трогать рабочий buildCard.
    // Прогресс скачивания qBit на .torrent-serial строке: бар по низу строки
    // (зелёный качается / янтарный пауза). Без %-бейджа — он налезал бы на номер
    // серии (верх-лево); бар наглядно показывает прогресс. Live-обновляется в
    // modalRefresh; создаётся при отсутствии, убирается на 100%.
    let updateRowProgress = (card, info) => {
        // floor, не round: 0.996 округлялся до «100%» и бар исчезал, хотя бэк
        // считает файл готовым только с progress >= 0.999 — «готовая» серия
        // не игралась с диска. floor держит 99% до реальной готовности.
        let pct = info ? Math.floor((info.progress || 0) * 100) : null
        let bar = card.find('.downloads-card__bar')
        if(pct == null || pct >= 100){ bar.remove(); return }
        if(!bar.length){
            bar = $('<div class="downloads-card__bar"><i></i></div>')
            // Вставляем НАД полосой досмотра (.time-line, её рисует SerialRow), а
            // не absolute на строку — чтобы две полосы стояли друг над другом, не
            // внахлёст (CSS .downloads-modal .torrent-serial .downloads-card__bar).
            let content = card.find('.torrent-serial__content')
            let tl = content.find('.time-line')
            if(tl.length) bar.insertBefore(tl)
            else content.append(bar)
        }
        bar.toggleClass('downloads-card__bar--paused', !!info.paused)
        bar.find('i').css('width', pct + '%')

        // Проценты + скорость на строке серии (под полосой загрузки).
        let lbl = card.find('.downloads-card__rowpct')
        if(!lbl.length){
            lbl = $('<div class="downloads-card__rowpct"></div>')
            bar.after(lbl)
        }
        lbl.text(progressLabel(pct, info))
    }

    let buildEpisodeCard = (entry, rel, torrents, fbh, tvctx) => {
        let parsedE = parseTitle(entry.name, false)
        let displayTitle = parsedE.title || entry.name

        let info = card_info(rel, torrents, fbh)

        let ep_num  = parseEpisodeNum(entry.name)
        let ep      = (tvctx && ep_num != null) ? tvctx.episodes[ep_num] : null
        let fname   = ep ? (ep.name || displayTitle) : displayTitle
        let seasonN = (tvctx && tvctx.season) || parseSeasonNum(folder_entry.name) || ''
        let air     = (ep && ep.air_date) ? (Utils.parseTime ? Utils.parseTime(ep.air_date).full : ep.air_date) : ''
        let exe     = (entry.name.split('.').pop() || '').toLowerCase()
        // Кадр серии, а нет его (сквозные паки шире TMDB-сезона: серии 62-130
        // Ван-Писа) — постер шоу из меты: строки ровные, без дыр в вёрстке.
        let still   = (ep && ep.still_path) ? TMDB.img(ep.still_path, 'w300')
                    : ((tvctx && tvctx.poster) || '')

        // ЕДИНАЯ память просмотра со стримом: тот же TMDB-id ключ (W8), что
        // строит episodes_parser/episode.js — полоса досмотра и «продолжить»
        // общие для всех окон и устройств. Фоллбэк на локальный путь — когда
        // нет tv_id (ручная папка без меты).
        let hash
        if(tvctx && tvctx.tv_id && seasonN && ep_num != null){
            hash = Utils.hash(TimelineHash.episodeStr(tvctx.tv_id, seasonN, ep_num))
        }
        else hash = 'dl:' + rel
        let view = SerialRow.view(hash)

        // ОБЩИЙ рендер строки (тот же код, что окно серий стрима) + Timeline.
        let card = SerialRow.build({
            img:      still,
            fname:    fname,
            season:   seasonN,
            air_date: air || '--',
            size:     entry.size ? Utils.bytesToSize(entry.size) : '',
            exe:      exe,
            episode:  ep_num != null ? ep_num : ''
        }, view)

        card.addClass('downloads-card')   // для modalRefresh (live-обновление qBit)
        card.attr('data-rel', rel)

        // Превью: шаблон кладёт URL в data-src (ленивая загрузка стрима); в
        // модалке грузим сразу. Нет кадра — прячем img.
        let img = card.find('.torrent-serial__img')[0]
        if(img){
            if(still){ img.onload = () => img.classList.add('loaded'); img.src = still }
            else img.style.display = 'none'
        }

        updateRowProgress(card, info)   // полоса ЗАГРУЗКИ qBit (зелёная/янтарная, пока < 100%)

        // Частично просмотренная → фокус на ней при открытии (continue-watching).
        if(view && view.percent > 0) mlast = card[0]

        let state = compute_state(rel, torrents, fbh)
        card.on('hover:focus', (e) => { mlast = e.target; mscroll.update($(e.target), true) })
        // Тап = играть ЛОКАЛЬНЫЙ файл С ПАМЯТЬЮ просмотра (тот же Timeline-объект
        // → позиция сохраняется и продолжится в след. раз). Список серий
        // ПОЛНЫЙ (из торрента):
        //  • скачана ЦЕЛИКОМ (нет живой полосы) → прямая ссылка /files;
        //  • качается или 0% → ДОГОНЯЮЩИЙ стрим (/stream?link=) с тем же
        //    буферизационным гейтом, что у обычного просмотра: reader тянет
        //    куски нужной серии параллельно очереди, бэк снимает паузу
        //    (просмотр = сигнал «качай»). Прямая ссылка для частичного файла
        //    запрещена: /files читает нескачанную область нулями — перемотка
        //    туда зависала навсегда.
        // Прогресс читаем из ЖИВОЙ полосы (обновляет modalRefresh): нет
        // полосы = 100% (скачано).
        card.on('hover:enter', () => {
            let m  = match_torrent(rel, torrents)
            let qf = (m && m.kind === 'parent_of_target' && fbh[m.torrent.hash])
                ? match_file_in_torrent(rel, m.torrent, fbh[m.torrent.hash]) : null
            // Включённая серия = голова загрузки (качается она, снимает паузу).
            if(m && qf) qbit_set_active(m.torrent.hash, qf.index)

            let i = card.find('.downloads-card__bar > i')[0]
            let pct = i ? (parseFloat(i.style.width) || 0) : 100
            let ext = (m && qf) ? has_ext_audio(fbh[m.torrent.hash], qf.name || fname) : false
            if(pct < 100){
                if(m && qf){
                    let data = {
                        url: Library.playUrl({hash: m.torrent.hash}, {ext_audio: ext, on_disk: false, index: qf.index, name: qf.name || fname}),
                        title: fname,
                        timeline: view,
                        length: entry.size || qf.size || 0,
                        no_resume: true   // резюм убран (W8.4) — играем с начала, как «Смотреть»
                    }
                    Torrent.preload(data, ()=>{ Player.play(data) })
                    return
                }
                Noty.show('Серия ещё не скачана — поставьте её на загрузку (долгое нажатие → Возобновить)')
                return
            }
            // Скачанная серия с внешней озвучкой — тоже через /hls (склейка),
            // прямая ссылка отдала бы файл без русской дорожки.
            if(ext){
                Player.play({ url: Library.playUrl({hash: m.torrent.hash}, {ext_audio: true, on_disk: true, complete: true, index: qf.index, name: qf.name || fname}), title: fname, timeline: view, no_resume: true })
                return
            }
            Player.play({ url: files_url(rel), title: fname, timeline: view, no_resume: true })
        })
        // Long-press = qBit-меню (пауза/возобновить/удаление); после удаления — перерисовать.
        card.on('hover:long', () => opts.onLongPress && opts.onLongPress(entry, rel, card, state, render))

        return card
    }

    // Живое обновление прогресса/состояния карточек модалки на месте.
    let modalRefresh = () => {
        if(closed || !qbit_base()) return
        let cards = modal.find('.downloads-card')
        if(!cards.length) return
        qbit_get_torrents((err, torrents) => {
            if(err || closed) return
            let need = {}
            cards.each(function(){
                let rel = $(this).attr('data-rel'); if(!rel) return
                let m = match_torrent(rel, torrents)
                if(m && m.kind === 'parent_of_target') need[m.torrent.hash] = true
            })
            let apply = (fbh) => {
                cards.each(function(){
                    let c = $(this), rel = c.attr('data-rel')
                    if(rel) updateRowProgress(c, card_info(rel, torrents, fbh))
                })
            }
            let hs = Object.keys(need)
            if(!hs.length) return apply({})
            let p = hs.length, fbh = {}
            hs.forEach(h => qbit_get_files(h, (fe, ff) => { if(!fe) fbh[h] = ff; if(--p === 0) apply(fbh) }, !sse_alive()))
        }, !sse_alive())
    }

    // Полный (пере)рендер списка серий.
    let render = () => {
        // Back на спиннере закрывает модалку (раньше cancel был no-op и пульт
        // «залипал» до конца загрузки листинга/TMDB, AUDIT-2026-07-09 F15).
        Loading.start(() => { Loading.stop(); close() })
        resolveTvContextFor(folder_rel, (tvctx, meta) => {
            if(closed){ Loading.stop(); return }
            if(meta){
                let t = meta.title || ''
                if(meta.type === 'tv' && meta.season){
                    let lbl = meta.season_title || (Lang.translate('torrents_modal_season') + ' ' + meta.season)
                    t = t ? (t + ' · ' + lbl) : lbl
                }
                if(t) modal.find('.downloads-modal__title').text(t)
            }

            // Источник списка серий — ФАЙЛЫ ТОРРЕНТА (qbit_get_files): ВСЕ серии
            // сезона, а не только созданные на диске. Так в окне видна каждая серия
            // (с прогрессом/паузой) и можно управлять любой — ненужные ставить на
            // паузу, нужные качать (загрузчик и так тянет priority-1 по очереди).
            // Листинг диска — лишь фоллбэк, если папка не сопоставилась торренту.
            qbit_get_torrents((err, torrents) => {
                if(closed){ Loading.stop(); return }
                let tor = err ? [] : torrents

                // Строит карточки из entries (каждая {name, size, _rel}).
                let finish = (entries, fbh) => {
                    mscroll.body().empty()
                    let grid = $('<div class="downloads-rows"></div>')   // вертикальный список строк-серий
                    mscroll.append(grid)
                    entries.forEach(e => grid.append(buildEpisodeCard(e, e._rel, tor, fbh, tvctx)))

                    // Раскрываем окно ТОЛЬКО когда превью серий уже подгрузились
                    // (или по таймауту-страховке) — чтобы оно появилось сразу целиком
                    // прорисованным, без мелькания. До этого окно невидимо (opacity:0),
                    // виден глобальный Loading-спиннер.
                    let reveal = () => {
                        if(closed || modal.hasClass('animate')) return
                        Loading.stop()
                        modal.addClass('animate')
                        // Фокус через mlast + toggle-колбэк (единый источник): иначе
                        // колбэк toggle перетирает явный фокус и он не встаёт.
                        mlast = grid.find('.selector')[0] || mlast
                        Controller.toggle('downloads-season')
                        stopTimer()
                        _sse_on_update_modal = modalRefresh
                        mtimer = setInterval(()=>{ if(!sse_alive()) modalRefresh() }, 4000)
                    }
                    waitImagesLoaded(grid, reveal)
                }

                // Фоллбэк: листинг диска (старое поведение) — если торрент не нашёлся.
                let fromDisk = () => {
                    fetch_listing(folder_rel, (data) => {
                        if(closed){ Loading.stop(); return }
                        let entries = (Array.isArray(data) ? data : [])
                            .filter(e => e && e.name && e.type !== 'directory' && VIDEO_RE.test(e.name))
                            .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, {numeric: true}))
                            .map(e => ({ name: e.name, size: e.size, _rel: folder_rel + e.name }))
                        finish(entries, {})
                    }, (e) => {
                        Loading.stop()
                        Noty.show(Lang.translate('downloads_error') + ': ' + e)
                        close()
                    })
                }

                let m = match_torrent(folder_rel, tor)
                if(!m || !m.torrent || !m.torrent.hash) return fromDisk()

                let hash = m.torrent.hash
                qbit_get_files(hash, (fe, files) => {
                    if(closed){ Loading.stop(); return }
                    files = fe ? [] : (Array.isArray(files) ? files : [])
                    let vids = files
                        .filter(f => f && f.name && VIDEO_RE.test(f.name))
                        .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, {numeric: true}))
                    if(!vids.length) return fromDisk()   // в торренте нет видеофайлов → диск
                    let fbh = {}
                    fbh[hash] = files
                    // _rel = folder_rel + basename → ТОТ ЖЕ формат пути, что листинг
                    // диска (card_info/compute_state/play матчат rel так же).
                    let entries = vids.map(f => {
                        let base = String(f.name).split('/').pop()
                        return { name: base, size: f.size, _rel: folder_rel + base }
                    })
                    finish(entries, fbh)
                }, true)
            }, true)
        })
    }

    render()
}

function component(object){
    let self = this
    let scroll = new Scroll({mask: true, over: true, step: 250})
    let html   = $('<div class="downloads"></div>')
    let path   = (object && object.path) || '/'
    let last
    // Контекст TV-сериала когда мы внутри папки сезона. {tv_id, episodes_by_num}
    // или null. Используется в buildCard чтобы для эпизодов вытащить
    // настоящее название серии и стоп-кадр (still_path) вместо постера шоу.
    let tv_context = null

    self.create = function(){
        Background.change('')
        html.append(scroll.render())
        scroll.minus()
        self.load()
        return html
    }

    self.load = function(){
        let done = () => {
            self.activity.loader(false)
            self.activity.toggle()
        }

        if(!qbit_base()){
            renderUnconfigured()
            return done()
        }

        self.activity.loader(true)

        // Серверную meta (обложки/сезон, общие для всех устройств) гидрируем
        // ДО рендера — buildCard/resolveTvContext читают её синхронно. hydrate
        // best-effort: даже если сервер недоступен, колбэк всё равно вызовется.
        DownloadsMeta.hydrate(() => {
            fetch_listing(path, (data) => {
                resolveTvContext(() => {
                    // renderList докладывает карточки асинхронно (после prefetch
                    // qBit-state) — toggle/фокус только когда карточки уже в DOM,
                    // иначе фокус ставится на пустую сетку.
                    renderList(data, done)
                })
            }, (err) => {
                renderError(err)
                done()
            })
        })
    }

    /**
     * Резолвит TV-контекст для текущей папки (path) и сохраняет в tv_context.
     * Колбэк вызывается всегда. Логика — в module-level resolveTvContextFor.
     */
    function resolveTvContext(done){
        tv_context = null
        resolveTvContextFor(path, (ctx) => {
            tv_context = ctx
            done()
        })
    }

    function renderUnconfigured(){
        let body = $('<div class="downloads__state"></div>')
        body.html('<div class="downloads__state-title">' + Lang.translate('downloads_unconfigured_title') + '</div>'
                + '<div class="downloads__state-descr">' + Lang.translate('downloads_unconfigured_descr') + '</div>')
        scroll.body().empty().append(body)
    }

    function renderError(msg){
        let body = $('<div class="downloads__state downloads__state--err"></div>')
        body.html('<div class="downloads__state-title">' + Lang.translate('downloads_error') + ': ' + msg + '</div>')
        scroll.body().empty().append(body)
    }

    function renderEmpty(){
        let body = $('<div class="downloads__state"></div>')
        body.html('<div class="downloads__state-title">' + Lang.translate('downloads_empty') + '</div>')
        scroll.body().empty().append(body)
    }

    function renderList(data, done){
        scroll.body().empty()
        let visible = data.filter(e => e && e.name && (e.type === 'directory' || VIDEO_RE.test(e.name)))

        // Pending-заглушки «Подготовка…» — только в корне (загрузки стартуют там).
        let pendingAll = (path === '/') ? DownloadsPending.active() : []

        // В корне «пусто» решаем только ПОСЛЕ prefetchStates: в qBit могут висеть
        // осиротевшие торренты без файлов на диске (например, застрявшие на 0%) —
        // их карточки достраиваются ниже из qBit-состояния.
        if(!visible.length && !pendingAll.length && path !== '/'){
            renderEmpty()
            stopPendingPoll()
            return done && done()
        }
        visible.sort((a, b) => {
            let ad = a.type === 'directory', bd = b.type === 'directory'
            if(ad !== bd) return ad ? -1 : 1
            return String(a.name).localeCompare(String(b.name), undefined, {numeric: true})
        })

        // Внутри сезона сериала (tv_context) — карточки 16:9 (стоп-кадры),
        // в ряд по 4. Снаружи — стандартные постеры 2:3 по 7.
        let cols_class = tv_context ? 'cols--4' : 'cols--7'
        let grid = $('<div class="mapping--grid"></div>').addClass(cols_class)
        if(tv_context) grid.addClass('downloads-grid--episodes')
        scroll.append(grid)

        // Префетч qBit-state для всех карточек одним запросом + параллельные
        // /files для уникальных hash'ей где есть multi-file совпадения.
        // На время префетча карточки рендерятся без оверлей-иконок —
        // overlay-render идёт после resolve.
        prefetchStates(visible, (torrents, files_by_hash) => {
            // Какие pending уже имеют реальный файл на диске → убираем их заглушку
            // (по hash: match_torrent сопоставляет диск-запись с торрентом).
            let presentHashes = {}
            visible.forEach(entry => {
                let rel = (path === '/' ? '/' : path) + entry.name + (entry.type === 'directory' ? '/' : '')
                let m = match_torrent(rel, torrents)
                if(m) presentHashes[m.torrent.hash] = true
            })
            let resolved = pendingAll.filter(p => presentHashes[p.hash]).map(p => p.hash)
            if(resolved.length) DownloadsPending.remove(resolved)
            let pendings = pendingAll.filter(p => !presentHashes[p.hash])

            // Осиротевшие торренты: есть в qBit, но на диске файлов нет и
            // pending-заглушка не жива (загрузка застряла на 0% или файлы
            // подчищены). Достраиваем запись из qBit-состояния — иначе торрент
            // виден только на полке Главной и им нечем управлять
            // (пауза/возобновление/удаление живут здесь).
            if(path === '/'){
                let pendingByHash = {}
                pendings.forEach(p => pendingByHash[p.hash] = true)

                torrents.forEach(t => {
                    if(!t || !t.hash || presentHashes[t.hash] || pendingByHash[t.hash]) return
                    let base = (normalize_qbit_path(t.content_path) || t.name || '').replace(/^\/+|\/+$/g, '').split('/')[0]
                    if(!base) return
                    // без видео-расширения = папка (то же правило, что isDir полки)
                    visible.push({ name: base, type: VIDEO_RE.test(base) ? 'file' : 'directory', size: t.size || 0 })
                })
            }

            if(!visible.length && !pendings.length){
                renderEmpty()
                stopPendingPoll()
                return done && done()
            }

            // Заглушки — первыми (свежие загрузки сверху).
            pendings.forEach(p => grid.append(buildPendingCard(p)))

            visible.forEach(entry => {
                let rel_path = (path === '/' ? '/' : path) + entry.name + (entry.type === 'directory' ? '/' : '')
                let state = compute_state(rel_path, torrents, files_by_hash)
                let card = buildCard(entry, state, torrents, files_by_hash)
                grid.append(card)
            })

            // Для poll'а: ре-рендер только при изменении (новый файл / истёкший pending).
            lastDiskKey = visible.map(e => e.name).join('|')
            shownPendingCount = pendings.length
            if(pendings.length) startPendingPoll()
            else stopPendingPoll()

            if(done) done()
        })
    }

    // Карточка-заглушка «Подготовка…»: постер/название из meta карточки (мгновенно,
    // ещё до файла на диске). НЕ .downloads-card (refreshOverlays её игнорирует);
    // сменяется реальной карточкой, когда появляется файл (renderList отсеивает).
    function buildPendingCard(p){
        let title = p.title || ''
        if(p.season_title) title = title ? (title + ' · ' + p.season_title) : p.season_title
        let poster = p.poster_path ? TMDB.img(p.poster_path, 'w342') : (p.poster || '')

        let card = $(`<div class="card selector downloads-card--pending">
            <div class="card__view">
                <img class="card__img" />
                <div class="downloads-card__placeholder">🎬</div>
                <div class="downloads-card__pending"><div class="downloads-card__pending-spin"></div><div class="downloads-card__pending-text">Подготовка…</div></div>
            </div>
            <div class="card__title"></div>
            <div class="card__age"></div>
        </div>`)
        card.find('.card__title').text(title)
        if(p.year) card.find('.card__age').text(p.year)

        let img = card.find('.card__img')[0]
        if(poster){
            img.style.opacity = '0'
            img.onload = () => { img.style.opacity = '1'; card.addClass('downloads-card--loaded') }
            img.onerror = () => { img.removeAttribute('src') }
            img.src = poster
        }

        card.on('hover:focus', (e) => { last = e.target; scroll.update($(e.target), true) })
        card.on('hover:enter', () => Noty.show('Идёт подготовка загрузки…'))
        return card
    }

    /**
     * Один GET /torrents/info, потом параллельные /files для всех hash'ей
     * где entry — файл-в-multi-file-торренте (parent_of_target).
     */
    function prefetchStates(visible, on_done){
        qbit_get_torrents((err, torrents) => {
            if(err){
                // qBit недоступен — рендерим без play/pause кнопок, удаление
                // всё равно проверит qBit при подтверждении.
                return on_done([], {})
            }

            let need_files = {}
            visible.forEach(entry => {
                let rel = (path === '/' ? '/' : path) + entry.name + (entry.type === 'directory' ? '/' : '')
                let m = match_torrent(rel, torrents)
                if(m && m.kind === 'parent_of_target') need_files[m.torrent.hash] = true
            })

            let hashes = Object.keys(need_files)
            if(!hashes.length) return on_done(torrents, {})

            let pending = hashes.length
            let by_hash = {}
            hashes.forEach(h => {
                qbit_get_files(h, (ferr, files) => {
                    if(!ferr) by_hash[h] = files
                    if(--pending === 0) on_done(torrents, by_hash)
                })
            })
        })
    }

    function buildCard(entry, state, torrents, files_by_hash){
        let is_dir   = entry.type === 'directory'
        let rel_path = (path === '/' ? '/' : path) + entry.name + (is_dir ? '/' : '')

        let parsed       = parseTitle(entry.name, is_dir)
        let displayTitle = parsed.title || entry.name

        // Инфо для оверлея: infohash (для сохранённых TMDB-метаданных),
        // прогресс скачивания и пауза — на целый торрент или на отдельный файл
        // (эпизод) соответственно.
        let info = card_info(rel_path, torrents, files_by_hash)
        let meta = info ? DownloadsMeta.get(info.hash) : null

        // Структура совпадает с .card из Palinka-шаблона card.js — получаем
        // готовое позиционирование/aspect-ratio постера, focus-обводку
        // и единообразный с остальными страницами вид. Внутрь добавляем
        // emoji-плейсхолдер 📁/🎬 чтобы пустые карточки до загрузки
        // постера не были чёрными плашками. Поверх — оверлей-иконка
        // play/pause если торрент качается (информативная, не selector).
        let icon = state ? (state.paused ? 'play' : 'pause') : null
        let icon_html = icon
            ? `<div class="downloads-card__state downloads-card__state--${icon}"><svg><use xlink:href="#sprite-${icon}"></use></svg></div>`
            : ''

        // Прогресс-оверлей: тонкий бар по низу постера + бейдж процента.
        // Показываем пока < 100% (скачано не полностью). Пауза подкрашивает бар.
        let pct = info ? Math.floor((info.progress || 0) * 100) : null
        let progress_html = ''
        if(pct != null && pct < 100){
            let bar_cls = info.paused ? ' downloads-card__bar--paused' : ''
            progress_html =
                `<div class="downloads-card__pct">${pct}%</div>` +
                `<div class="downloads-card__bar${bar_cls}"><i style="width:${pct}%"></i></div>`
        }

        // Бейдж кэш/навсегда (W8): «Смотреть» = кэш (⏳ N дн. до авто-удаления,
        // продлевается при просмотре); «Скачать» = постоянно (🔖 Сохранено).
        let badge_html = badgeHtml(info)

        let card = $(`<div class="card selector downloads-card">
            <div class="card__view">
                <img class="card__img" />
                <div class="downloads-card__placeholder">${is_dir ? '📁' : '🎬'}</div>
                ${icon_html}
                ${badge_html}
                ${progress_html}
            </div>
            <div class="card__title"></div>
            <div class="card__age"></div>
        </div>`)

        // rel_path на карточке — чтобы live-refresh (updateOverlays) находил её
        // и обновлял прогресс/иконку на месте, без перерисовки (фокус сохраняется).
        card.attr('data-rel', rel_path)

        let img = card.find('.card__img')[0]
        img.style.opacity = '0'
        img.onload  = () => { img.style.opacity = '1'; card.addClass('downloads-card--loaded') }
        img.onerror = () => { img.removeAttribute('src') }

        // ===== Случай 1: внутри сезона сериала, файл — эпизод =====
        if(!is_dir && tv_context){
            card.addClass('downloads-card--episode')

            let ep_num = parseEpisodeNum(entry.name)
            let ep     = ep_num != null ? tv_context.episodes[ep_num] : null

            if(ep){
                // Ручной zero-pad: String.prototype.padStart нет на старых
                // WebKit (Apple TV / webOS), а Babel preset-env его не полифиллит.
                let ep_str = (ep_num < 10 ? '0' : '') + ep_num
                let title = (ep_num ? 'E' + ep_str + ' · ' : '')
                          + (ep.name || displayTitle)
                card.find('.card__title').text(title)
                if(ep.air_date) card.find('.card__age').text(ep.air_date.slice(0, 4))

                if(ep.still_path){
                    img.src = TMDB.img(ep.still_path, 'w300')
                }
            }
            else{
                card.find('.card__title').text(displayTitle)
                if(parsed.year) card.find('.card__age').text(parsed.year)
            }
        }
        // ===== Случай 2: остальное (фильм/папка-сериал/файл-вне-сезона) =====
        else{
            card.find('.card__title').text(displayTitle)
            if(parsed.year) card.find('.card__age').text(parsed.year)

            if(meta){
                // Метаданные с карточки, с которой запущено скачивание —
                // надёжно (без парсинга имени папки).
                // Для сезона сериала постер — именно постер сезона (poster_path
                // от TMDB season), название с пометкой «· Сезон N», год сезона.
                let is_season = meta.type === 'tv' && meta.season
                if(is_season && meta.poster_path) img.src = TMDB.img(meta.poster_path, 'w342')
                else if(meta.poster)              img.src = meta.poster
                else if(meta.poster_path)         img.src = TMDB.img(meta.poster_path, 'w342')

                let title = meta.title || ''
                if(is_season){
                    let season_label = meta.season_title
                        || (Lang.translate('torrents_modal_season') + ' ' + meta.season)
                    title = title ? (title + ' · ' + season_label) : season_label
                }
                if(title)     card.find('.card__title').text(title)
                if(meta.year) card.find('.card__age').text(meta.year)
            }
            else{
                // Фоллбэк: парсинг имени + поиск в TMDB.
                lookupPoster(entry.name, is_dir).then(entry_data => {
                    if(!entry_data) return
                    if(entry_data.poster) img.src = entry_data.poster
                    if(entry_data.title)  card.find('.card__title').text(entry_data.title)
                    if(entry_data.year)   card.find('.card__age').text(entry_data.year)
                })
            }
        }

        card.on('hover:focus', (e) => {
            last = e.target
            scroll.update($(e.target), true)
        })

        card.on('hover:enter', () => {
            if(is_dir){
                // Папка (сезон) — открываем МОДАЛКУ со списком серий поверх,
                // а не переход на отдельную страницу. last сохраняем, чтобы
                // при закрытии модалки фокус вернулся на эту же карточку.
                last = card[0]
                openSeasonModal(entry, rel_path, {onLongPress: promptActions})
            }
            else{
                // Одиночный фильм с корня Загрузок. Раньше игрался ВСЕГДА через
                // /files с фальшивым timeline (percent:0) — мимо W6/W7: не
                // возобновлял паузнутую загрузку, недокачанный читался нулями,
                // не было диалога «продолжить». Теперь как путь «Смотреть»:
                //  • qbit_set_active → снять паузу + голова загрузки;
                //  • Library.playUrl → /files (готов) или догоняющий /stream;
                //  • Torrent.playLocal → диалог продолжить/сначала + буфер-гейт
                //    + ЕДИНЫЙ timeline (по original_title из меты — совпадает с
                //    онлайн-просмотром, continue-watching общий).
                let m = match_torrent(rel_path, torrents)
                let f_idx = 0
                if(m && m.kind === 'parent_of_target' && files_by_hash[m.torrent.hash]){
                    let qf = match_file_in_torrent(rel_path, m.torrent, files_by_hash[m.torrent.hash])
                    if(qf) f_idx = qf.index
                }
                let complete = info ? (info.progress || 0) >= 1 : true
                let movie = meta ? {
                    id: meta.id, title: meta.title || displayTitle,
                    original_title: meta.original_title || meta.title || '',
                    poster_path: meta.poster_path || '', poster: meta.poster || ''
                } : {}

                if(info && info.hash) qbit_set_active(info.hash, f_idx)

                let ext = (info && info.hash) ? has_ext_audio(files_by_hash[info.hash], entry.name) : false
                let url = (info && info.hash)
                    ? Library.playUrl({hash: info.hash}, {ext_audio: ext, on_disk: complete, complete, index: f_idx, name: entry.name, path: rel_path})
                    : files_url(rel_path)

                Torrent.playLocal(movie, {
                    url:    url,
                    name:   entry.name,
                    path:   rel_path,
                    title:  displayTitle,
                    length: entry.size || 0
                })
            }
        })

        card.on('hover:long', () => promptActions(entry, rel_path, card, state))

        return card
    }

    // ===== Живое обновление прогресса/состояния (без перерисовки) =====
    // Периодически перечитываем qBit-state и правим оверлеи существующих
    // карточек на месте — прогресс/проценты/цвет бара/иконка меняются «на
    // глазах», фокус и скролл не сбрасываются (карточки не пересоздаются).

    let refresh_timer = null

    // ===== Pending-заглушки «Подготовка…»: короткий poll листинга =====
    // Пока есть pending-загрузки (в корне), перечитываем листинг и ПЕРЕрисовываем
    // ТОЛЬКО при изменении (появился файл → заглушка сменяется реальной карточкой,
    // или pending протух) — чтобы не дёргать фокус каждый тик.
    let pendingPoll = null
    let lastDiskKey = ''
    let shownPendingCount = 0

    function startPendingPoll(){
        if(pendingPoll) return
        pendingPoll = setInterval(() => {
            if(path !== '/' || !DownloadsPending.active().length){ stopPendingPoll(); return }
            fetch_listing(path, (data) => {
                let vis = (data || []).filter(e => e && e.name && (e.type === 'directory' || VIDEO_RE.test(e.name)))
                let key = vis.map(e => e.name).join('|')
                if(key !== lastDiskKey || DownloadsPending.active().length !== shownPendingCount){
                    renderList(data)   // изменение → перерисовать (заглушка/файл актуализируются)
                }
            }, () => {})
        }, 2500)
    }
    function stopPendingPoll(){
        if(pendingPoll){ clearInterval(pendingPoll); pendingPoll = null }
    }

    function updateCardOverlay(card, info){
        let view = card.find('.card__view')
        let pct  = info ? Math.floor((info.progress || 0) * 100) : null

        let bar   = card.find('.downloads-card__bar')
        let badge = card.find('.downloads-card__pct')
        let icon  = card.find('.downloads-card__state')

        // Завершено (100%) или нет данных — убираем прогресс и иконку
        // (для скачанного файла остаётся только удаление).
        if(pct == null || pct >= 100){
            bar.remove(); badge.remove(); icon.remove()
            return
        }

        if(!badge.length){
            badge = $('<div class="downloads-card__pct"></div>')
            view.append(badge)
        }
        badge.text(progressLabel(pct, info))

        if(!bar.length){
            bar = $('<div class="downloads-card__bar"><i></i></div>')
            view.append(bar)
        }
        bar.toggleClass('downloads-card__bar--paused', !!info.paused)
        bar.find('i').css('width', pct + '%')

        if(!icon.length){
            icon = $('<div class="downloads-card__state"><svg><use xlink:href="#sprite-pause"></use></svg></div>')
            view.append(icon)
        }
        icon.removeClass('downloads-card__state--play downloads-card__state--pause')
            .addClass(info.paused ? 'downloads-card__state--play' : 'downloads-card__state--pause')
        icon.find('use').attr('xlink:href', info.paused ? '#sprite-play' : '#sprite-pause')
    }

    function refreshOverlays(){
        if(!qbit_base()) return
        let cards = html.find('.downloads-card')
        if(!cards.length) return

        // При живом SSE кеш всегда тёплый (≤1с) — читаем без HTTP (force=false).
        qbit_get_torrents((err, torrents) => {
            if(err) return

            // Какие торренты нужны пофайлово (multi-file карточки на экране).
            let need = {}
            cards.each(function(){
                let rel = $(this).attr('data-rel')
                if(!rel) return
                let m = match_torrent(rel, torrents)
                if(m && m.kind === 'parent_of_target') need[m.torrent.hash] = true
            })

            let apply = (fbh) => {
                cards.each(function(){
                    let c   = $(this)
                    let rel = c.attr('data-rel')
                    if(rel) updateCardOverlay(c, card_info(rel, torrents, fbh))
                })
            }

            let hashes = Object.keys(need)
            if(!hashes.length) return apply({})

            let pending = hashes.length, fbh = {}
            hashes.forEach(h => qbit_get_files(h, (fe, files) => {
                if(!fe) fbh[h] = files
                if(--pending === 0) apply(fbh)
            }, !sse_alive()))
        }, !sse_alive())
    }

    function startRefresh(){
        stopRefresh()
        sse_connect()
        _sse_on_update = refreshOverlays   // SSE тикает раз в секунду — живые проценты
        refresh_timer = setInterval(()=>{
            if(!sse_alive()){
                sse_connect()   // самовосстановление после фатального обрыва SSE (no-op, если жив)
                refreshOverlays()
            }
        }, 4000)
    }
    function stopRefresh(){
        if(refresh_timer){ clearInterval(refresh_timer); refresh_timer = null }
        sse_disconnect()
    }

    // ===== Модалка серий сезона =====
    // Открытие папки-сезона показывает серии в МОДАЛЬНОМ окне поверх корня
    // (а не переходом на отдельную страницу). Своё управление на проверенном
    // паттерне (как окно выбора торрентов): стрелки/Enter/Назад, возврат фокуса
    // на вызвавшую карточку. Работает на ТВ/мобиле/десктопе.
    function promptActions(entry, rel_path, row, state, onReload){
        let enabled = Controller.enabled().name

        // Строит и показывает меню по свежему состоянию.
        let showMenu = (m, fresh_state) => {
            let items = []

            // Кнопка паузы/возобновления — только пока файл/торрент НЕ докачан
            // (compute_state вернёт null для завершённых → останется лишь удаление).
            //
            // КЭШ-сериал («Смотреть», online) ЦЕЛИКОМ: можно только ОСТАНОВИТЬ
            // (когда качается); возобновление — ПОСЕРИЙНО (тап по карточке →
            // окно серий → «Возобновить» серию). Поэтому на паузе целого кэш-
            // торрента кнопку «Возобновить» НЕ показываем. Постоянный («Скачать»)
            // и любые посерийные действия (mode 'file') — без ограничений.
            if(fresh_state){
                let isCache  = m && m.torrent && m.torrent.category === 'online'
                let isWhole  = fresh_state.ctrl && fresh_state.ctrl.mode === 'torrent'
                let hideResume = isCache && isWhole && fresh_state.paused

                if(!hideResume){
                    items.push({
                        title: fresh_state.paused
                            ? Lang.translate('downloads_resume')
                            : Lang.translate('downloads_pause'),
                        toggle: true,
                        state: fresh_state
                    })
                }
            }

            items.push({
                title: Lang.translate('downloads_delete'),
                del: true
            })

            // Без заголовка/подписей — только кнопки. Окно привязано к
            // карточке, с которой вызвали (long-press), как поле ввода настроек.
            Select.show({
                anchor: row,
                anchorAbove: true,   // меню НАД строкой, выровнено по её левому краю
                items,
                onBack:   () => Controller.toggle(enabled),
                onSelect: (a) => {
                    if(a.toggle){
                        performToggle(a.state, row, enabled)
                    }
                    else if(a.del){
                        confirmDelete(entry, rel_path, m, row, enabled, onReload)
                    }
                    else Controller.toggle(enabled)
                }
            })
        }

        // Back на спиннере — отмена меню (раньше cancel был no-op, F15).
        let menu_cancelled = false
        Loading.start(() => { menu_cancelled = true; Loading.stop() })
        qbit_get_torrents((err, torrents) => {
            if(menu_cancelled) return
            if(err){
                Loading.stop()
                return showMenu(null, null)   // qBit недоступен — только удаление
            }

            let m = match_torrent(rel_path, torrents)

            // Для файла внутри multi-file торрента состоянию нужен свежий
            // список файлов: после toggle мы чистим _files_cache, и старый код
            // брал files из пустого кэша → state=null → в меню только «Удалить»
            // (нужен был reload страницы). Дотягиваем файлы принудительно.
            if(m && m.kind === 'parent_of_target'){
                qbit_get_files(m.torrent.hash, (ferr, files) => {
                    Loading.stop()
                    let fbh = ferr ? {} : {}
                    if(!ferr) fbh[m.torrent.hash] = files
                    showMenu(m, compute_state(rel_path, torrents, fbh))
                }, true)
            }
            else{
                Loading.stop()
                showMenu(m, compute_state(rel_path, torrents, {}))
            }
        })
    }

    /**
     * Подменю подтверждения удаления — Да / Отмена. Открывается из
     * promptActions при выборе пункта «Удалить».
     */
    function confirmDelete(entry, rel_path, m, row, enabled, onReload){
        // Привязано к карточке (continuity с меню действий). Без заголовка/имени
        // файла — только две кнопки (пустой title прячет .selectbox__head).
        Select.show({
            title: '',
            anchor: row,
            anchorAbove: true,
            items: [
                {title: Lang.translate('downloads_delete_confirm'), confirm: true},
                {title: Lang.translate('cancel')}
            ],
            onBack:   () => Controller.toggle(enabled),
            onSelect: (a) => {
                if(a.confirm) performDelete(entry, rel_path, m, row, enabled, onReload)
                else Controller.toggle(enabled)
            }
        })
    }

    function performToggle(state, row, enabled){
        let was_paused = state.paused
        let new_paused = !was_paused
        let ctrl = state.ctrl

        // Optimistic UI — мгновенно меняем иконку И цвет прогресс-бара
        // (зелёный↔янтарный), не дожидаясь сети/обновления. Live-refresh потом
        // подтвердит реальным состоянием.
        let icon_el = row.find('.downloads-card__state')
        let bar_el  = row.find('.downloads-card__bar')
        let setVisual = (paused) => {
            if(icon_el.length){
                icon_el.removeClass('downloads-card__state--play downloads-card__state--pause')
                icon_el.addClass(paused ? 'downloads-card__state--play' : 'downloads-card__state--pause')
                icon_el.find('use').attr('xlink:href', paused ? '#sprite-play' : '#sprite-pause')
            }
            bar_el.toggleClass('downloads-card__bar--paused', paused)
        }
        setVisual(new_paused)

        let revert = () => setVisual(was_paused)

        let on_done = (err) => {
            Controller.toggle(enabled)
            if(err){
                revert()
                Noty.show(Lang.translate('downloads_toggle_error') + ': ' + err)
            }
            else{
                Noty.show(was_paused ? Lang.translate('downloads_resumed') : Lang.translate('downloads_paused'))
            }
        }

        if(ctrl.mode === 'torrent'){
            qbit_set_torrent_state(ctrl.hash, was_paused ? 'start' : 'stop', on_done)
        }
        else if(ctrl.mode === 'file'){
            // priority 0 = пауза, 1 = Normal (возобновить)
            let prio = was_paused ? 1 : 0
            qbit_set_file_priority(ctrl.hash, ctrl.file_index, prio, on_done)
        }
    }

    function performDelete(entry, rel_path, m, row, enabled, onReload){
        let is_dir = entry.type === 'directory'
        Loading.start()

        let on_ok = () => {
            Loading.stop()
            Noty.show(Lang.translate('downloads_deleted'))
            // Инкрементально: убираем ТОЛЬКО удалённую карточку/строку. Без полного
            // self.load()/render() — иначе вся страница (или модалка) перерисовывается
            // со спиннером и закрывает открытое меню на соседней карточке. Прогресс
            // остальных карточек живёт через SSE (refreshOverlays/modalRefresh).
            try{ row.remove() }catch(e){}
            Controller.toggle(enabled)
        }

        let on_err = (err) => {
            Loading.stop()
            Noty.show(Lang.translate('downloads_delete_error') + ': ' + err)
            Controller.toggle(enabled)
        }

        // Удаление ОДНОЙ серии: строку НЕ убираем — серия остаётся в торренте и всё
        // равно вернётся в списке при переоткрытии, прятать незачем. Достаточно
        // обнулить её прогресс-бар (данные реально удалены бэком). Живой refresh
        // (modalRefresh/refreshOverlays) подтвердит 0% и поддержит дальше.
        let on_ok_episode = () => {
            Loading.stop()
            Noty.show(Lang.translate('downloads_deleted'))
            try{
                row.find('.downloads-card__bar i').css('width', '0%')
                row.find('.downloads-card__rowpct, .downloads-card__pct').text('0%')
                row.find('.downloads-card__state').remove()   // была иконка «качается» — больше нет
            }catch(e){}
            Controller.toggle(enabled)
        }

        if(m && m.kind === 'parent_of_target'){
            // ⚠️ ОДНА СЕРИЯ из многофайлового торрента (сезон). НЕЛЬЗЯ удалять весь
            // торрент (был баг: удалял весь сезон)! Удаляем КОНСИСТЕНТНО через бэк
            // (qbit_delete_file): priority 0 + чистка диска + СБРОС готовности кусков.
            // Раньше тут было qbit_set_file_priority(0) + webdav_delete — файл стирался
            // с диска, но движок продолжал считать его куски готовыми → серия
            // возвращалась с тем же % и игралась битьём (репорт владельца). Торрент и
            // остальные серии остаются.
            qbit_get_files(m.torrent.hash, (err, files) => {
                let f = (!err && files) ? match_file_in_torrent(rel_path, m.torrent, files) : null
                if(f && typeof f.index === 'number') qbit_delete_file(m.torrent.hash, f.index, e => e ? on_err(e) : on_ok_episode())
                else webdav_delete(rel_path, false, on_ok_episode, on_err)   // индекс не найден — хотя бы стираем файл с диска
            }, true)
        }
        else if(m){
            // Цель = ВЕСЬ торрент: одиночный файл-торрент ('exact') или папка,
            // содержащая торрент ('child_of_target'). Тут удаление торрента верно.
            // Заодно чистим meta (TMDB↔hash), чтобы library-lookup не считал
            // удалённое «скачанным» (раньше meta оставалась навсегда).
            qbit_delete(m.torrent.hash, () => {
                DownloadsMeta.del(m.torrent.hash)
                if(m.kind === 'child_of_target') webdav_delete(rel_path, true, on_ok, on_ok)
                else on_ok()
            }, on_err)
        }
        else{
            webdav_delete(rel_path, is_dir, on_ok, on_err)
        }
    }

    self.start = function(){
        Controller.add('content', {
            link: self,
            toggle: () => {
                Controller.collectionSet(scroll.render())
                Controller.collectionFocus(last || false, scroll.render())
            },
            up:    () => { if(Navigator.canmove('up'))    Navigator.move('up');    else Controller.toggle('head') },
            down:  () => { if(Navigator.canmove('down'))  Navigator.move('down') },
            left:  () => { if(Navigator.canmove('left'))  Navigator.move('left');  else Controller.toggle('menu') },
            right: () => { if(Navigator.canmove('right')) Navigator.move('right') },
            back:  () => Activity.backward()
        })

        Controller.toggle('content')

        // Живое обновление прогресса/состояния — пока страница активна.
        startRefresh()
    }

    // pause/resume вызываются Palinka при уходе/возврате активности — не поллим
    // в фоне (когда сверху другая страница/модалка).
    self.pause   = () => { stopRefresh(); stopPendingPoll() }
    self.resume  = () => {
        startRefresh()
        // Возобновляем poll заглушек, если они ещё активны (в корне).
        if(path === '/' && DownloadsPending.active().length) startPendingPoll()
    }
    self.stop    = () => {}
    self.render  = () => html
    self.destroy = () => {
        stopRefresh()
        stopPendingPoll()
        scroll.destroy()
        html.remove()
    }
}

export default component

// Переиспользование в строке «Загрузки» на главной (downloads_row.js): модульные
// хелперы состояния/бейджей + подписка на тот же SSE. Только для чтения/рендера —
// УПРАВЛЕНИЕ (пауза/удаление) остаётся на странице загрузок.
export {
    qbit_base, qbit_get_torrents, qbit_set_active, files_url,
    card_info, badgeHtml, progressLabel, parseTitle, lookupPoster,
    sse_alive, sse_connect, sseSubscribe, sseUnsubscribe,
    openSeasonModal, normalize_qbit_path, VIDEO_RE
}
