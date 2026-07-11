import Component from '../../core/component'
import Template from '../template'
import Subscribe from '../../utils/subscribe'
import Controller from '../../core/controller'
import Storage from '../../core/storage/storage'
import Lang from '../../core/lang'
import Utils from '../../utils/utils'
import Arrays from '../../utils/arrays'
import Platform from '../../core/platform'
import App from '../app'
import Select from '../select'
import PropsProvider from '../../utils/props'
import ActivitySlide from './slide'
import Video from '../player/video'
import Keypad from '../../core/keypad'

let listener  = Subscribe()
let activites = []
let callback  = false
let fullout   = false
let focustime = Date.now()
let modal_started_at = 0
let content
let slides
let maxsave
let base
let refresh_timer

function parseStart(){
    if(window.start_deep_link) return

    let id = Utils.gup('card')

    if(id){
        window.start_deep_link = {
            id: id,
            component: "full",
            method: Utils.gup('media') || 'movie',
            source: Utils.gup('source') || 'cub',
            card: {
                id: id,
                source: Utils.gup('source') || 'cub'
            }
        }
    }
    else if(!(Platform.is('orsay') || Platform.is('netcast') || Platform.is('webos') || Platform.is('tizen'))){
        try{
            let params = new URLSearchParams(window.location.search)

            if(params.has('component')){
                window.start_deep_link = {}

                params.forEach((v,n)=>{
                    window.start_deep_link[n] = v
                })
            }
        }
        catch(e){
            console.log('Activity', 'url params start error:', e.message)
        }
    }
}

/**
 * Запуск
 */
function init(){
    content   = Template.js('activitys')
    slides    = content.querySelector('.activitys__slides')
    maxsave   = Storage.get('pages_save_total',5)
    base      = document.querySelector('head base')

    parseStart()

    empty()

    let wait = true

    let swip_status = 0
    let swip_timer
    let start_time = Date.now()

    setTimeout(()=>{
        wait = false
    },1500)

    setTimeout(last,500)

    window.addEventListener('popstate', () => {
        if(fullout || wait) return

    
        if(swip_status == 0) empty() //это чтоб не выходило с приложения, однако на айфонах это вызвает зависание на 2-3 сек
    
        listener.send('popstate',{count: activites.length})
    
        if(callback) callback()
        else{
            backward()
        }
    })
    
    Storage.listener.follow('change', (event)=>{
        if(event.name == 'pages_save_total') maxsave = Storage.get('pages_save_total',5)
        if(event.name == 'light_version' || event.name == 'account_use' || event.name == 'interface_size' || (event.name == 'account' && !event.value)) refresh(true)
    })

    // Клик мышью мимо модального окна (в заблюренную пустоту) = Назад, как у
    // прочих модалок. Нижние слои кликов не ловят (pointer-events: none),
    // поэтому мимо панели попадаем только в контейнеры-подложки; клики в
    // оверлеях (селекты, плеер, поиск, настройки) сюда не доходят — их цели
    // лежат внутри собственных слоёв.
    let outside_click_time = 0
    let press_started_at   = 0
    let markPress = ()=>{ press_started_at = Date.now() }

    document.addEventListener('mousedown',  markPress, true)
    document.addEventListener('touchstart', markPress, true)

    document.addEventListener('click', (e)=>{
        if(!document.body.classList.contains('modal-activity--open')) return

        // Хвост long-press: окно открылось, ПОКА кнопка была зажата (пилюля →
        // страница раздела), и mouseup родил click — это не «клик мимо».
        if(press_started_at <= modal_started_at) return

        let t = e.target
        let is_void = t === slides || t === content || t === document.body || t === document.documentElement
            || (t.classList && (t.classList.contains('wrap') || t.classList.contains('wrap__content')))

        if(!is_void) return
        if(Date.now() - outside_click_time < 500) return

        outside_click_time = Date.now()

        backward()
    })

    // Обновляем активность при изменении профиля, протокола или прочитаных ссылок в закладках и истории
    Palinka.Listener.follow('state:changed', (e)=>{
        if(e.target == 'favorite' && (e.reason == 'profile' || e.reason == 'read')) refresh(true)
    })

    // После имземения размера окна возникает поломанный интерфейс, надо перезапустить активность или уведомить компонент о изменении
    Palinka.Listener.follow('resize_end', (e)=>{
        activites.forEach((activity)=>{
            if(activity.activity) activity.activity.resize()
        })
    })

    // Исключительно для огрызков пришлось мутить работу свайпа назад
    if(Platform.is('apple')){
        let body = document.querySelector('body')

        body.addEventListener('touchstart',(e)=>{
            let point = e.touches[0] || e.changedTouches[0]

            if (point.clientX < window.innerWidth * 0.15 && point.clientX < window.innerHeight - 120){
                swip_status = 1

                clearTimeout(swip_timer)

                swip_timer = setTimeout(()=>{
                    swip_status = 0
                },2000)
            }
            else{
                swip_status = 0
            }
        })
    }

    // Back на корневой активности: Главная — ОТПРАВНАЯ ТОЧКА (владелец,
    // 2026-07-04). Корень не-главная → возвращаемся на Главную (replace,
    // чтобы не наслаивать стек). Окно выхода — ТОЛЬКО на ТВ/нативных
    // платформах: в браузере выход не нужен (закрыть вкладку App.close всё
    // равно не может), Back на Главной там просто ничего не делает.
    listener.follow('backward',(event)=>{
        if(event.count == 1 && Date.now() > start_time + (1000 * 2)){
            let current = active()
            let noout   = Platform.is('browser') || Platform.desktop()

            if(current && current.component !== 'main'){
                replace({component: 'main', title: Lang.translate('title_main'), page: 1}, true)
            }
            else if(!noout) confirmExit()
        }
    })

    // Обновляем активность при уходе и возвращении на страницу
    document.addEventListener('visibilitychange', () => {
        // Если фокус не был на странице больше часа, то обновляем активность
        if(Date.now() - focustime > (1000 * 60 * 60 * 6)) refresh(true)
        
        resetFocusTime()
    })

    Video.listener.follow('timeupdate', resetFocusTime)

    Keypad.listener.follow('keydown', resetFocusTime)
}

