import Template from './template'
import Storage from '../core/storage/storage'
import Utils from '../utils/utils'
import Subscribe from '../utils/subscribe'
import Activity from './activity/activity'
import StateSync from './state_sync'
import TimelineHash from '../utils/timeline_hash'   // единый TMDB-id ключ прогресса (W8)

let listener = Subscribe(),
    viewed

/**
 * Слить серверный прогресс с локальным (P4): union хешей; для общего хеша берём
 * ДАЛЬШЕ просмотренный (больше time, при равенстве — больше percent). Запись —
 * объект {time,duration,percent,profile} или legacy-число; merge учитывает оба.
 */
function mergeTimeline(server, local){
    let out = {}
    for(let h in local) if(Object.prototype.hasOwnProperty.call(local, h)) out[h] = local[h]

    let timeOf    = (e) => (e && typeof e === 'object') ? (e.time || 0)    : 0
    let percentOf = (e) => (e && typeof e === 'object') ? (e.percent || 0) : (e || 0)

    for(let h in server){
        if(!Object.prototype.hasOwnProperty.call(server, h)) continue
        let s = server[h], l = out[h]
        if(typeof l === 'undefined'){ out[h] = s; continue }
        let st = timeOf(s), lt = timeOf(l)
        if(st > lt) out[h] = s
        else if(st === lt && percentOf(s) > percentOf(l)) out[h] = s
    }
    return out
}

/**
 * Инициализация
 * @returns {void}
 */
function init(){
    read()

    // Кросс-девайс синхронизация прогросса (P4): подтянуть серверный file_view,
    // смержить (max-прогресс), перечитать. Безопасно: сервер недоступен/флаг выкл
    // → остаётся локальный режим.
    StateSync.hydrate('timeline', {
        localGet: () => Storage.get(filename(), {}),
        merge:    mergeTimeline,
        localSet: (m) => Storage.set(filename(), m)
    }, () => read(true))
}

/**
 * Прочитать прогресс просмотра из localStorage
 * @returns {void}
 */
function read(no_nolisten = false){
    viewed = Storage.get(filename(), {})

    listener.send('read', {data: viewed})

    if(no_nolisten) return

    Palinka.Listener.send('state:changed', {
        target: 'timeline',
        reason: 'read',
        viewed
    })
}

/**
 * Имя файла для хранения прогресса просмотра в localStorage
 * @returns {string} - имя файла
 */
function filename(){
    return 'file_view' + ('')
}

/**
 * Обновить прогресс просмотра
 * @param {object} params - параметры прогресса
 * @param {number} params.hash - хеш файла
 * @param {number} params.percent - процент просмотра (0-100)
 * @param {number} [params.time] - текущее время просмотра в секундах
 * @param {number} [params.duration] - общая длительность файла в секундах
 * @param {number} [params.profile] - ID профиля
 * @param {boolean} [params.received] - флаг, что данные получены с сервера
 * @returns {void}
 */
function update(params){
    if(params.hash == 0) return

    let road = viewed[params.hash]

    if(typeof road == 'undefined' || typeof road == 'number'){
        road = {
            duration: 0,
            time: 0,
            percent: 0,
            profile: 0
        }

        viewed[params.hash] = road
    }

    road.percent = params.percent

    if(typeof params.time !== 'undefined')     road.time     = params.time
    if(typeof params.duration !== 'undefined') road.duration = params.duration
    if(typeof params.profile !== 'undefined')  road.profile  = params.profile

    Storage.set(filename(), viewed)

    // Кросс-девайс синхронизация (P4): дебаунс-заливка всего блоба прогресса
    // (частые update во время плеера коалесцируются). Фоллбэк/флаг — внутри.
    StateSync.push('timeline', () => viewed)

    let layers = [].concat(Activity.renderLayers())
        layers.push($(document))

    layers.forEach((layer)=>{
        let line = $('.time-line[data-hash="'+params.hash+'"]', layer).toggleClass('hide', params.percent ? false : true)

        $('> div', line).css({
            width: params.percent + '%'
        })

        $('.time-line-details[data-hash="'+params.hash+'"]', layer).each(function(){
            let f = format(road)

            $(this).find('[a="t"]').text(f.time)
            $(this).find('[a="p"]').text(f.percent)
            $(this).find('[a="d"]').text(f.duration)
            $(this).toggleClass('hide', road.duration ? false : true)
        })
    })

    listener.send('update', {data:{ hash: params.hash, road }})

    Palinka.Listener.send('state:changed', {
        target: 'timeline',
        reason: 'update',
        data:{ hash: params.hash, road }
    })
}

