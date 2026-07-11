import Template from './template'
import Storage from '../core/storage/storage'
import Utils from '../utils/utils'
import Lang from '../core/lang'
import Arrays from '../utils/arrays'
import fetchTO from '../utils/fetch_to'

// Гидрация серверной истории в локальный кэш online_watched_last выполняется
// один раз за сессию. До неё get() отдаёт локальный кэш (для офлайна/скорости),
// после — кэш совпадает с сервером, поэтому история едина на всех устройствах.
let hydrated = false

// Promise.race-таймаут (AbortController отсутствует на старом WebKit).


/**
 * Базовый адрес PalinkaCore (тот же, что у TorrServer-стрима — единый origin/lc).
 */
function base(){
    return Utils.checkEmptyUrl(Storage.field('torrserver_url') || '').replace(/\/+$/, '')
}

/**
 * Подтянуть всю историю с сервера в локальный кэш. Безопасно при недоступности
 * сервера — просто оставляет текущий локальный кэш. Мутации идут через fetch,
 * как в downloads.js/qbittorrent.js (фасад — тот же origin, без CORS).
 */
function hydrate(done){
    if(hydrated){ if(done) done(); return }

    let b = base()
    if(!b){ hydrated = true; if(done) done(); return }

    // Set hydrated=true ПЕРЕД fetch, не в .then/.catch.
    // Раньше: два почти-одновременных hydrate() (например при mount-времени
    // нескольких виджетов) видят hydrated=false и оба стартуют request -
    // дубль network call, race на Storage.set. Coalesce'им в один.
    hydrated = true

    fetchTO(b + '/api/v1/history', undefined, 8000).then((res) => {
        if(!res.ok) throw new Error('http_' + res.status)
        return res.json()
    }).then((server) => {
        if(server && typeof server === 'object'){
            let local = Storage.cache('online_watched_last', 5000, {})
            // Сервер — источник правды; локальные ключи, которых нет на сервере,
            // сохраняем (могли быть записаны офлайн).
            Arrays.extend(local, server, true)
            Storage.set('online_watched_last', local)
        }
        if(done) done()
    }).catch(() => {
        // Не сбрасываем hydrated=false: следующий hydrate() в той же сессии
        // не должен снова бить по серверу - подождём следующего mount цикла.
        // Если нужна retry-семантика - её делать явно (сейчас не нужно).
        if(done) done()
    })
}

class WatchedHistory {
    constructor(movie) {
        this.file_id = Utils.hash(movie.number_of_seasons ? movie.original_name : movie.original_title)
        this.html    = Template.js('watched_history')

        // Подтягиваем серверную историю при первом обращении за сессию,
        // затем перерисовываем виджет актуальными данными.
        hydrate(() => this.update())

        this.update()
    }

    set(set){
        let watched = Storage.cache('online_watched_last', 5000, {})

        if(!watched[this.file_id]) watched[this.file_id] = {}

        Arrays.extend(watched[this.file_id], set, true)

        Storage.set('online_watched_last', watched)

        this.update()

        // Пишем сквозь на сервер (fire-and-forget). UI уже обновлён из кэша.
        let b = base()
        if(b){
            fetchTO(b + '/api/v1/history/' + encodeURIComponent(this.file_id), {
                method: 'PUT',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(watched[this.file_id])
            }, 6000).then((res) => {
                if(res && !res.ok) console.warn('WatchedHistory', 'PUT /history → HTTP ' + res.status + ' (отметка не сохранена на сервере)')
            }).catch((e) => {
                console.warn('WatchedHistory', 'PUT /history не дошёл:', (e && e.message) || e)
            })
        }
    }

    get(){
        let watched = Storage.cache('online_watched_last', 5000, {})

        return watched[this.file_id]
    }

    update(){
        let watched = this.get()
        let body    = this.html.find('.watched-history__body').empty()
        let line    = []

        if(watched){
            if(watched.balanser_name) line.push(watched.balanser_name)
            if(watched.voice_name)    line.push(watched.voice_name)
            if(watched.season)        line.push(Lang.translate('torrent_serial_season') + ' ' + watched.season)
            if(watched.episode)       line.push(Lang.translate('torrent_serial_episode') + ' ' + watched.episode)
        }

        // Пустая история → плашка скрыта совсем (пустое «Нет истории
        // просмотра» — шум на карточке; появится после первого запуска).
        this.html.toggleClass('hide', !line.length)

        line.forEach(n=>{
            body.append(Template.elem('span', {text: Utils.clearHtmlTags(n).trim()}))
        })
    }

    render(js){
        return js ? this.html : $(this.html)
    }
}

export default WatchedHistory
