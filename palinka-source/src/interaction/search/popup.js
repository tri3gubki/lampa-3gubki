import Template from '../template'
import Controller from '../../core/controller'
import Storage from '../../core/storage/storage'
import Lang from '../../core/lang'
import Keyboard from '../keyboard/keyboard'
import Activity from '../activity/activity'
import Utils from '../../utils/utils'
import Line from '../items/line/line'
import LineModule from '../items/line/module/module'
import Router from '../../core/router'
import TMDB from '../../core/api/sources/tmdb'
import Head from '../head/head'
import Layer from '../../core/layer'
import DeviceInput from '../device_input'

let html
let keyboard
let line
let live_timer
let focus_observer
let last_searched = ''      // запрос, по которому уже отрисованы результаты
let focus_after_search = false   // перевести фокус на карточки после ближайшего rebuildLine
let swallow_enter_until = 0      // до этого времени гасим «хвост» Enter (активацию карточки)

// Глушит keyup/keydown Enter в окне после перехода фокуса инпут→карточки.
function swallowEnterTail(e){
    if(e.keyCode === 13 && Date.now() < swallow_enter_until){
        e.preventDefault()
        e.stopPropagation()
    }
}

// Кеш состояния — query/results последнего поиска. Используется чтобы
// при backward с детальной страницы фильма восстановить попап с теми же
// результатами без повторного запроса.
let cache_query = ''
let cache_results = null
let restore_pending = false
let saved_count = 0
let search_req = 0   // счётчик запросов: ответы с req !== search_req устарели

function init(){
    html = Template.get('search_popup')

    Head.render().find('.open--search').on('hover:enter', () => open())

    // Клик по бекдропу закрывает попап (как у других модалок)
    html.find('.search-popup__layer').on('click', (e) => {
        if(DeviceInput.canClick(e.originalEvent)) close()
    })

    // Свой перехват «вниз» на инпуте. Штатный путь Palinka шлёт 'down' только при
    // height==innerHeight, а пока открыта OS-клавиатура innerHeight уменьшен →
    // первое «вниз» лишь закрывало клавиатуру, и только второе переходило на
    // карточки. keydown всплывает (делегирование работает) и срабатывает ДО
    // height-проверки → переход с первого нажатия. Делегированно на стабильном html.
    html.on('keydown', '.simple-keyboard-input', (e) => {
        // «Вниз» и Enter с инпута → сразу на карточки. Перехват на keydown
        // обходит height-проверку Palinka, из-за которой «вниз» при открытой
        // OS-клавиатуре срабатывал лишь со 2-го раза. blur закрывает клавиатуру
        // (поиск не перезапускается). Для Enter — заодно глушим его «хвост»
        // (keyup), иначе тот же Enter активирует только что сфокусированную
        // карточку и открывает фильм.
        if((e.keyCode === 40 || e.keyCode === 13) && line){
            e.preventDefault()
            e.stopPropagation()
            if(e.keyCode === 13) swallow_enter_until = Date.now() + 600
            e.target.blur()
            line.toggle()
        }

        // «Назад» из инпута закрывает попап целиком. Пока инпут в фокусе
        // Keypad отключён (keyboard.js), глобальный back Palinka не работает —
        // перехватываем здесь: Esc (desktop), Back LG (461) и Tizen (10009).
        // Backspace (8, Delete на Mac) — только при ПУСТОМ инпуте: с текстом
        // это нативное удаление символа, его не трогаем. Orsay-код 88 сюда
        // нельзя — на desktop это буква «x». stopPropagation обязателен:
        // close() включает Keypad обратно, и долетевший до window keydown
        // сделал бы Controller.back() — шаг назад в активности ПОД попапом.
        else if(e.keyCode === 27 || e.keyCode === 461 || e.keyCode === 10009 || (e.keyCode === 8 && !e.target.value)){
            e.preventDefault()
            e.stopPropagation()
            close()
        }
    })

    // Capture-фаза (раньше Palinka Keypad): гасим keyup/keydown Enter сразу после
    // перехода фокуса с инпута на карточки, чтобы он не «дожал» карточку.
    window.addEventListener('keyup', swallowEnterTail, true)
    window.addEventListener('keydown', swallowEnterTail, true)

    Activity.listener.follow('backward', (e) => {
        if(restore_pending && e.count === saved_count){
            restore_pending = false
            setTimeout(() => open(true), 50)
        }
    })
}

function open(restoring){
    $('body').toggleClass('search-popup--open', true)

    createKeyboard()

    focus_after_search = false

    if(restoring && cache_results){
        keyboard.value(cache_query)
        last_searched = cache_query   // восстановлено → blur не перезапускает

        rebuildLine(cache_results)
    }
    else{
        cache_query = ''
        cache_results = null
        last_searched = ''
        keyboard.value('')

        clearBody()
    }

    toggle()
}

