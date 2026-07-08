import Storage from '../core/storage/storage'
import Lang from '../core/lang'
import Noty from './noty'
import Subscribe from '../utils/subscribe'
import fetchTO from '../utils/fetch_to'

let listener = Subscribe()

// Адрес qBit-эмуляции (qbittorrent_url → <origin>/lc) задаёт app.js. Отдельной
// секции настроек больше нет — всё работает из коробки через единый origin.

// Старые WebKit (Apple TV / webOS) не имеют AbortController, поэтому используем
// Promise.race-таймаут: реальный network-запрос продолжится в фоне, но UI/промис
// разрешится по таймауту. Для наших коротких idempotent-вызовов это приемлемо.


/**
 * Конфигурация настроек. Логин/пароль не используются — qBit должен быть
 * настроен на bypass auth для локальной сети (Web UI → Authentication →
 * "Bypass authentication for clients in whitelisted IP subnets").
 */
function config(){
    let url = (Storage.field('qbittorrent_url') || '').trim()

    return {
        url: url.replace(/\/+$/, '')
    }
}

/**
 * Сконфигурирован ли клиент (минимум — задан URL).
 */
function configured(){
    return !!config().url
}

/**
 * Пометить файл активным (голова последовательной загрузки) + снять паузу.
 * Зовём ПЕРЕД воспроизведением серии/фильма: при игре уже скачанного куска
 * через /files бэкенд сам не возобновил бы загрузку (W7). Best-effort, тихо.
 * @param {string} hash infohash раздачи
 * @param {number} index индекс файла в раздаче
 * @returns {Promise<void>}
 */
function active(hash, index){
    let cfg = config()
    if(!cfg.url || !hash) return Promise.resolve()
    let body = new URLSearchParams()
    body.set('hash', hash)
    body.set('id', String(index || 0))
    return fetchTO(cfg.url + '/api/v2/torrents/active', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    }, 8000).then(()=>{}).catch(()=>{})
}

/**
 * Список файлов раздачи (как только движок получил метаданные).
 * Используется qbit-путём «Смотреть» (W6.1): после add поллим files до
 * непустого списка, дальше играем выбранный файл догоняющим стримом.
 * @returns {Promise<Array>} [{index, name, size, progress, priority}]
 */
function files(hash){
    let cfg = config()
    if(!cfg.url) return Promise.reject(new Error('no_url'))
    return fetchTO(cfg.url + '/api/v2/torrents/files?hash=' + encodeURIComponent(hash), undefined, 8000)
        .then((res) => {
            if(!res.ok) throw new Error('http_' + res.status)
            return res.json()
        })
        .then((arr) => {
            if(!Array.isArray(arr)) return []
            arr.forEach((f, i) => { if(typeof f.index !== 'number') f.index = i })
            return arr
        })
}

/**
 * Список раздач qBit (как на странице «Загрузки»). Нужен «Смотреть», чтобы
 * ПЕРЕИСПОЛЬЗОВАТЬ уже добавленную раздачу того же контента (не плодить дубли —
 * репорт: один сезон добавлялся несколько раз разными хэшами). Тихо, best-effort.
 * @returns {Promise<Array>} [{hash, name, category, state, progress, ...}]
 */
function list(){
    let cfg = config()
    if(!cfg.url) return Promise.resolve([])
    return fetchTO(cfg.url + '/api/v2/torrents/info', undefined, 8000)
        .then((res) => res.ok ? res.json() : [])
        .then((arr) => Array.isArray(arr) ? arr : [])
        .catch(() => [])
}

/**
 * Удалить раздачу (с файлами). Тихо, best-effort. Используется авто-уборкой
 * кэш-раздачи «Смотреть»: добавили ради списка серий, зритель ничего не включил
 * и закрыл — удаляем, чтобы не оставлять следов в «Загрузках».
 * @returns {Promise<void>}
 */
function remove(hash){
    let cfg = config()
    if(!cfg.url || !hash) return Promise.resolve()
    let body = new URLSearchParams()
    body.set('hashes', hash)
    body.set('deleteFiles', 'true')
    return fetchTO(cfg.url + '/api/v2/torrents/delete', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: body.toString()
    }, 15000).then(() => {}).catch(() => {})
}

/**
 * Добавить торрент. magnet: либо http(s)://*.torrent.
 * Авторизация ожидается отключённой в qBit для локальной сети.
 * @returns {Promise<void>}
 */
/**
 * Отправить body в qBit /api/v2/torrents/add. body — готовый FormData.
 */
