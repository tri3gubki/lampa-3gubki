import Template from './template'
import Scroll from './scroll'
import Controller from '../core/controller'
import Utils from '../utils/utils'
import DeviceInput from './device_input'
import Activity from './activity/activity'
import Subscribe from '../utils/subscribe'

let html
let scroll
let active
let listener = Subscribe()

/**
 * Инициализирует селектбокс
 * @returns {void}
 */
function init(){
    html   = Template.get('selectbox')
    scroll = new Scroll({mask:true,over:true})

    html.find('.selectbox__body').append(scroll.render())

    html.find('.selectbox__layer').on('click',(e)=>{
        if(DeviceInput.canClick(e.originalEvent)) Controller.back()
    })

    scroll.addSwipeDown(()=>{
        html.addClass('animate-down')

        setTimeout(()=>{
            Controller.back()
        },200)
    })

    $('body').append(html)
}

/**
 * Заполняет селектбокс элементами
 * @returns {void}
 */
function bind(){
    scroll.clear()
    scroll.reset()

    // Заголовок: если его нет — прячем всю шапку, чтобы окно не имело пустого
    // отступа сверху (нужно для компактных anchor-меню «только кнопки»).
    let hasTitle = !!active.title
    html.find('.selectbox__title').text(active.title || '')
    html.find('.selectbox__head').toggle(hasTitle)

    html.toggleClass('selectbox--fullsize', active.fullsize ? true : false)
    html.toggleClass('selectbox--centered', active.centered ? true : false)
    html.toggleClass('selectbox--top', active.top ? true : false)
    html.toggleClass('selectbox--anchored', active.anchor ? true : false)

    active.items.forEach(element => {
        if(element.hide) return

        element.title = Utils.capitalizeFirstLetter(element.title || '')

        if(element.separator){
            let item = $('<div class="settings-param-title"><span>'+element.title+'</span></div>')
            
            return scroll.append(item)
        }
        
        let item = Template.get(element.template || 'selectbox_item', element)

        if(!element.subtitle) item.find('.selectbox-item__subtitle').remove()

        if(element.checkbox){
            item.addClass('selectbox-item--checkbox')

            item.append('<div class="selectbox-item__checkbox"></div>')

            if(element.checked) item.addClass('selectbox-item--checked')
        }

        if(element.ghost) item.css('opacity',0.5)

        item.on('hover:focus',(e)=>{
            scroll.update($(e.target), true)

            if(active.onFocus) active.onFocus(element, e.target)
        })

        if(!element.noenter){
            var goclose = function(){
                if(!active.nohide) hide()
                else{
                    scroll.render().find('.selected').removeClass('selected')

                    item.addClass('selected')
                }

                if(element.onSelect) element.onSelect(element, item)
                else if(active.onSelect) active.onSelect(element, item)
            }

            item.on('hover:enter', function(){
                if(element.checkbox){
                    element.checked = !element.checked

                    item.toggleClass('selectbox-item--checked', element.checked)

                    if(element.onCheck) element.onCheck(element, item)
                    else if(active.onCheck) active.onCheck(element, item)
                }
                else if(active.onBeforeClose){
                    if(active.onBeforeClose()) goclose()
                }
                else goclose()
            }).on('hover:long',(e)=>{
                if(active.onLong) active.onLong(element, e.target)
            })
        }

        if(element.selected) item.addClass('selected')
        if(element.picked)   item.addClass('picked')
        if(active.nomark)    item.addClass('nomark')
        
        
        if(element.onDraw) element.onDraw(item, element)
        else if(active.onDraw) active.onDraw(item, element)

        scroll.append(item)
    })

    if(active.onFullDraw) active.onFullDraw(scroll)
}

/**
 * Отображает селектбокс
 * @param {object} object - параметры селектбокса
 * @param {string} object.title - заголовок селектбокса
 * @param {boolean} [object.fullsize=false] - использовать весь экран
 * @param {Array} object.items - массив элементов
 * @param {boolean} [object.nomark=false] - не выделять выбранный элемент
 * @param {boolean} [object.nohide=false] - не закрывать селектбокс после выбора элемента
 * @param {function} [object.onSelect] - вызывается при выборе элемента
 * @param {function} [object.onCheck] - вызывается при изменении состояния чекбокса
 * @param {function} [object.onFocus] - вызывается при фокусе на элементе
 * @param {function} [object.onLong] - вызывается при долгом нажатии на элемент
 * @param {function} [object.onBack] - вызывается при закрытии селектбокса
 * @param {function} [object.onDraw] - вызывается при отрисовке элемента
 * @param {function} [object.onFullDraw] - вызывается после полной отрисовки всех элементов
 * @param {function} [object.onBeforeClose] - вызывается перед закрытием селектбокса, если возвращает true, селектбокс закроется
 * @param {boolean} [object.noenter=false] - отключить выбор элемента по кнопке ОК/Enter
 * @param {HTMLElement|jQuery} [object.anchor] - привязать окно к этому элементу (встаёт рядом, как поле ввода настроек), вместо центра
 * @param {boolean} [object.anchorBelow=false] - при anchor: показать окно ПОД якорем (dropdown), для кнопок верхней шапки
 * @returns {void}
 */
