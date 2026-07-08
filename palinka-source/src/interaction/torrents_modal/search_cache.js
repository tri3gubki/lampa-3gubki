import Parser from '../../core/api/sources/parser'

/**
 * Кэш результатов поиска ПО КАРТОЧКЕ (на сессию).
 *
 * Цель: повторное открытие «Смотреть»/«Раздачи» одной карточки (и переключение
 * между ними) — мгновенное, без повторного запроса к трекеру. Поиск стартует
 * ТОЛЬКО по клику кнопки (НЕ авто-префетчем при открытии страницы — это дёргало
 * трекеры на каждое открытие карточки → лишний троттл RuTracker).
 *
 * ВАЖНО про parser.js: он использует ОДИН сетевой объект (singleton) и
 * Parser.clear() прерывает текущий запрос. Поэтому здесь НЕТ списка ожидающих и
 * конкурентных запросов: каждый ПРОМАХ кэша делает свой Parser.get — при закрытии
 * модалки он штатно прерывается, успешный результат кладётся в кэш (ошибку НЕ
 * кэшируем — следующее открытие попробует снова).
 */

let store = {}              // key → {data, ts}
const TTL = 10 * 60 * 1000  // 10 мин: сидеры/доступность со временем меняются
// Пустой финал — короткий TTL: «не найдено» бывает временным (моргнул трекер,
// релиз только вышел). Залипание пустоты на 10 мин выглядело как баг поиска.
const TTL_EMPTY = 90 * 1000

function keyOf(card){
    if(!card) return '?'
    let type = (card.name || card.original_name) ? 'tv' : 'movie'
    return type + ':' + (card.id || card.title || card.name || card.original_title || '')
}

function fresh(e){
    if(!e) return false
    let empty = !(e.data && e.data.Results && e.data.Results.length)
    return (Date.now() - e.ts) < (empty ? TTL_EMPTY : TTL)
}

/**
 * Получить результаты: из кэша мгновенно (onResults), иначе поиск с кэшированием
 * успеха. Ошибку НЕ кэшируем — следующее открытие попробует снова.
 * @param {object} card
 * @param {function():object} buildObject — построитель объекта поиска для Parser
 * @param {function} onResults — (data) как у Parser.get
 * @param {function} onError   — (text)
 */
function get(card, buildObject, onResults, onError){
    let key = keyOf(card)
    if(fresh(store[key])) return onResults(store[key].data)

    Parser.get(buildObject(), (data)=>{
        store[key] = { data: data || {Results: []}, ts: Date.now() }
        onResults(store[key].data)
    }, onError)
}

/**
 * Свежий кэш по карточке (data) или null. Для флоу с фолбэк-поиском по альт-
 * названиям кэширование делает не get, а сам флоу (set) — ФИНАЛЬНЫМ результатом
 * (после перебора кандидатов), чтобы переоткрытие было мгновенным и не дёргало
 * трекеры повторно (в т.ч. при «не найдено»).
 */
function peek(card){
    let e = store[keyOf(card)]
    return fresh(e) ? e.data : null
}

function set(card, data){
    store[keyOf(card)] = { data: data || {Results: []}, ts: Date.now() }
}

export default { get, peek, set }
