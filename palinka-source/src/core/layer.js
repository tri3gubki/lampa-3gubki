import Storage from './storage/storage'
import Platform from './platform'
import Utils from '../utils/utils'
import Background from '../interaction/background'

let timer
let need_update = false
let need_visible = false

function init(){
    window.screen_width  = window.innerWidth
    window.screen_height = window.innerHeight

    $(window).on('resize', ()=>{
        Palinka.Listener.send('resize_start')

        window.screen_width  = window.innerWidth
        window.screen_height = window.innerHeight

        clearTimeout(timer)
        
        timer = setTimeout(()=>{
            toggleMobile()
            toggleOrientation()

            size()

            update()

            Palinka.Listener.send('resize_end')
        },100)
    })

    let follow = [
        'animation',
        'mask',
        'card_interfice_poster',
        'glass_style',
        'black_style',
        'glass_opacity',
        'card_interfice_cover',
        'advanced_animation',
        'light_version',
    ]


    Storage.listener.follow('change', (event)=>{
        if(event.name == 'interface_size'){
            size()
            update()
        }

        if(follow.indexOf(event.name) >= 0) toggleClasses(), update()
    })
    
    toggleClasses()
    toggleMobile()
    toggleOrientation()

    size()

    setTimeout(blick, 5000)

    if(Platform.tv() || Platform.desktop()) mouseEvents()
}

function toggleMobile(){
    $('body').toggleClass('true--mobile', Platform.screen('mobile'))
}

function toggleOrientation(){
    $('body').removeClass('orientation--portrait orientation--landscape').addClass('orientation--'+(window.innerWidth > window.innerHeight && window.innerHeight < 768 ? 'landscape' : 'portrait'))
}

function mouseEvents(){
    let body = $('body')

    let mouse_timer_cursor
    
    $(window).on('mousemove',()=>{
        clearTimeout(mouse_timer_cursor)

        mouse_timer_cursor = setTimeout(()=>{
            body.toggleClass('no--cursor',true)
        },3000)

        body.toggleClass('no--cursor',false)
    })
}

function size(){
    let sl = Storage.field('interface_size')
    // Уменьшен общий масштаб (раньше normal=1.0). На 1920px → ~18.5px,
    // в ряду умещается 6-7 карточек, на экране — 2 полные строки и
    // третья наполовину видна.
    let sz = {
        normal: 1,
        small: 0.9,
        bigger: 1.05
    }

    let fs = sz[sl] || sz.normal

    $('body').css({
        fontSize: Math.max(window.innerWidth / 84.17 * fs, 10.6) + 'px'
    }).removeClass('size--small size--normal size--bigger').addClass('size--'+sl)
}

function blick(){
    $('.icon--blink').not('.ready').each(function(){
        let elem = $(this),
            time = parseInt(elem.data('blink-interval') || 3) * 1000;

        elem.addClass('ready')

        setInterval(()=>{
            elem.addClass('animate')

            setTimeout(()=>{
                elem.removeClass('animate')
            },1000)
        },time)
    })
}

function frameUpdate(render){
    let where  = render || document.body
    let target = where instanceof jQuery ? where[0] : where

    let landscape = window.innerWidth > window.innerHeight && window.innerHeight < 768

    let wrap = document.querySelector('.wrap__left')
    let head = document.querySelector('.head')
    let navi = document.querySelector('.navigation-bar')

    let menu_left   = wrap ? wrap.getBoundingClientRect().left : 0
    let menu_width  = wrap ? wrap.getBoundingClientRect().width : 0
    let head_height = head ? head.getBoundingClientRect().height : 0
    let navi_height = navi && !landscape ? navi.getBoundingClientRect().height : 0
    let navi_width  = navi && landscape ? navi.getBoundingClientRect().width : 0

    let layer_width   = Array.from(target.querySelectorAll('.layer--width'))
    let layer_height  = Array.from(target.querySelectorAll('.layer--height'))
    let layer_wheight = Array.from(target.querySelectorAll('.layer--wheight'))
    
    if(target.classList.contains('layer--width'))   layer_width.push(target)
    if(target.classList.contains('layer--height'))  layer_height.push(target)
    if(target.classList.contains('layer--wheight')) layer_wheight.push(target)

    // Check for 'always' menu mode to determine the layout offset
    let menu_offset = document.body.classList.contains('menu--always') ? menu_width : 0

    // Модальные активности (всё, кроме Главной, — окно поверх): слои внутри
    // панели считаются от её габаритов, а не от окна. Шапка живёт НАД панелью,
    // поэтому внутри модалки её высота не вычитается.
    let modalOf = (elem)=> elem.closest ? elem.closest('.activity--modal') : null

    for(let i = 0; i < layer_width.length; i++){
        let elem = layer_width[i]

        // Самой панелью управляют CSS-отступы — инлайн-ширину не задаём
        // (и подчищаем, если успела примениться до перехода в модальный режим).
        if(elem.classList.contains('activity--modal')){
            if(elem.style.width) elem.style.width = ''
            continue
        }

        let modal = modalOf(elem),
            read = parseFloat(elem.style.width),
			widh = modal ? modal.getBoundingClientRect().width : window.innerWidth - (Platform.screen('light') && menu_left == 0 ? menu_width : menu_offset) - navi_width

        if(read !== widh) layer_width[i].style.width = widh
    }

    for(let i = 0; i < layer_wheight.length; i++){
        let elem = layer_wheight[i],
            modal = modalOf(elem),
            heig = modal ? modal.getBoundingClientRect().height : window.innerHeight - head_height - navi_height,
            attr = elem.mheight,
            read = parseFloat(elem.style.height)

        if(attr){
            heig -= attr.getBoundingClientRect().height
        }

        if(read !== heig) elem.style.height = heig
    }

    for(let i = 0; i < layer_height.length; i++){
        let elem = layer_height[i],
            modal = modalOf(elem),
            heig = modal ? modal.getBoundingClientRect().height : window.innerHeight,
            attr = elem.mheight,
            read = parseFloat(elem.style.height)

        if(attr){
            heig -= attr.getBoundingClientRect().height
        }

        if(read !== heig) elem.style.height = heig
    }
}