function createKeyboard(){
    if(keyboard) return

    // Используем simple-режим клавиатуры — нативный <input>, который
    // на TV/мобиле триггерит OS-клавиатуру (Tizen/WebOS/Apple/Google).
    // Виртуальная клавиатура Palinka здесь намеренно НЕ используется.
    keyboard = new Keyboard({keyboard: 'simple', nomic: true})

    keyboard.create()

    keyboard.listener.follow('change', (e) => {
        cache_query = (e.value || '').trim()

        // Живой поиск: ищем по мере ввода (debounce 450мс — не спамим TMDB на
        // каждую букву). Не крадёт фокус: rebuildLine только перестраивает DOM,
        // фокус остаётся на инпуте. <2 символов — ждём; пусто — чистим.
        // Уже отрисованный запрос (last_searched) не перезапускаем — иначе
        // лишний destroy/rebuild ленты, в т.ч. через 450мс после restore.
        clearTimeout(live_timer)
        let q = cache_query
        live_timer = setTimeout(() => {
            if(q.length >= 2){
                if(q !== last_searched) runSearch(q)
            }
            else if(!q) clearBody()
        }, 450)
    })

    keyboard.listener.follow('enter', () => {
        clearTimeout(live_timer)
        // Результаты есть → переход на карточки уже сделал keydown-перехват выше
        // (без мигания и без открытия фильма). Здесь — только форс-поиск, если
        // живой поиск ещё не успел построить ленту.
        if(!line && cache_query){ focus_after_search = true; runSearch(cache_query) }
    })

    keyboard.listener.follow('blur', () => {
        // На TV «вниз»/«готово» закрывает OS-клавиатуру и шлёт blur. НЕ
        // перезапускаем поиск, если для текущего запроса результаты УЖЕ есть
        // (живой поиск отработал): иначе runSearch→showStatus уничтожал строку
        // результатов ПЕРЕД переходом фокуса вниз — первое «вниз» лишь мигало
        // окном, фокус оставался на инпуте, и только второе срабатывало.
        clearTimeout(live_timer)
        if(cache_query && cache_query !== last_searched) runSearch(cache_query)
    })

    keyboard.listener.follow('down', () => {
        // Результаты есть → сразу на карточки. Нет (нажали «вниз» до конца
        // debounce) → форсируем поиск и переведём фокус на карточки, когда они
        // построятся (focus_after_search).
        if(line) line.toggle()
        else if(cache_query){
            clearTimeout(live_timer)
            focus_after_search = true
            runSearch(cache_query)
        }
    })

    keyboard.listener.follow('back', close)
}

function runSearch(query){
    query = (query || '').trim()

    if(!query){
        cache_results = null
        last_searched = ''
        clearBody()
        return
    }

    cache_query = query
    last_searched = query   // запрос обработан → blur «вниз» не перезапустит

    let req = ++search_req

    // Прошлые результаты НЕ уничтожаем на время запроса: подмена карточек на
    // «Поиск…» и обратно мигала всем окном (и прыгала его высота) на каждый
    // тик живого поиска. Статус показываем только когда показывать нечего,
    // в остальных случаях индикатор — спиннер в строке ввода (--busy).
    if(!line) showStatus(Lang.translate('search_searching'))

    setBusy(true)

    TMDB.multi({
        query: encodeURIComponent(query),
        language: Storage.field('tmdb_lang') || Storage.field('language')
    }, (data) => {
        if(req !== search_req) return   // ответ устаревшего запроса — игнор

        setBusy(false)

        cache_results = data

        if(!data.results.length) showStatus(Lang.translate('search_nofound'))
        else rebuildLine(data)
    }, () => {
        if(req !== search_req) return

        setBusy(false)

        showStatus(Lang.translate('search_nofound'))
    })
}

// Спиннер живого поиска в строке ввода (класс на корне попапа, см. popup.scss).
function setBusy(status){
    html.toggleClass('search-popup--busy', Boolean(status))
}

function rebuildLine(data){
    destroyLine()

    line = Utils.createInstance(Line, {
        results: data.results,
        params: {}
    }, {
        module: LineModule.MASK.base
    })

    line.use({
        onInstance: function(item, item_data){
            item.use({
                onEnter: () => {
                    saved_count = Activity.all().length + 1
                    restore_pending = true

                    close()

                    Router.call('full', item_data)
                }
            })
        },
        onUp: () => {
            if(keyboard) keyboard.toggle()
        },
        // «Назад» с карточек закрывает попап целиком (раньше возвращал фокус
        // на инпут — закрыть окно поиска с пульта/клавиатуры было невозможно:
        // back бесконечно гонял фокус инпут↔карточки). Вернуться к вводу
        // можно кнопкой «вверх».
        onBack: close
    })

    line.create()

    let body = html.find('.search-popup__body')

    body.removeClass('search-popup__body--empty')
    body.empty().append(line.render(true))

    // ⚠️ Свой scroll-follow горизонтальной ленты. Штатный Palinka.Scroll.update
    // тут не двигает: scroll создаётся пока попап ещё scale(0.96)/анимируется
    // и кеширует неверную ширину; вдобавок браузер ложно детектит ТВ и идёт по
    // transform-пути, а transform на .scroll__body в этом окне не применяется
    // (flex+will-change странность). Надёжно работает только нативный scrollLeft
    // самого .scroll--horizontal (overflow:hidden допускает программный скролл).
    // Фокус ловим MutationObserver'ом за классом .focus — срабатывает на ЛЮБОЙ
    // способ (пульт/мышь), не завися от невсплывающего hover:focus.
    observeFocus(html.find('.search-popup__body')[0])

    // Триггерим первичную проверку видимости — иначе постеры карточек
    // ленятся загружаться до первого скролла (Layer.visible вешает
    // listener на 'visible' событие .layer--render элементов).
    Layer.visible(line.render(true))

    // Нажали «вниз» пока поиск ещё шёл — теперь карточки готовы, переводим фокус.
    if(focus_after_search){
        focus_after_search = false
        line.toggle()
    }
}