function show(object){
    active = object

    listener.send('preshow', {active})

    // Глушим transition на .selectbox__content на время НАСТРОЙКИ окна.
    // Почему: bind() ниже меняет классы окна (selectbox--anchored/top/centered)
    // и наполняет его пунктами. И смена класса (исчезает центрирующий translate),
    // и рост высоты (пересчёт translateY(-50%)) меняют итоговый transform. С
    // активным `transition: transform` браузер АНИМИРУЕТ эти служебные
    // изменения — окно «выезжает» из угла/снизу при показе, причём через раз
    // (зависит от того, успел ли отрисоваться предыдущий кадр). Это и есть
    // рандомные «выезды». Отключаем переход, доводим окно до финального
    // состояния, фиксируем reflow'ом, возвращаем переход и только потом
    // открываем — тогда анимируется ТОЛЬКО вход (scale 0.95→1 + opacity),
    // из центра, на месте, одинаково каждый раз.
    let content = html.find('.selectbox__content')
    content.css('transition', 'none')

    bind(object)

    // Окно selectbox ограничено 80vh (см. selectbox/box.scss). max-height
    // body = высота окна минус шапка. Без layer--wheight чтобы layer.js
    // не форсил height = innerHeight (полная высота экрана).
    if(window.innerWidth <= 480){
        html.find('.selectbox__body').css('max-height', window.innerHeight * 0.6)
    }
    else{
        let head_h = html.find('.selectbox__head').outerHeight() || 0
        html.find('.selectbox__body').css('max-height', 'calc(80vh - ' + head_h + 'px)')
    }

    // Привязка к вызвавшему элементу (anchor) — окно встаёт рядом с ним,
    // по аналогии с компактным полем ввода настроек (settings/input.js).
    // html переиспользуется между вызовами, поэтому для обычных (не-anchor)
    // меню обязательно сбрасываем inline-координаты, оставшиеся от прошлого
    // anchor-показа — иначе центрированное меню «прилипнет» к старому месту.
    content = html.find('.selectbox__content')
    if(active.anchor) positionAnchored(content)
    else content.css({left: '', top: '', right: '', bottom: ''})

    // Фиксируем стартовое состояние (классы, позиция, scale 0.95, opacity 0)
    // БЕЗ анимации.
    void content[0].offsetHeight

    // Возвращаем stylesheet-переход и форсим reflow, чтобы браузер «увидел»
    // активный transition до смены состояния.
    content.css('transition', '')
    void content[0].offsetHeight

    $('body').toggleClass('selectbox--open',true)

    html.addClass('animate')

    Activity.mixState('select=open')

    listener.send('fullshow', {active, html})

    toggle()
}

/**
 * Ставит окно рядом с active.anchor (DOM или jQuery-элемент), вычисляя позицию
 * по getBoundingClientRect — как компактное поле ввода настроек. На мобилке
 * (<=480px) ничего не делаем: там окно остаётся bottom-sheet'ом снизу.
 *
 * Два режима размещения:
 *  - по умолчанию: справа от якоря, выровнено по его верхней грани (для карточек
 *    в теле страницы, где справа есть место).
 *  - active.anchorBelow=true: выпадающим списком ПОД якорем, прижато правым краем
 *    к правому краю якоря (для кнопок в верхней шапке — иначе окно вылезает на
 *    трей сверху или за правый край экрана).
 * @param {jQuery} content - .selectbox__content
 * @returns {void}
 */
function positionAnchored(content){
    if(window.innerWidth <= 480) return

    let node = active.anchor && $(active.anchor)[0]
    if(!node) return

    let r = node.getBoundingClientRect()
    if(!r.width && !r.height) return

    let bw = content.outerWidth()  || 280
    let bh = content.outerHeight() || 200

    let left, top
    if(active.anchorAbove){
        // НАД якорем, левый край окна по левому краю якоря (для строк-списков:
        // меню действий всплывает над строкой, выровнено по её левому краю).
        top  = r.top - bh - 8
        left = r.left
        if(top < 10) top = r.bottom + 8   // не влезает сверху → под якорем
    }
    else if(active.anchorBelow){
        // Выпадающим списком под якорем; правый край окна к правому краю якоря,
        // чтобы окно росло влево и не уходило за правую кромку экрана.
        top  = r.bottom + 8
        left = r.right - bw
    }
    else{
        // Справа от элемента, выровнено по его верхней грани.
        left = r.right + 16
        top  = r.top
        // Не влезает справа — ставим слева от элемента.
        if(left + bw > window.innerWidth - 10) left = r.left - bw - 16
    }

    // Горизонтально держим в пределах экрана.
    if(left < 10) left = 10
    left = Math.min(left, window.innerWidth - bw - 10)

    // По вертикали держим в пределах экрана.
    top = Math.max(10, Math.min(top, window.innerHeight - bh - 10))

    content.css({left: left + 'px', top: top + 'px', right: 'auto', bottom: 'auto'})
}

/**
 * Переключает контроллер на селектбокс
 * @returns {void}
 */
function toggle(){
    Controller.add('select',{
        toggle: ()=>{
            let selected = scroll.render().find('.selected')

            Controller.collectionSet(html)
            Controller.collectionFocus(selected.length ? selected[0] : false,html)

            listener.send('toggle', {active, html})
        },
        up: ()=>{
            Navigator.move('up')
        },
        down: ()=>{
            Navigator.move('down')
        },
        left: close,
        back: close
    })
    
    Controller.toggle('select')
}

/**
 * Скрывает селектбокс
 * @returns {void}
 */
function hide(){
    $('body').toggleClass('selectbox--open',false)

    html.removeClass('animate animate-down')

    listener.send('hide', {active})
}

/**
 * Закрывает селектбокс
 * @returns {void}
 */
function close(){
    hide()

    Activity.mixState()

    if(active.onBack) active.onBack()

    listener.send('close', {active})
}

/**
 * Возвращает HTML селектбокса
 * @param {boolean} [js=false] - вернуть DOM-элемент вместо jQuery
 * @returns {jQuery|HTMLElement} - HTML селектбокса
 */
function render(js){
    return js ? html[0] : html
}

export default {
    listener,
    init,
    show,
    hide,
    close,
    render
}