/**
 * Сбросить время фокуса
 */
function resetFocusTime(){
    focustime = Date.now()
}

/**
 * Обновить активность или все активности
 * @param {boolean} all - обновить все активности
 * @return {void}
 */
function refresh(all = false){
    clearTimeout(refresh_timer)

    // Обновляем активность через 1 секунду, чтобы не было сразу нескольких обновлений
    refresh_timer = setTimeout(()=>{
        if(all){
            activites.forEach((activity)=>{
                if(activity.activity) activity.activity.refresh()
            })
        }
        else{
            let curent = active()

            if(curent  && curent.activity) curent.activity.refresh()
        }
    }, 1000)
}

/**
 * Лимит активностей, уничтожать если больше maxsave
 * @return {void}
 */
function limit(){
    let curent = active()

    if(curent && curent.activity) curent.activity.pause()

    let tree_stop = activites.slice(-2)

    if(tree_stop.length > 1 && tree_stop[0].activity) tree_stop[0].activity.stop()

    let tree_destroy = activites.slice(-maxsave)

    if(tree_destroy.length > (maxsave - 1)){
        let first = tree_destroy[0]

        if(first.activity){
            first.activity.destroy()

            Palinka.Listener.send('activity',{component: first.component, type: 'destroy', object: first})

            first.activity = null
        } 
    } 
}

/**
 * Обновить адрес в строке из активности
 * @param {object} object - параметры активности
 * @param {boolean} replace - заменить текущий адрес, по умолчанию false (добавить в историю)
 * @param {string} mix - дополнительные параметры в строку
 * @returns {void}
 */
function pushState(object, replace, mix){
    let path = window.location.protocol == 'file:' ? '' : base ? '/' : ''

    if(!window.palinka_settings.push_state) return window.history.pushState(null, null, path)

    let data = Arrays.clone(extractObject(object))

    let comp = []

    for(let n in data){
        if((typeof data[n] == 'string' || typeof data[n] == 'number' || typeof data[n] == 'boolean') && data[n]) comp.push(n + '=' + encodeURIComponent(data[n]))
    }

    let card = object.card || object.movie
    let meth = object.method || (card ? card.name ? 'tv' : 'movie' : '')
    let sour = object.source || (card ? card.source : 'tmdb')
    let durl = card && card.id ? '?card=' + card.id + (meth ? '&media=' + meth : '') + (sour ? '&source=' + sour : '') : '?' + comp.join('&')

    if(mix) durl += '&' + mix

    if(replace) window.history.replaceState(null, null, path + durl)
    else window.history.pushState(null, null, path + durl)
}

