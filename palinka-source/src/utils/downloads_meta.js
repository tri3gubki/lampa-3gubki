// Связь скачанного торрента (infohash) ↔ TMDB-карточка, с которой пользователь
// запустил скачивание. Имя папки на диске часто не парсится в TMDB надёжно
// (русские релизы вида «Пацаны (5 сезон…) / The Boys / …»), поэтому запоминаем
// метаданные ЯВНО при отправке в qBittorrent и используем их на странице
// «Загрузки» (обложка, название, сезон). Парсинг имени остаётся фоллбэком.
//
// Хранилище ДВУХУРОВНЕВОЕ:
//   1) Сервер (PalinkaCore, bbolt): GET/PUT /api/v1/downloads/meta — общий для
//      всех устройств в сети. Главный источник: телевизор (где смотрят) видит
//      обложки, даже если скачивали с ПК.
//   2) localStorage (этот браузер): быстрый кэш + фоллбэк, когда сервер
//      недоступен. При гидрации локальные записи, которых нет на сервере,
//      до-заливаются на сервер (миграция старых данных).
//
// Ключ = infohash (40-hex, lowercase). Значение:
//   { type:'movie'|'tv', id, title, poster, poster_path, year, season?, ... }

import Storage from '../core/storage/storage'

const KEY = 'downloads_meta_v1'
const MAX = 300

// Серверная карта {hash → meta}. null = ещё не гидрировали.
let _server = null

function base(){
    return (Storage.field('qbittorrent_url') || '').replace(/\/+$/, '')
}

function load(){
    try{ return JSON.parse(window.localStorage.getItem(KEY)) || {} }
    catch(e){ return {} }
}

function save(map){
    try{ window.localStorage.setItem(KEY, JSON.stringify(map)) }
    catch(e){}
}

/**
 * Достать infohash раздачи: из прямых полей (InfoHash/hash) либо из magnet.
 * @returns {string} 40-hex lowercase, либо '' если не нашли.
 */
function infohash(item){
    if(!item) return ''
    let direct = item.infoHash || item.InfoHash || item.hash
    if(direct && /^[a-f0-9]{40}$/i.test(direct)) return String(direct).toLowerCase()
    let magnet = item.MagnetUri || item.magnet || ''
    let m = /btih:([a-f0-9]{40})/i.exec(magnet)
    return m ? m[1].toLowerCase() : ''
}

/** Залить одну запись на сервер (best-effort; ошибки видны в консоли —
 *  иначе «другой телевизор не видит обложку» недиагностируем). */
function pushServer(hash, meta){
    let b = base()
    if(!b || !hash || !meta) return
    fetch(b + '/api/v1/downloads/meta/' + encodeURIComponent(hash), {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(meta)
    }).then((res) => {
        if(res && !res.ok) console.warn('DownloadsMeta', 'PUT meta → HTTP ' + res.status + ' (мета не сохранена на сервере)')
    }).catch((e) => {
        console.warn('DownloadsMeta', 'PUT meta не дошёл:', (e && e.message) || e)
    })
}

/**
 * Загрузить серверную карту meta (один раз за сессию хватает — кэшируется в
 * _server). Колбэк done вызывается всегда. Локальные записи, которых нет на
 * сервере, заодно до-заливаются туда (чтобы другие устройства их увидели).
 */
function hydrate(done){
    let b = base()
    if(!b){ if(!_server) _server = {}; if(done) done(); return }

    fetch(b + '/api/v1/downloads/meta')
        .then(r => r.ok ? r.json() : {})
        .then(map => {
            _server = map || {}
            let local = load()
            Object.keys(local).forEach(h => {
                if(!_server[h]){
                    _server[h] = local[h]
                    pushServer(h, local[h])
                }
            })
        })
        .catch(() => { if(!_server) _server = {} })
        .then(() => { if(done) done() })
}

/** Сохранить метаданные раздачи по infohash (локально + на сервер). */
function set(hash, meta){
    if(!hash || !meta) return
    let h = String(hash).toLowerCase()

    // localStorage — быстрый кэш.
    let all = load()
    all[h] = Object.assign({}, meta, {ts: Date.now()})
    let keys = Object.keys(all)
    if(keys.length > MAX){
        keys.sort((a, b) => (all[a].ts || 0) - (all[b].ts || 0))
            .slice(0, keys.length - MAX)
            .forEach(k => delete all[k])
    }
    save(all)

    // Сервер — общий для всех устройств.
    if(_server) _server[h] = meta
    pushServer(h, meta)
}

/** Получить метаданные по infohash (сервер приоритетнее localStorage). */
function get(hash){
    if(!hash) return null
    let h = String(hash).toLowerCase()
    if(_server && _server[h]) return _server[h]
    return load()[h] || null
}

/** Удалить метаданные по infohash (локально + на сервере). Зовётся при удалении
 *  торрента, чтобы meta не накапливалась (раньше записи удалённых раздач оставались
 *  и засоряли library-lookup). */
function del(hash){
    if(!hash) return
    let h = String(hash).toLowerCase()

    let all = load()
    if(all[h]){ delete all[h]; save(all) }
    if(_server) delete _server[h]

    let b = base()
    if(b) fetch(b + '/api/v1/downloads/meta/' + encodeURIComponent(h), {method: 'DELETE'}).catch(() => {})
}

export default {
    set,
    get,
    del,
    infohash,
    hydrate
}
