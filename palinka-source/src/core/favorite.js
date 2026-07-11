import Arrays from '../utils/arrays'
import Storage from './storage/storage'
import Subscribe from '../utils/subscribe'
import ContentRows from './content_rows'
import Lang from './lang'
import Utils from '../utils/utils'
import Timeline from '../interaction/timeline'
import CardModule from '../interaction/card/module/module'
import StateSync from '../interaction/state_sync'

let data = {}
let listener = Subscribe()
let category = ['like', 'wath', 'book', 'history', 'look', 'viewed', 'scheduled', 'continued', 'thrown']
let marks    = ['look', 'viewed', 'scheduled', 'continued', 'thrown']

/**
 * Слить серверные закладки с локальными (P4) — UNION без потерь: для каждой
 * категории объединяем id (локальный порядок первым, серверные-онли в конец),
 * карточки объединяем по id. Закладка не теряется ни с одного устройства.
 */
function mergeFavorite(server, local){
    let out = {}

    category.forEach(c=>{
        let l = Array.isArray(local[c])  ? local[c]  : []
        let s = Array.isArray(server[c]) ? server[c] : []
        let seen = {}, arr = []
        l.forEach(id=>{ if(id != null && !seen[id]){ seen[id] = 1; arr.push(id) } })
        s.forEach(id=>{ if(id != null && !seen[id]){ seen[id] = 1; arr.push(id) } })
        out[c] = arr
    })

    let lc = Array.isArray(local.card)  ? local.card  : []
    let sc = Array.isArray(server.card) ? server.card : []
    let seenC = {}, cards = []
    lc.concat(sc).forEach(card=>{
        if(card && card.id != null && !seenC[card.id]){ seenC[card.id] = 1; cards.push(card) }
    })
    out.card = cards

    return out
}

// Сумма элементов блоба (карточки + все категории). Мерж — union (только
// добавляет), поэтому рост total = пришло новое с сервера. Порядконезависимо.
function favoriteTotal(d){
    let n = (d && Array.isArray(d.card)) ? d.card.length : 0
    category.forEach(c => { if(d && Array.isArray(d[c])) n += d[c].length })
    return n
}


/**
 * Запуск
 */
function init(){
    read()

    // Кросс-девайс синхронизация закладок (P4): подтянуть серверные, смержить
    // (union, без потерь), перечитать + уведомить UI (строка «Продолжить»
    // обновится). Безопасно: сервер недоступен/флаг выкл → локальный режим.
    StateSync.hydrate('favorite', {
        localGet: () => Storage.get('favorite', {}),
        merge:    mergeFavorite,
        localSet: (m) => Storage.set('favorite', m)
    }, (merged, before) => {
        // Главная делает ПОЛНЫЙ refresh на state:changed{favorite,read} (activity.js).
        // Шлём это событие (read(false)) ТОЛЬКО если мерж добавил что-то с сервера
        // (union → растёт total) — иначе тихо перечитываем (read(true)), без мигания
        // при каждом старте. data в памяти обновляется в обоих случаях.
        read(favoriteTotal(merged) <= favoriteTotal(before))
    })

    ContentRows.add({
        name: 'continue_watch',
        title: Lang.translate('title_continue'),
        index: 1,
        // 'main' → 'home_continue': на Главной строка живёт в СВОЕЙ вкладке
        // (редизайн 2026-07-04), на category-страницах — как раньше.
        screen: ['home_continue', 'category'],
        call: (params, screen)=>{
            let media   = (screen == 'main' || screen == 'home_continue') ? 'tv' : params.url
            let results = continues(media)

            if(!results.length) return

            return function(call){
                // CUB-уведомления о новых сериях удалены — отдаём чистый
                // results без пересобирания через cub_notices.
                call({
                    results,
                    title: media == 'tv' || media == 'anime' ? Lang.translate('title_continue') : Lang.translate('title_watched')
                })
            }
        }
    })
}

/**
 * Сохранить
 */
function save(){
    Storage.set('favorite', data)

    // Кросс-девайс синхронизация (P4): дебаунс-заливка всего блоба закладок
    // (несколько быстрых toggle коалесцируются). Фоллбэк/флаг — внутри.
    StateSync.push('favorite', () => data)
}

/**
 * Добавить
 * @param {String} where 
 * @param {Object} card 
 */
function add(where, card, limit){
    let find = data[where].find(id=>id == card.id)

    // Самолечение сохранённой карточки без постера (минимальный объект из
    // Загрузок до фикса 2026-07-04) — в ОБЕИХ ветках (запись могла уже быть).
    let stored = search(card.id)
    if(stored && !stored.poster_path && (card.poster_path || card.poster)){
        stored.poster_path = card.poster_path || ''
        if(card.poster) stored.poster = card.poster
    }

    if(!find){
        Arrays.insert(data[where],0,card.id)

        listener.send('add', {where, card})

        if(!stored) data.card.push(Utils.clearCard(Arrays.clone(card)))

        if(limit){
            let excess = data[where].slice(limit)

            for(let i = excess.length - 1; i >= 0; i--){
                remove(where, {id: excess[i]})
            }
        }

        save()
    }
    else{
        Arrays.remove(data[where],card.id)
        Arrays.insert(data[where],0,card.id)

        save()

        listener.send('added', {where, card})
    }

    Palinka.Listener.send('state:changed', {
        target: 'favorite',
        reason: 'update',
        method: !find ? 'add' : 'added',
        type: where,
        card
    })
}

