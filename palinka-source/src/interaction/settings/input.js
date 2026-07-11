import Controller from '../../core/controller'
import Keypad from '../../core/keypad'

/**
 * Компактный редактор поля настроек.
 *
 * Вместо полноэкранной панели с собственной клавиатурой Palinka показываем
 * небольшое модальное поле рядом с редактируемым пунктом и используем нативную
 * системную клавиатуру: на TV/мобильных фокус нативного <input> вызывает IME,
 * на desktop/iPad печать идёт с физической клавиатуры.
 *
 * Пока поле в фокусе, навигация Palinka глушится (Keypad.disable) — стрелки/Enter
 * идут в инпут, а не в меню; на закрытии возвращаем фокус в список настроек.
 *
 * @param {{title?:string, value?:string, password?:boolean, elem?:object, oncancel?:function, controller?:string}} params
 * @param {function} call — вызывается с новым значением при сохранении;
 *   params.oncancel — при отмене (Esc/Back); params.controller — куда вернуть
 *   фокус после закрытия (по умолчанию 'settings_component' — вызов из настроек)
 */
let html = null
let onkey = null

function edit(params, call){
    destroy()

    // Маскируем поля-секреты: явный флаг password или имя похоже на секрет.
    let pass  = !!params.password || /pass|token|secret|key/i.test(params.name || '')
    let value = (params.value == null ? '' : params.value) + ''

    html = $('<div class="compact-input"></div>')
    let body = $('<div class="compact-input__body"></div>')

    let field = $('<input class="compact-input__field selector" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" />')
    field.attr('type', pass ? 'password' : 'text')
    field.val(value)
    body.append(field)
    html.append(body)

    // Прозрачный оверлей на весь экран — только чтобы ловить клик мимо; фон НЕ
    // затемняем (меню настроек справа остаётся как есть).
    html.css({position: 'fixed', left: 0, top: 0, right: 0, bottom: 0, zIndex: 1200, background: 'transparent'})
    body.css({position: 'fixed', background: '#1b1c1d', borderRadius: '0.8em', padding: '0.7em', boxShadow: '0 10px 40px rgba(0,0,0,.6)', maxWidth: '85%'})
    field.css({display: 'block', width: '24em', maxWidth: '70vw', padding: '0.55em 0.8em', fontSize: '1.3em', border: 'none', borderRadius: '0.5em', outline: '2px solid rgba(255,255,255,.3)', background: '#000', color: '#fff'})

    $('body').append(html)

    // Окошко — вплотную СЛЕВА от вызвавшего пункта (меню настроек справа), по
    // вертикали на высоте этого пункта.
    let bw = body.outerWidth() || 360
    let bh = body.outerHeight() || 70
    let left = window.innerWidth - bw - 20  // запасной вариант: у правого края
    let top  = window.innerHeight * 0.4
    try{
        let node = params.elem && $(params.elem)[0]
        if(node){
            let r = node.getBoundingClientRect()
            if(r.width){
                left = r.left - bw - 16   // прижать к левому краю пункта
                top  = r.top
            }
        }
    }catch(e){}
    left = Math.max(10, Math.round(left))
    top  = Math.max(10, Math.min(Math.round(top), window.innerHeight - bh - 10))
    body.css({left: left + 'px', top: top + 'px'})

    let closed = false
    function close(save){
        if(closed) return
        closed = true
        let v = (field.val() || '').trim()
        destroy()
        Keypad.enable()
        Controller.toggle(params.controller || 'settings_component')
        if(save) call(v)
        else if(params.oncancel) params.oncancel()
    }

    // Пока редактируем — навигация Palinka выключена (клавиши идут в инпут).
    Keypad.disable()

    // Enter — сохранить; Esc / Back (LG 461, Samsung 10009) — отмена.
    // Backspace (8) НЕ трогаем — это редактирование текста.
    onkey = function(e){
        if(e.keyCode === 13){ e.preventDefault(); e.stopPropagation(); close(true) }
        else if(e.keyCode === 27 || e.keyCode === 461 || e.keyCode === 10009){ e.preventDefault(); e.stopPropagation(); close(false) }
    }
    document.addEventListener('keydown', onkey, true)

    // Клик по затемнению (мимо бокса) — сохранить и закрыть.
    html.on('click', (e)=>{ if(e.target === html[0]) close(true) })

    setTimeout(()=>{
        try{
            field[0].focus()
            field[0].setSelectionRange(value.length, value.length)
        }catch(e){}
    }, 50)

    return {destroy: ()=> close(false)}
}

function destroy(){
    if(onkey){
        document.removeEventListener('keydown', onkey, true)
        onkey = null
    }
    if(html){
        html.remove()
        html = null
    }
}

export default {
    edit
}
