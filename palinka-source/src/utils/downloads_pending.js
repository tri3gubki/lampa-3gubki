/**
 * Pending-загрузки для мгновенной карточки-заглушки «Подготовка…» на странице
 * Загрузок. При нажатии «Скачать» раздача пишется сюда (localStorage); страница
 * Загрузок рисует по ней плейсхолдер СРАЗУ — ещё до того как бэкенд скачает
 * метаданные и создаст файл на диске. Плейсхолдер сменяется реальной карточкой,
 * когда файл появляется (downloads.js сверяет hash и убирает запись).
 *
 * localStorage (а не серверная meta): это чисто UI-состояние «вот-вот появится»,
 * локальное и эфемерное (TTL), серверу знать о нём не нужно.
 */

const KEY = 'downloads_pending'
const TTL = 5 * 60 * 1000 // 5 мин — страховка, если файл так и не появился (ошибка/отмена)

function read(){
    try{
        let raw = localStorage.getItem(KEY)
        let arr = raw ? JSON.parse(raw) : []
        return Array.isArray(arr) ? arr : []
    }catch(e){ return [] }
}

function write(arr){
    try{ localStorage.setItem(KEY, JSON.stringify(arr)) }catch(e){}
}

/**
 * Запомнить pending-загрузку. entry: {hash, title, poster, poster_path, year, season_title}.
 * hash обязателен (по нему сверяем появление реального файла). Дубли по hash схлопываем.
 */
function add(entry){
    if(!entry || !entry.hash) return
    let hash = String(entry.hash).toLowerCase()
    let arr = read().filter(e => e.hash !== hash)
    arr.push({
        hash,
        title:        entry.title || '',
        poster:       entry.poster || '',
        poster_path:  entry.poster_path || '',
        year:         entry.year || '',
        season_title: entry.season_title || '',
        ts:           Date.now()
    })
    write(arr)
}

/** Активные (не протухшие по TTL) pending-записи. Заодно чистит протухшие. */
function active(){
    let now = Date.now()
    let arr = read()
    let live = arr.filter(e => e.ts && (now - e.ts) < TTL)
    if(live.length !== arr.length) write(live)
    return live
}

/** Убрать записи по списку hash (когда реальный файл появился). */
function remove(hashes){
    if(!hashes || !hashes.length) return
    let drop = {}
    hashes.forEach(h => { drop[String(h).toLowerCase()] = true })
    write(read().filter(e => !drop[e.hash]))
}

export default { add, active, remove }
