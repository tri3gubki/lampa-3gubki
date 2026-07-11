import Controller from '../../core/controller'
import Activity from '../activity/activity'

/**
 * Левое меню СНЕСЕНО (владелец, 2026-07-04): навигация живёт в верхнем трее
 * (templates/head.js). Модуль оставлен как ПЕРЕХОДНИК: десятки мест движка
 * зовут Controller.toggle('menu') на ЛЕВОМ КРАЮ навигации (downloads.js,
 * timetable.js, explorer.js, items/category, empty.js, slide.js, …).
 *
 * ЕДИНОЕ ПРАВИЛО (как на Главной): левый край = фокус ОСТАЁТСЯ в границах
 * экрана; в трей — только «вверх». Поэтому переходник возвращает управление
 * тому контроллеру, который его позвал (запоминаем последний не-menu
 * контроллер через Controller.listener) — его toggle() восстанавливает
 * фокус на последнем элементе, т.е. визуально «стоим на месте».
 */

let last_ctrl = 'content'

function init(){
    Controller.listener.follow('toggle', (e)=>{
        if(e.name && e.name !== 'menu') last_ctrl = e.name
    })

    Controller.add('menu',{
        toggle: ()=>{
            Controller.toggle(last_ctrl || 'content')
        },
        back: ()=>{
            Activity.backward()
        }
    })
}

// Совместимость со старыми вызовами.
function toggle(){
    Controller.toggle(last_ctrl || 'content')
}

function render(){
    return $('<div class="menu menu--removed hide"></div>')
}

export default {
    init,
    render,
    toggle
}