/**
 * Обновить адрес в строке из активности с добавлением дополнительных параметров
 * @param {string} mix - дополнительные параметры в строку
 * @returns {void}
 */
function mixState(mix){
    let curent = active()

    if(curent  && curent.activity) pushState(curent, true, mix)
}

/**
 * Добавить новую активность
 * @param {{component:string}} object - параметры активности
 * @returns {void}
 */
function push(object){
    limit()

    create(object)

    activites.push(object)

    start(object)

    pushState(object)
}

/**
 * Создать новую активность
 * @param {{component:string}} object - параметры активности
 * @returns {void}
 */
function create(object){
    let comp = Component.create(object)

    comp.props = new PropsProvider(Arrays.clone(extractObject(object)))

    object.activity = new ActivitySlide(comp, object)

    comp.activity = object.activity

    slides.append(object.activity.render(true))

    // Модальный режим (владелец 2026-07-05): всё, кроме Главной, — окно
    // поверх. Класс ставится ДО построения компонента, чтобы Layer с первого
    // расчёта мерил слои от панели, а не от окна.
    if(object.component != 'main') object.activity.render().addClass('activity--modal')

    Palinka.Listener.send('activity',{component: object.component, type: 'init', object})

    object.activity.create()

    Palinka.Listener.send('activity',{component: object.component, type: 'create', object})
}

/**
 * Вызов (назад) пользователем
 * @return {void}
 */
function back(){
    listener.send('popstate',{count: activites.length})
    
    if(callback) callback()
    else{
        backward()
    }
}

/**
 * Получить активную активность
 * @returns {object}
 * @return {{component:string, activity:class}} - параметры активности
 */
function active(){
    return activites[activites.length - 1]
}

function inActivity(){
    return $('body').hasClass('settings--open') || $('body').hasClass('menu--open') ? false : true
}

/**
 * Создать пустую историю
 * @return {void}
 */
function empty(){
    let curent = active()

    if(curent  && curent.activity) pushState(curent, false, 'r=' + Math.random())
}

/**
 * Получить все активности
 * @returns {[{component:string, activity:class}]}
 */
function all(){
    return activites
}

/**
 * Получить рендеры всех активностей
 * @param {boolean} js - вернуть js объекты
 * @returns {array}
 */
function renderLayers(js){
    let result = []

    all().forEach(item=>{
        if(item.activity) result.push(item.activity.render(js))
    })

    return result
}

/**
 * Обработать событие назад
 * @return {void}
 */
function backward(){
    callback = false;

    listener.send('backward',{count: activites.length})

    if(activites.length == 1) return

    Array.from(slides.children).forEach(slide=>slide.classList.remove('activity--active'))

    let curent = activites.pop()

    if(curent){
        setTimeout(function(){
            curent.activity.destroy()

            Palinka.Listener.send('activity',{component: curent.component, type: 'destroy', object: curent})
        },200)
    }

    let previous_tree = activites.slice(-maxsave)

    if(previous_tree.length > (maxsave - 1)){
        create(previous_tree[0])
    }

    previous_tree = activites.slice(-1)[0]
    
    if(previous_tree){
        if(previous_tree.activity){
            start(previous_tree)
            
            Palinka.Listener.send('activity',{component: previous_tree.component, type: 'archive', object: previous_tree})

            pushState(previous_tree, true)
        }
        else {
            create(previous_tree)

            start(previous_tree)

            pushState(previous_tree)
        }
    }
}

/**
 * Сохранить активность в память
 * @param {{component:string, activity:class}} object 
 * @return {void}
 */
function save(object){
    Storage.set('activity', extractObject(object))
}

/**
 * Получить данные активности
 * @param {{component:string, activity:class}} object - параметры активности
 * @returns {{component:string}}
 */
function extractObject(object){
    let saved = {}

    for(let i in object){
        if(!(i == 'activity' || i == 'props' || i == 'params')) saved[i] = object[i]
    }

    return saved
}

/**
 * Активируем следующию активность 
 * @param {{component:string, activity:class}} object - параметры активности
 * @return {void}
 */
function start(object){
    if(object.activity.is_stopped){
        slides.append(object.activity.render(true))
    }

    object.activity.start()

    save(object)

    Array.from(slides.children).forEach(slide=>{
        slide.hasClass('activity--active') && slide.removeClass('activity--active')
    })

    object.activity.render().addClass('activity--active')

    // Пока открыто модальное окно, нижняя активность остаётся видимой и
    // блюрится (CSS по этому классу тела).
    document.body.classList.toggle('modal-activity--open', object.component != 'main')

    if(object.component != 'main') modal_started_at = Date.now()

    Palinka.Listener.send('activity',{component: object.component, type: 'start', object})
}

