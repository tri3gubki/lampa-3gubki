import Storage from '../../storage/storage'

/**
 * Local-first: «есть ли этот фильм/сезон уже скачанным локально?».
 * Спрашивает PalinkaCore (GET /api/v1/library/lookup) ДО поиска торрентов — если
 * скачано, «Смотреть» играет с диска, не запуская поиск. См. LOCAL-PLAYBACK-PLAN.md.
 *
 * Бэкенд делает join meta(TMDB↔infohash)+torrents+движок и отдаёт:
 *   { available, hash, name, progress, complete, file_index, files:[{index,name,path,length}] }
 */

function base(){
    return (Storage.field('qbittorrent_url') || '').replace(/\/+$/, '')
}

/**
 * @param {object} card  — TMDB-карточка (нужен card.id)
 * @param {string} type  — 'movie' | 'tv'
 * @param {number|null} season — номер сезона (для tv)
 * @param {function} done — done(result|null); null = не настроено / не скачано / ошибка
 */
function lookup(card, type, season, done){
    let b = base()
    if(!b || !card || !card.id){ return done(null) }

    let url = b + '/api/v1/library/lookup?id=' + encodeURIComponent(card.id) + '&type=' + encodeURIComponent(type)
    if(type === 'tv') url += '&season=' + encodeURIComponent(season != null ? season : '')

    // Таймаут-страховка: если сервер медленный/недоступен, не подвешиваем кнопку
    // «Смотреть» — через 4с считаем «не скачано» и идём в обычный поиск.
    let settled = false
    let finish = (res) => { if(settled) return; settled = true; clearTimeout(timer); done(res) }
    let timer = setTimeout(() => finish(null), 4000)

    fetch(url, {headers: {'Accept': 'application/json'}})
        .then(r => r.ok ? r.json() : null)
        .then(j => finish(j && j.available ? j : null))
        .catch(() => finish(null))
}

/**
 * Play-URL для локального файла из ответа lookup.
 *  - complete → прямой файл с диска (/files, с расширением — как в Загрузках).
 *  - недокачано → /api/v1/stream/{hash}?index= (движок ждёт куски, играбельно <100%).
 * @param {object} result — ответ lookup
 * @param {object} file   — элемент result.files
 */
function playUrl(result, file){
    let b = base()

    // Внешняя рус-озвучка ОТДЕЛЬНЫМИ файлами (ext_audio помечен по списку файлов
    // раздачи) → играем через серверную HLS-склейку (/hls): сервер подмешивает
    // рус-дорожку к видео в единый поток, плеер даёт выбор дорожки (рус по
    // умолчанию). Работает и на догоняющей загрузке. index 0-based (как в движке),
    // в отличие от /stream (там 1-based). Без &preload — готовность держит /hls сам.
    if(file && file.ext_audio){
        let i = (file.index != null) ? file.index : (result.file_index || 0)
        return b + '/hls/' + result.hash + '/' + i + '/master.m3u8'
    }

    // Файл ПОЛНОСТЬЮ скачан → ПРЯМАЯ ссылка /files/<путь> (как страница Загрузок):
    // мгновенный старт + правильное имя в плеере (в URL есть имя файла .mkv).
    // ЧАСТИЧНО скачанный (on_disk, но complete=false) обязан идти ПОТОКОМ:
    // /files читает нескачанную область нулями — перемотка туда зависала без
    // докачки. complete отсутствует (старый бэк) → старое поведение по on_disk.
    let whole = file && file.on_disk && (file.complete !== false)
    if(whole && file.path){
        let enc = String(file.path).split('/').map(s => s ? encodeURIComponent(s) : '').join('/')
        if(enc.charAt(0) !== '/') enc = '/' + enc
        return b + '/files' + enc
    }

    // Недокачан → поток /stream/<имя>?link= : докачает + дождётся куска. Имя
    // файла в URL → правильное название + быстрый старт (плеер не прощупывает
    // формат), без хэша. Суффикс — как у torserver.stream(): при включённой
    // предзагрузке отдаём &preload, чтобы сработал буферизационный гейт
    // (Torrent.preload) ДО открытия плеера.
    // index у lookup 0-based (позиция в файлах движка), а TS-эндпоинт ждёт
    // 1-BASED (TSPlay делает index--) — без +1 играл бы ПРЕДЫДУЩИЙ файл.
    let idx  = file ? file.index : result.file_index
    let name = (file && file.name) || result.name || 'video'
    return b + '/stream/' + encodeURIComponent(name) + '?link=' + result.hash + '&index=' + ((idx || 0) + 1)
         + '&' + (Storage.field('torrserver_preload') ? 'preload' : 'play')
}

export default { lookup, playUrl, base }