function postAdd(cfg, body, category){
    // Категория делит раздачи на «кэш» (online — «Смотреть», авто-удаление 2 дня)
    // и «навсегда» (download — «Скачать», бейдж «Сохранено», не удаляется).
    if(category) body.append('category', category)
    return fetchTO(cfg.url + '/api/v2/torrents/add', {method: 'POST', body}, 15000)
        .then((res) => {
            if(!res.ok) throw new Error('http_' + res.status)
            return res.text()
        })
        .then((text) => {
            if(typeof text === 'string' && text.trim().toLowerCase() === 'fails.'){
                throw new Error('add_failed')
            }
        })
}

/**
 * Добавить торрент. magnet: либо http(s)://*.torrent.
 * Для HTTP-ссылки: сначала пытаемся fetch'нуть из браузера (Palinka имеет
 * сетевой доступ к Prowlarr/Jackett), полученный .torrent блоб шлём в
 * qBit как multipart-file. Это обходит ситуацию когда qBit-контейнер
 * не может достучаться до индексера напрямую (разные docker-сети).
 */
function add(magnetOrUrl, opts = {}){
    let cfg = config()

    if(!cfg.url) return Promise.reject(new Error('no_url'))
    if(!magnetOrUrl) return Promise.reject(new Error('no_url'))

    let isMagnet = /^magnet:/i.test(magnetOrUrl)

    if(isMagnet){
        let body = new FormData()
        body.append('urls', magnetOrUrl)
        return postAdd(cfg, body, opts.category)
    }

    // HTTP-link: тянем .torrent через браузер, потом шлём в qBit как файл.
    // Если индексер вернул magnet (Content-Type text/...), достаём из тела.
    return fetchTO(magnetOrUrl, undefined, 15000).then((res) => {
        if(!res.ok) throw new Error('fetch_torrent_http_' + res.status)
        let ct = (res.headers.get('content-type') || '').toLowerCase()
        return res.blob().then(blob => ({blob, ct}))
    }).then(({blob, ct}) => {
        let body = new FormData()

        // Иногда индексер отдаёт magnet текстом (Content-Type text/plain),
        // а не .torrent файл. Распознаём и шлём как urls.
        if(ct.startsWith('text/') || ct.includes('json')){
            return blob.text().then(text => {
                let trimmed = text.trim()
                if(/^magnet:/i.test(trimmed)){
                    body.append('urls', trimmed)
                    return postAdd(cfg, body, opts.category)
                }
                throw new Error('unexpected_response')
            })
        }

        // .torrent файл — отправляем как multipart-file.
        let filename = (opts.title || 'torrent') + '.torrent'
        body.append('torrents', blob, filename)
        return postAdd(cfg, body, opts.category)
    })
}

/**
 * Кнопка «Проверка» в настройках — дёргает /api/v2/app/version.
 */
function test(){
    let cfg = config()

    if(!cfg.url){
        Noty.show(Lang.translate('qbittorrent_no_url'))
        return
    }

    Noty.show(Lang.translate('qbittorrent_testing'))

    fetchTO(cfg.url + '/api/v2/app/version', undefined, 8000).then((res) => {
        if(!res.ok) throw new Error('http_' + res.status)
        return res.text()
    }).then((version) => {
        Noty.show(Lang.translate('qbittorrent_test_ok') + (version ? ' v' + version.trim() : ''))
    }).catch((err) => {
        Noty.show(Lang.translate('qbittorrent_test_fail') + (err && err.message ? ' (' + err.message + ')' : ''))
    })
}

/**
 * Отправить торрент с UI-нотификацией.
 * Возвращает promise (reject при неуспехе) — вызывающий по ошибке убирает
 * pending-заглушку «Подготовка…» со страницы Загрузок (иначе висела до TTL 5 мин).
 * Нотификации показываются здесь; reject — только сигнал для очистки.
 */
function send(magnetOrUrl, opts = {}){
    Noty.show(Lang.translate('qbittorrent_sending'))

    return add(magnetOrUrl, opts).then(() => {
        Noty.show(Lang.translate('qbittorrent_sent'))
        listener.send('sent', {url: magnetOrUrl, opts})
    }).catch((err) => {
        let msg = Lang.translate('qbittorrent_error')
        if(err && err.message) msg += ' (' + err.message + ')'
        Noty.show(msg)
        throw err
    })
}

export default {
    listener,
    configured,
    add,
    send,
    files,
    active,
    list,
    remove,
    test
}