// MutationObserver: когда карточка получает класс .focus (Navigator/мышь),
// доводим её в видимую зону. Надёжнее событий Palinka.
function observeFocus(container){
    stopObserveFocus()
    if(!container) return
    focus_observer = new MutationObserver((muts) => {
        for(let m of muts){
            let t = m.target
            if(t.classList && t.classList.contains('card') && t.classList.contains('focus')){
                scrollFocusedCard(t)
                break
            }
        }
    })
    focus_observer.observe(container, {attributes: true, attributeFilter: ['class'], subtree: true})
}

function stopObserveFocus(){
    if(focus_observer){ focus_observer.disconnect(); focus_observer = null }
}

// Доводит сфокусированную карточку в видимую зону через НАТИВНЫЙ scrollLeft
// самого .scroll--horizontal (overflow:hidden допускает программный скролл).
// Мгновенно: CSS scroll-behavior:smooth на overflow:hidden браузер игнорирует,
// а rAF-анимация в этом окне не запускалась — прямая установка надёжна.
function scrollFocusedCard(card){
    // document.querySelector, НЕ html.find: к моменту вызова карточка и её
    // scroll живут в реальном DOM, а html-фрагмент может ссылаться на другой
    // экземпляр (это и съедало scrollLeft — focus ловился, но scrollEl был пуст).
    let scrollEl = document.querySelector('.search-popup__body .scroll--horizontal')
    if(!scrollEl || !card) return

    let vr = scrollEl.getBoundingClientRect()
    let cr = card.getBoundingClientRect()

    let cardCenter = scrollEl.scrollLeft + (cr.left - vr.left) + cr.width / 2
    let target = cardCenter - vr.width / 2

    let max = scrollEl.scrollWidth - scrollEl.clientWidth
    if(max < 0) max = 0
    if(target < 0) target = 0
    if(target > max) target = max

    scrollEl.scrollLeft = target
}

function showStatus(text){
    destroyLine()

    let body = html.find('.search-popup__body')

    body.removeClass('search-popup__body--empty')
    body.empty().append('<div class="search-popup__status">' + text + '</div>')
}

function clearBody(){
    search_req++        // ответы запросов «в полёте» больше не актуальны
    setBusy(false)
    last_searched = ''  // тело очищено → тот же запрос можно искать заново

    destroyLine()

    let body = html.find('.search-popup__body')

    // Стартовая подсказка вместо голой пустоты: крупная лупа + текст «начните
    // вводить». Не --empty (display:none), а видимый hint по центру.
    body.removeClass('search-popup__body--empty').empty().append(
        '<div class="search-popup__hint">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">' +
                '<circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>' +
            '</svg>' +
            '<div class="search-popup__hint-text">' + Lang.translate('search_start_typing') + '</div>' +
        '</div>'
    )
}

function destroyLine(){
    stopObserveFocus()

    if(line){
        line.destroy()
        line = null
    }
}

function toggle(){
    Controller.add('search-popup', {
        invisible: true,
        toggle: () => {
            if(keyboard) keyboard.toggle()
        },
        update: () => {},
        back: close
    })

    Controller.toggle('search-popup')
}

function close(){
    $('body').toggleClass('search-popup--open', false)

    clearTimeout(live_timer)

    search_req++   // попап закрыт — поздние ответы TMDB не должны трогать DOM
    setBusy(false)

    if(keyboard){
        keyboard.destroy()
        keyboard = null
    }

    // keyboard.destroy() в simple-режиме удаляет только сам <input>; кнопки
    // «Готово/Отменить» (.simple-keyboard-buttons) и микрофон остаются в
    // контейнере. html попапа постоянный (создаётся один раз в init) —
    // без очистки контейнера кнопки накапливаются при каждом открытии.
    html.find('.simple-keyboard').empty()

    destroyLine()

    if(!restore_pending) Controller.toggle('head')
}

function render(js){
    return js ? html[0] : html
}

export default {
    init,
    open,
    close,
    render
}
