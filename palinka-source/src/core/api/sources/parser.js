import Storage from '../../storage/storage'
import Utils from '../../../utils/utils'
import Reguest from '../../../utils/reguest'
import Lang from '../../lang'

let network = new Reguest()

function viewed(hash){
    let view = Storage.cache('torrents_view', 5000, [])

    return view.indexOf(hash) > -1
}

/**
 * Поиск раздач. Источник — PalinkaCore (/api/v1/search), адрес из настроек.
 * PalinkaCore сам агрегирует и нормализует выдачу всех индексеров, поэтому
 * клиентский API-ключ больше не нужен — источники настраиваются на сервере.
 */
function get(params = {}, oncomplite, onerror){
    let base = Utils.checkEmptyUrl(Storage.field('prowlarr_url') || '')

    if(!base){
        onerror(Lang.translate('torrent_parser_set_link') + ': PalinkaCore')
        return
    }

    search(params, base, 0, oncomplite, onerror)
}

function search(params = {}, base_url, source_rank, oncomplite, onerror){
    let q = []

    q.push({name: 'query', value: params.search})

    if(!params.from_search){
        const isSerial = !!(params.movie.original_name)
        const genres = Array.isArray(params.movie.genres) ? params.movie.genres : []
        // Анимация/аниме (TMDB жанр 16 или японский оригинал) лежит на трекере в
        // ОТДЕЛЬНЫХ категориях → не ограничиваем выдачу категорией сериалов/фильмов.
        const isAnim = params.movie.original_language == 'ja' ||
                       genres.some(g => g && (g.id === 16 || g === 16))
        const categories = []

        if(params.movie.number_of_seasons > 0) categories.push('5000')
        if(params.movie.original_language == 'ja') categories.push('5070')

        if(categories.length) q.push({name: 'categories', value: categories.join(',')})

        q.push({name: 'type', value: isSerial ? 'tvsearch' : 'search'})
        if(isAnim) q.push({name: 'anim', value: '1'})
    }

    // ВАЖНО: не использовать Utils.buildUrl — он срезает путь (оставляет только
    // scheme://host:port), а адрес бэкенда содержит префикс /lc (nginx-фасад).
    // Склеиваем вручную, сохраняя полный base_url.
    let qs = q.map((p) => encodeURIComponent(p.name) + '=' + encodeURIComponent(p.value)).join('&')
    let u = base_url.replace(/\/+$/, '') + '/api/v1/search' + (qs ? '?' + qs : '')

    // PalinkaCore — тяжёлый агрегатор (несколько трекеров + по-строчный резолв
    // магнитов/битрейта). RuTracker иногда отвечает ~20с — дефолтный парсер-
    // таймаут Palinka (15с) обрывает запрос → «Парсер не отвечает» (хотя бэкенд ещё
    // работает). Держим пол 45с (бэкенд сам ограничен 60с/пер-сорс 30с). Если
    // пользователь выставил БОЛЬШЕ — уважаем его значение.
    let parseTimeout = parseInt(Storage.field('parse_timeout'), 10) || 0
    network.timeout(1000 * Math.max(45, parseTimeout))

    network.native(u,(json)=>{
        if(json && Array.isArray(json.results)){
            let checked_at = Date.now()

            // Все источники упали и результатов нет → это ОШИБКА СВЯЗИ, а не
            // «по запросу пусто». Раньше инфа sources выбрасывалась, фронт
            // считал пустоту успехом и кэшировал «Торренты не найдены» на
            // 10 мин (репорт владельца 2026-07-02).
            let src = Array.isArray(json.sources) ? json.sources : []
            let all_failed = !json.results.length && src.length > 0 && src.every((x) => x && x.error)

            oncomplite({
                AllFailed: all_failed,
                Results: json.results.map((e) => {
                    const hash      = Utils.hash(e.title)
                    const timeValue = Utils.strToTime(e.publish_date || '')

                    return {
                        Title:       e.title,
                        Tracker:     e.indexer,
                        // Все трекеры с этим релизом (kinozal зеркалит rutracker-
                        // торренты тем же хэшем; дедуп бэка слил копии) — для
                        // вкладок трекеров в окне раздач (release_list.js).
                        Trackers:    Array.isArray(e.indexers) && e.indexers.length ? e.indexers : (e.indexer ? [e.indexer] : []),
                        Size:        e.size_bytes,
                        PublishDate: timeValue,
                        PublisTime:  timeValue,
                        Seeders:     parseInt(e.seeders) || 0,
                        Peers:       parseInt(e.leechers) || 0,
                        MagnetUri:   e.magnet,
                        VideoBitrate: parseInt(e.video_bitrate_kbps) || 0,  // точный битрейт (kbps) с MediaInfo
                        TorStatus:   parseInt(e.tor_status) || 0,           // статус модерации RuTracker (2/10 = проверено; 0 = неизвестно)
                        viewed:      viewed(hash),
                        checked_at,
                        source_rank,
                        hash
                    }
                })
            })
        }
        else onerror(Lang.translate('torrent_parser_request_error') + ' (' + JSON.stringify(json) + ')')
    },()=>{
        onerror(Lang.translate('torrent_parser_no_responce') + ' (' + base_url + ')')
    })
}

function clear(){
    network.clear()
}

export default {
    get,
    clear
}