/**
 * Удалить
 * @param {String} where 
 * @param {Object} card 
 */
function remove(where, card){
    Arrays.remove(data[where], card.id)

    listener.send('remove', {where, card, method: 'id'})

    for(let i = data.card.length - 1; i >= 0; i--){
        let element = data.card[i]

        if(!check(element).any){
            Arrays.remove(data.card, element)

            listener.send('remove', {where, card: element, method: 'card'})
        }
    }

    save()

    Palinka.Listener.send('state:changed', {
        target: 'favorite',
        reason: 'update',
        method: 'remove',
        type: where,
        card
    })
}

/**
 * Найти
 * @param {integer} id 
 * @returns Object
 */
function search(id){
    let found

    for (let index = 0; index < data.card.length; index++) {
        const element = data.card[index]
        
        if(element.id == id){
            found = element; break;
        }
    }

    return found
}

/**
 * Переключить
 * @param {String} where 
 * @param {Object} card 
 */
function toggle(where, card){
    let find = cloud(card)

    if(marks.find(a=>a == where)){
        let added = marks.find(a=>find[a])

        if(added && added !== where) remove(added, card)
    }

    if(find[where]) remove(where, card)
    else add(where, card)

    return find[where] ? false : true
}

/**
 * Проверить
 * @param {Object} card 
 * @returns Object
 */
function check(card){
    let result = {
        any: false
    }

    category.forEach(a=>{
        result[a] = data[a].find(id=>id == card.id)

        if(result[a]) result.any = true
    })

    return result
}


/**
 * Проверить есть ли карточка где либо кроме истории
 * @param {Object} status 
 * @returns {Boolean}
 */
function checkAnyNotHistory(status){
    let any = false

    category.filter(a=>a !== 'history').forEach(a=>{
        if(status[a]) any = true
    })

    return any
}

/**
 * Облако, закладки из cub
 * @param {Object} card 
 * @returns {Object}
 */
function cloud(card){
    return check(card)
}

/**
 * Получить списаок по типу
 * @param {String} params.type - тип 
 * @returns Object
 */
function get(params){
    let result = []
    let ids    = data[params.type]

    ids.forEach(id => {
        for (let i = 0; i < data.card.length; i++) {
            const card = data.card[i]

            if(card.id == id) result.push(card)
        }
    })

    return result
}

/**
 * Очистить
 * @param {String} where 
 * @param {Object} card 
 */
function clear(where, card){
    if(card) remove(where, card)
    else{
        for(let i = data[where].length - 1; i >= 0; i--){
            let card = search(data[where][i])

            if(card) remove(where, card)
        }
    }
}

/**
 * Считать последние данные
 * @param {Boolean} nolisten - не посылать событие изменения состояния
 */
function read(nolisten = false){
    data = Storage.get('favorite','{}')

    let empty = {
        card: []
    }

    category.forEach(a=>{
        empty[a] = []
    })

    Arrays.extend(data, empty)

    if(nolisten) return

    Palinka.Listener.send('state:changed', {
        target: 'favorite',
        reason: 'read'
    })
}

/**
 * Получить весь список что есть
 */
function full(){
    let empty = {
        card: []
    }

    category.forEach(a=>{
        empty[a] = []
    })

    Arrays.extend(data, empty)

    return data
}

function all(){
    let result = {}

    category.forEach(a=>{
        result[a] = get({type: a})
    })

    return result
}

function continues(type){
    let result = get({type:'history'})
    let viewed = get({type:'viewed'})
    let thrown = get({type:'thrown'})

    // Убираем из продолжить то что уже полностью просмотрено
    result = result.filter(e=>{
        return !viewed.find(v=>v.id == e.id) && !thrown.find(t=>t.id == e.id)
    })

    result = result.filter(e=>{
        let is_tv = e.number_of_seasons || e.first_air_date
        let jpan  = e.original_language == 'ja'

        if(type == 'anime') return is_tv && (Utils.containsJapanese(e.original_name || e.name || '') || jpan)
        else if(type == 'tv') return is_tv && !(Utils.containsJapanese(e.original_name || e.name || '') || jpan)
        else return !is_tv
    })

    return Arrays.clone(result.slice(0,19))
}

export default {
    listener,
    init: Utils.onceInit(init),
    check:cloud,
    add,
    remove,
    toggle,
    get,
    clear,
    continues,
    full,
    checkAnyNotHistory,
    all,
    read
}