import Storage from '../core/storage/storage'
import Utils from '../utils/utils'
import fetchTO from '../utils/fetch_to'

/**
 * Кросс-девайс синхронизация клиентского состояния (P4) через PalinkaCore
 * `/api/v1/state` (отдельный bbolt-бакет, НЕ /history). Домены: `timeline`
 * (прогресс просмотра, file_view) и `favorite` (закладки + «продолжить»).
 *
 * Принципы (железные правила P4):
 *  - БЭКАП локального блоба ПЕРЕД первой заливкой/мержем (без потери данных).
 *  - МЕРЖ при гидрации (union закладок / макс-прогресс по серии) — не теряем ни
 *    локальное, ни серверное. После мержа — заливаем union на сервер (чтобы у
 *    сервера были локальные-онли записи этого устройства).
 *  - ФОЛЛБЭК: сервер недоступен / флаг выкл → чистый локальный режим, как раньше.
 *  - Фича-флаг `torr_state_sync` (по умолчанию ВКЛ; '0' = выкл).
 */

// Promise.race-таймаут (AbortController нет на старом WebKit) — как watched_history.


// Базовый адрес PalinkaCore (единый origin/lc, как у стрима/истории).
function base(){
    return Utils.checkEmptyUrl(Storage.field('torrserver_url') || '').replace(/\/+$/, '')
}

function enabled(){
    return Storage.field('torr_state_sync') !== '0'
}

// Одноразовый бэкап локального блоба перед первым мержем (для восстановления).
function backupOnce(key, blob){
    let flag = 'state_backup_' + key
    if(Storage.field(flag) === '1') return
    try{ Storage.set('state_backup_' + key + '_data', blob) }catch(e){}
    Storage.set(flag, '1')
}

/**
 * Гидрация одного домена: тянет серверный блоб, мержит с локальным, пишет
 * результат локально И заливает union обратно на сервер. Всё опционально и
 * безопасно: ошибка/недоступность → done(local) без изменений.
 *
 * @param {string} key — 'timeline' | 'favorite'
 * @param {{ localGet:function():object, merge:function(server,local):object,
 *           localSet:function(merged):void }} opts
 * @param {function(object)} [done] — вызывается с актуальным (мерженным) блобом
 */
function hydrate(key, opts, done){
    let local = opts.localGet() || {}

    if(!enabled()){ if(done) done(local); return }
    let b = base()
    if(!b){ if(done) done(local); return }

    fetchTO(b + '/api/v1/state/' + encodeURIComponent(key), undefined, 8000).then((res) => {
        if(res.status === 404) return null            // на сервере пусто
        if(!res.ok) throw new Error('http_' + res.status)
        return res.json()
    }).then((server) => {
        backupOnce(key, local)                        // бэкап ДО записи мержа
        let merged = (server && typeof server === 'object') ? opts.merge(server, local) : local
        opts.localSet(merged)
        // Заливаем union обратно: сервер получает локальные-онли записи устройства.
        put(key, merged)
        // done получает merged + pre-merge local — вызывающий сам решает, надо ли
        // перерисовывать UI (только если мерж реально что-то ДОБАВИЛ с сервера),
        // чтобы гидрация не вызывала лишний refresh Главной (мигание при старте).
        if(done) done(merged, local)
    }).catch(() => {
        if(done) done(local, local)                   // фоллбэк — локальный режим, без изменений
    })
}

// Немедленная заливка (используется hydrate после мержа).
// Ошибки НЕ молчат (раньше — пустой catch): синк продолжает работать локально,
// но в консоли видно, что запись не дошла и почему (тайм-аут, 413 при лимите
// 4МБ и т.п.) — иначе рассинхрон девайсов недиагностируем.
function put(key, blob){
    let b = base()
    if(!enabled() || !b) return
    fetchTO(b + '/api/v1/state/' + encodeURIComponent(key), {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(blob)
    }, 8000).then((res) => {
        if(res && !res.ok) console.warn('StateSync', 'PUT /state/' + key + ' → HTTP ' + res.status + ' (запись не сохранена на сервере)')
    }).catch((e) => {
        console.warn('StateSync', 'PUT /state/' + key + ' не дошёл:', (e && e.message) || e)
    })
}

// Дебаунс-заливка по домену (частые update прогресса → не чаще раза в `ms`).
// pending хранит ПОСЛЕДНИЙ getBlob по ключу — чтобы flush() мог залить
// незавершённый дебаунс немедленно (закрытие плеера / сворачивание приложения).
let timers = {}
let pending = {}
function push(key, getBlob, ms){
    if(!enabled() || !base()) return
    pending[key] = getBlob
    if(timers[key]) clearTimeout(timers[key])
    timers[key] = setTimeout(() => {
        timers[key] = null
        let g = pending[key]; pending[key] = null
        if(g){ let blob = g(); if(blob) put(key, blob) }
    }, ms || 5000)
}

// Залить отложенный push НЕМЕДЛЕННО (не ждать дебаунс). Нужно на закрытии плеера
// (позиция должна уехать сразу) и при сворачивании/закрытии приложения — иначе
// короткий просмотр+закрытие < дебаунса терял PUT (репорт: айфон→макбук).
function flush(key){
    if(timers[key]){ clearTimeout(timers[key]); timers[key] = null }
    let g = pending[key]; pending[key] = null
    if(g){ let blob = g(); if(blob) put(key, blob) }
}
function flushAll(){ for(let k in pending) if(pending[k]) flush(k) }

// Глобальные хуки: сворачивание приложения (мобилка) / закрытие вкладки —
// дозаливаем отложенное, пока контекст жив. Регистрируется один раз при импорте.
if(typeof document !== 'undefined' && document.addEventListener){
    document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden') flushAll() })
    window.addEventListener('pagehide', flushAll)
}

export default { hydrate, push, put, flush, flushAll, enabled }