/**
 * Получить прогресс просмотра
 * @param {string} hash - хеш файла
 * @return {object} - объект с прогрессом просмотра {hash, percent, time, duration, profile, handler}
 */
function view(hash){
    let curent  = typeof viewed[hash] !== 'undefined' ? viewed[hash] : 0,
        profile = 0

    let road = {
        percent: 0,
        time: 0,
        duration: 0,
        profile: 0
    }

    if(typeof curent == 'object'){
        road.percent  = curent.percent
        road.time     = curent.time
        road.duration = curent.duration
        road.profile  = curent.profile || profile
    }
    else{
        road.percent = curent || 0
        road.profile = profile
    }

    listener.send('view', {data: { hash, road }})

    return {
        hash: hash,
        percent: road.percent,
        time: road.time,
        duration: road.duration,
        profile: road.profile,
        handler: (percent,time,duration) => update({ hash, percent, time, duration, profile: road.profile })
    }
}

/**
 * Создать прогресс просмотра
 * @param {object} params - параметры прогресса от функции view
 * @return {jQuery} - jQuery объект с прогрессом просмотра
 */
function render(params){
    let line = Template.get('timeline', params)

    line.toggleClass('hide',params.percent ? false : true)

    return line
}

/**
 * Создать детальную информацию о прогрессе просмотра
 * @param {object} params - параметры прогресса от функции view
 * @param {string} [str] - строка для добавления перед прогрессом
 * @return {jQuery} - jQuery объект с детальной информацией о прогрессе просмотра
 */
function details(params, str = ''){
    let line = Template.get('timeline_details', format(params))

    if(str) line.prepend(str)

    line.attr('data-hash', params.hash)

    line.toggleClass('hide',params.duration ? false : true)

    return line
}

/**
 * Проверить, смотрел ли файл
 * @param {object} card - карточка файла
 * @return {number} - процент просмотра (0-100)
 */
function watched(card, return_time = false){
    // Сериал (есть original_name) → проверяем серии 1-го сезона; фильм → movie-ключ.
    // Ключ по TMDB-id (W8), общий с записью при воспроизведении.
    if(card.original_name){
        let max  = 24
        let list = []

        for(let i = 1; i <= max; i++){
            let time = view(Utils.hash(TimelineHash.episodeStr(card.id, 1, i)))

            if(time.percent) {
                list.push({ep: i, view: time})
            }
        }

        return return_time ? list : list.length
    }
    else{
        let time = view(Utils.hash(TimelineHash.movieStr(card.id)))

        return return_time ? time : time.percent
    }
}

function watchedEpisode(card, season, episode, return_time = false){
    let time = view(Utils.hash(TimelineHash.episodeStr(card.id, season, episode)))
    return return_time ? time : time.percent
}

/**
 * Форматировать прогресс в понятный человекy вид
 * @param {object} params - параметры прогресса от функции view
 * @return {object} - объект с отформатированными параметрами {percent, time, duration}
 */
function format(params){
    let road = {
        percent: params.percent + '%',
        time: Utils.secondsToTimeHuman(params.time),
        duration: Utils.secondsToTimeHuman(params.duration)
    }

    return road
}

export default {
    init: Utils.onceInit(init),
    read,
    listener,
    render,
    update,
    view,
    details,
    format,
    watched,
    watchedEpisode,
    filename
}