/**
 * С какой активности начать запуск лампы
 * @return {void}
 */
function last(){
    let active = Storage.get('activity','false')
    let start_from = Storage.field("start_page")

    if(window.start_deep_link){
        window.start_deep_link.page = 1
        
        push(window.start_deep_link)
    }
    else if(active && start_from === "last"){
        if(active.page) active.page = 1

        // Холодный старт: вкладка Главной НЕ восстанавливается — открываемся на
        // дефолтной («Продолжить просмотр», а если продолжать нечего — «Фильмы»;
        // выбор в tmdb.js source). Внутри сессии Back на Главную по-прежнему
        // возвращает на ту же вкладку.
        delete active.home_tab

        push(active)
    }
    else{
        const [ action, type ] = start_from.split('@');

        if(action == 'favorite') {
            push({
                url: '',
                title: Lang.translate(type == 'bookmarks' ? 'settings_input_links' : 'title_history'),
                component: type == 'bookmarks' ? 'bookmarks' : 'favorite',
                type: type,
                page: 1
            })
        }
        else if(action == 'mytorrents') {
            push({
                url: '',
                title: Lang.translate('title_mytorrents'),
                component: 'mytorrents',
                page: 1
            })
        }
        else {
            push({
                url: '',
                title: Lang.translate('title_main'),
                component: 'main',
                source: Storage.field('source'),
                page: 1
            })
        }
    }
}

/**
 * Рендер
 * @returns {HTMLElement}
 */
function render(){
    return content
}

/**
 * Подключить обратный вызов при изменени истории
 * @param {function} call - функция обратного вызова
 * @return {void}
 */
function call(call){
    callback = call
}

/**
 * Выход из лампы
 * @return {void}
 */
function out(){
    fullout = true

    back()

    for (let i = 0; i < window.history.length; i++) {
        back()
    }

    setTimeout(()=>{
        fullout = false

        empty()
    },100)
}

/**
 * Показать модалку подтверждения выхода. Используется и при двойном
 * backward на корневой активности, и кнопкой выхода в head bar.
 * @param {HTMLElement|jQuery} [anchor] - кнопка выхода, рядом с которой встать.
 *   Если не передан (двойной backward — кнопки нет), показываем по центру.
 */
function confirmExit(anchor){
    let enabled = Controller.enabled().name

    let params = {
        // Без заголовка — только кнопки «Да, выйти» / «Отмена».
        items: [
            {
                title: Lang.translate('title_out_confirm'),
                out: true
            },
            {
                title: Lang.translate('cancel')
            }
        ],
        onSelect: (a)=>{
            if(a.out){
                out()

                Controller.toggle(enabled)

                App.close()
            }
            else{
                Controller.toggle(enabled)
            }
        },
        onBack: ()=>{
            Controller.toggle(enabled)
        }
    }

    if(anchor){
        params.anchor = anchor
        // Кнопка выхода в верхней шапке — показываем окно ПОД ней (выпадающим
        // списком), иначе оно вылезает на верхний трей.
        params.anchorBelow = true
    }
    else params.centered = true

    Select.show(params)
}

/**
 * Заменить активную активность
 * @param {object} replace - заменить на новые параметры
 * @param {boolean} clear - использовать только новые параметры, по умолчанию false
 * @return {void}
 */
function replace(replace = {}, clear = false){
    let object = extractObject(active())

    for(var i in replace){
        object[i] = replace[i]
    }

    let made = active()

    made.activity.destroy()

    Palinka.Listener.send('activity',{component: made.component, type: 'destroy', object: made})

    activites.pop()

    push(clear ? replace : object)
}

/**
 * Проверить что активность принадлежит компоненту
 * @param {object} component - компонент
 * @returns {boolean}
 */
function own(component){
    let curent = active()

    return curent && curent.activity && curent.activity === component.activity
}

export default {
    init,
    listener,
    push,
    back,
    render,
    backward,
    call,
    last,
    out,
    confirmExit,
    replace,
    active,
    all,
    extractObject,
    renderLayers,
    inActivity,
    pushState,
    mixState,
    own,
    refresh
}