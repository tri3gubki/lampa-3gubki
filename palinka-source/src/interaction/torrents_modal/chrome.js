import Controller from '../../core/controller'
import Lang from '../../core/lang'

/**
 * Общий UI-плумбинг торрент-модалок (movie + series): идентичные DOM-хелперы
 * шапки/тела/якорного поповера. Раньше эти ~9 функций были скопированы в оба
 * файла байт-в-байт (расходились только комментарии) — при правке одной легко
 * было забыть вторую. Логика ФЛОУ (open/close/onResults/pickTorrent/render*,
 * onBack, addController) остаётся в movie.js/series.js — она расходится по типу
 * контента и трогать её здесь нельзя.
 *
 * @param {object} ctx
 * @param {function():object} ctx.html    — текущий jQuery-корень модалки (живой геттер)
 * @param {function():Node}   ctx.anchor  — кнопка-якорь («Смотреть»/«Раздачи») или null
 * @param {function():{found:number,shown:number}} ctx.counter — счётчик «Найдено/показано»
 */
export default function createChrome(ctx){
    function bodyEl(){ return ctx.html().find('.torrents-modal__body') }

    // Колесо/тачпад на десктопе: скроллим нативный overflow-y body напрямую и
    // не даём событию уйти в глобальные обработчики (раньше на Маке колесо
    // перехватывалось выше и не доходило до модалки).
    function attachWheel(){
        let el = bodyEl()[0]
        if(!el || el.__wheel_attached) return
        el.__wheel_attached = true
        el.addEventListener('wheel', (e)=>{
            el.scrollTop += e.deltaY
            e.stopPropagation()
        }, {passive: true})
    }

    function setTitle(t){ ctx.html().find('.torrents-modal__title').text(t || '') }

    // Счётчик «Найдено N · показано M» в шапке. Показываем на шагах с
    // результатами (качество/список), прячем на поиске/пустом/выборе сезона.
    function setCounter(show){
        let c  = ctx.counter()
        let el = ctx.html().find('.torrents-modal__counter')
        if(show && c.found){
            el.removeClass('hide').text(
                Lang.translate('torrents_modal_found') + ' ' + c.found + ' · ' +
                Lang.translate('torrents_modal_shown') + ' ' + c.shown
            )
        } else {
            el.addClass('hide').text('')
        }
    }

    /**
     * Обновить коллекцию селекторов для Navigator + навести фокус.
     * Вызывается после КАЖДОГО рендера шага — иначе пульт/мышь не видят
     * новые элементы.
     */
    function refocus(target){
        Controller.collectionSet(ctx.html())
        Controller.collectionFocus(target || false, ctx.html())
        scrollFocused()
    }

    // Доводка сфокусированного пункта в видимую область прокручиваемого тела
    // (.torrents-modal__body, нативный overflow-y). Palinka.Scroll тут не
    // используется, при длинном списке фокус уходил за край без прокрутки.
    function scrollFocused(){
        let el = ctx.html().find('.selector.focus')[0]
        let c  = bodyEl()[0]
        if(!el || !c) return
        let cr = c.getBoundingClientRect(), er = el.getBoundingClientRect()
        if(er.top < cr.top) c.scrollTop -= (cr.top - er.top) + 12
        else if(er.bottom > cr.bottom) c.scrollTop += (er.bottom - cr.bottom) + 12
        updateAnchorFade()   // обновить затухание краёв после прокрутки списка
    }

    // ===== Якорный режим (поповер у кнопки) =====

    // Поставить окно поповером НАД кнопкой-якорем. Без затемнения, авто-размер
    // (CSS .torrents-modal--anchored). Только desktop/TV; на мобилке окно
    // остаётся bottom-sheet (CSS), якорь не применяем.
    function positionAnchored(){
        let html = ctx.html(), anchor = ctx.anchor()
        if(!html || !anchor || window.innerWidth <= 480) return
        let content = html.find('.torrents-modal__content')[0]
        let body    = html.find('.torrents-modal__body')[0]
        let head    = html.find('.torrents-modal__head')[0]
        let node    = $(anchor)[0]
        if(!content || !node) return
        let r = node.getBoundingClientRect()
        if(!r.width && !r.height) return
        let gap = 12, edge = 16
        // Окно ВСЕГДА над кнопкой. Не влезает по высоте над ней → УЖИМАЕМ тело
        // (оно скроллится), а не роняем окно вниз (был баг: >5-6 сезонов → окно
        // уезжало вниз). Тело и так ограничено CSS ~5.5 строками (peek 6-го).
        if(body){
            body.style.maxHeight = ''                      // сброс перед замером CSS-капа
            let headH   = (head && head.offsetHeight) || 0
            let spaceUp = r.top - gap - edge - headH - 8    // место над кнопкой под тело
            let cssMax  = body.offsetHeight                 // высота после CSS-капа/содержимого
            body.style.maxHeight = Math.min(cssMax, Math.max(120, spaceUp)) + 'px'
        }
        let bw = content.offsetWidth  || 320
        let bh = content.offsetHeight || 200
        let left = Math.max(edge, Math.min(r.left, window.innerWidth - bw - edge))
        let top  = Math.max(edge, r.top - bh - gap)         // над кнопкой
        content.style.left = left + 'px'
        content.style.top  = top + 'px'
        updateAnchorFade()
    }

    // Градиент-затухание у краёв тела — сигнал «список можно листать» (нижний
    // элемент наполовину виден и тает). Тоггл по прокрутке; CSS-маска только
    // в якорном режиме.
    function updateAnchorFade(){
        let html = ctx.html()
        let body = html && html.find('.torrents-modal__body')[0]
        if(!body) return
        let scrollable = body.scrollHeight - body.clientHeight > 2
        let atTop      = body.scrollTop <= 2
        let atBottom   = body.scrollTop + body.clientHeight >= body.scrollHeight - 2
        body.classList.toggle('is-fade-top',    scrollable && !atTop)
        body.classList.toggle('is-fade-bottom', scrollable && !atBottom)
    }

    // Включить/выключить якорный режим. on → поповер у кнопки (поиск/качество);
    // off → центрированная модалка с затемнением (список раздач).
    function setAnchored(on){
        let html = ctx.html(), anchor = ctx.anchor()
        if(!html) return
        html.toggleClass('torrents-modal--anchored', !!(on && anchor))
        let content = html.find('.torrents-modal__content')[0]
        if(on && anchor){
            positionAnchored()
        } else if(content){
            content.style.left = ''   // сброс инлайн-координат → CSS центрирует
            content.style.top  = ''
        }
    }

    return {
        bodyEl, attachWheel, setTitle, setCounter, refocus,
        scrollFocused, positionAnchored, updateAnchorFade, setAnchored
    }
}
