import Template from '../template'
import Controller from '../../core/controller'
import Utils from '../../utils/utils'
import Activity from '../activity/activity'

let html
let last

/**
 * Наблюдение за изменениями в DOM
 * @returns {void}
 */
function observe(){
    if(typeof MutationObserver == 'undefined') return

    let observer = new MutationObserver((mutations)=>{
        for(let i = 0; i < mutations.length; i++){
            let mutation = mutations[i]

            if(mutation.type == 'childList' && !mutation.removedNodes.length){
                let selectors = Array.from(mutation.target.querySelectorAll('.selector'))

                selectors.forEach(s=>{
                    $(s).unbind('hover:focus hover:hover hover:touch').on('hover:focus hover:hover hover:touch',(e)=>{
                        last = e.target
                    })
                })
            }
        }
    })

    observer.observe(html[0], {
        childList: true,
        subtree: true
    })
}

/**
 * Инициализация шапки
 * @returns {void}
 */
function init(){
    html = Template.get('head')

    // «Назад», логотип, кнопка Главной и заголовок страницы убраны (владелец,
    // 2026-07-04/05): страницы теперь модальные окна, Главная всегда под ними.

    Utils.time(html)

    // Избранное/Расписание переехали в пилюли Главной (владелец 2026-07-05),
    // в трее остались только поиск и настройки (биндятся в своих модулях).

    // Биндим запись last-фокуса и для статичных селекторов из шаблона —
    // observe() ловит только будущие мутации, а кнопки трея уже в DOM.
    html.find('.selector').on('hover:focus hover:hover hover:touch',(e)=>{
        last = e.target
    })

    observe()

    Controller.add('head',{
        toggle: ()=>{
            // Пока открыто модальное окно, трей скрыт — фокус остаётся в окне
            // (единый редирект для всех 10 мест, зовущих toggle('head')).
            if(document.body.classList.contains('modal-activity--open')) return Controller.toggle('content')

            Controller.collectionSet(html, false, true)
            Controller.collectionFocus(last, html, true)
        },
        right: ()=>{
            Navigator.move('right')
        },
        left: ()=>{
            if(Navigator.canmove('left')) Navigator.move('left')
            // левый край трея: меню больше нет — остаёмся
        },
        down: ()=>{
            Controller.toggle('content')
        },
        back: ()=>{
            Activity.backward()
        }
    })
}

/**
 * Добавление элемента в шапку
 * @param {JQuery|HTMLElement|string} element - Элемент
 * @param {function} action - Действие при нажатии
 * @returns {JQuery|HTMLElement} - Добавленный элемент
 */
function addElement(element, action){
    html.find('.head__actions').prepend(element)

    if(action && typeof action == 'function') element.on('hover:enter', action)

    return element
}

/**
 * Добавление иконки в шапку
 * @param {string} svg_icon - SVG иконка
 * @param {function} action - Действие при нажатии
 * @returns {JQuery|HTMLElement} - Добавленная иконка
 */
function addIcon(svg_icon, action){
    return addElement($(`<div class="head__action selector">${svg_icon}</div>`), action)
}

/**
 * Получение HTML шапки
 * @param {boolean} js - Вернуть DOM элемент вместо JQuery
 * @returns {JQuery|HTMLElement}
 */
function render(js){
    return js ? html[0] : html
}

export default {
    init,
    render,
    addElement,
    addIcon
}