function intersectedGrid(viewCell, elemCell, maxDistance = 2) {
    // разница между экранной ячейкой и ячейкой элемента
    let dx = Math.abs(viewCell.x - elemCell.x)
    let dy = Math.abs(viewCell.y - elemCell.y)

    // если элемент в пределах maxDistance ячеек — показываем
    return dx <= maxDistance && dy <= maxDistance
}

function frameVisible(){
    let cellW = window.innerWidth
    let cellH = window.innerHeight

    // экран всегда "в нулевой ячейке"
    let viewCell = { x: 0, y: 0 }

    if(need_visible){
        let elems = need_visible

        for(let i = 0; i < elems.length; i++){
            let elem = elems[i]

            if(!elem.call_visible){
                elem.bond = elem.getBoundingClientRect()

                // определяем в какую ячейку попадает элемент
                let elemCell = {
                    x: Math.floor(elem.bond.left / cellW),
                    y: Math.floor(elem.bond.top / cellH)
                }

                let inter = intersectedGrid(viewCell, elemCell, 2)

                elem.visible = inter

                let visibility = inter ? 'visible' : 'hidden'

                if(elem.visibility !== visibility){
                    if(!elem.visibility && visibility == 'visible') continue

                    elem.visibility = visibility
                }
            }
        }

        for(let i = 0; i < elems.length; i++){
            let elem = elems[i]

            if(elem.visible && !elem.called_visible){
                elem.called_visible = true

                Utils.trigger(elem, 'visible')
            }

            if(elem.visibility && elem.style.visibility !== elem.visibility){
                elem.style.visibility = elem.visibility

                Utils.trigger(elem, 'visible:change')
            }
        }
    }
}


function toggleClasses(){
    $('body').toggleClass('no--animation', !Storage.field('animation'))
    $('body').toggleClass('no--poster', !Storage.field('card_interfice_poster'))
    $('body').toggleClass('black--style', Storage.field('black_style'))
    $('body').toggleClass('card--no-cover', !Storage.field('card_interfice_cover'))
    $('body').toggleClass('system--keyboard', true)   // клавиатура всегда системная (keyboard_type удалён)
    // Меню всегда раскрыто кроме мобильного портрета (iPhone / маленькие
    // экраны). Storage-флаг menu_always больше не учитывается — настройка
    // удалена из UI, поведение зашитое.
    // menu--always снят: левое меню снесено (2026-07-04), трей в шапке

    // Зашитые наглухо: расширенная анимация, маска (fade), эффект стекла
    // с прозрачностью 'blacked'. Раньше тогглились, теперь просто
    // выставляются всегда — настроек в UI больше нет.
    $('body').addClass('advanced--animation glass--style glass--style-opacity--blacked')
    $('body').removeClass('no--mask')

    Background.theme(Storage.field('black_style') ? 'black' : 'reset')
}

function combineElements(find_class, elements, combine){
    let target = combine instanceof jQuery ? combine[0] : combine
    let elems  = []

    if(target.classList.contains(find_class)){
        elems.push(target)
    }

    elems = elems.concat(
        Array.from(target.querySelectorAll('.' + find_class))
    )

    elems.filter(elem=>elements.indexOf(elem) < 0)

    return [].concat(elements, elems)
}

function visible(where){
    let active  = Palinka.Activity.active()
    let combine = where ? where : active && active.activity ? active.activity.render(true) : false

    if(!combine) return

    need_visible = combineElements('layer--visible', need_visible || [], combine)

    updateFrame()   
}

function update(where){
    need_update = where

    updateFrame()
}

function updateFrame() {
    if(need_update !== false) frameUpdate(need_update)
    if(need_visible !== false) frameVisible()

    need_update = false
    need_visible = false
}

export default {
    update,
    visible,
    init
}