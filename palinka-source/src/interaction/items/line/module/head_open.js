import Controller from '../../../../core/controller'
import Router from '../../../../core/router'

// Кликабельный + НАВИГИРУЕМЫЙ заголовок строки. Если у data есть .open
// ({component, ...params}) — заголовок становится отдельной фокус-точкой НАД рядом:
//  • мышь/тач/Enter по заголовку → открыть раздел (Router.call, как пункт меню);
//  • стрелка ВВЕРХ с любой карточки → фокус на заголовок (он «над» рядом);
//  • стрелка ВНИЗ с заголовка → назад на карточки этого же ряда;
//  • стрелка ВВЕРХ с заголовка → предыдущая строка; ВНИЗ с карточек → заголовок
//    следующей строки (head_target ставит родитель items/main).
// no-op, если .open не задан — на остальные строки не влияет.
export default {
    onCreate: function(){
        let open = this.data.open

        if(!open || !open.component) return

        let head = this.html.find('.items-line__head')

        if(!head) return

        head.addClass('selector items-line__head--open')

        head.on('hover:enter', ()=>{
            Router.call(open.component, open)
        })
    },

    // base.toggle() эмитит 'controller' ПЕРЕД Controller.add — оборачиваем up/down/
    // toggle так, чтобы заголовок стал отдельной вертикальной остановкой.
    onController: function(controller){
        if(!this.data.open || !this.data.open.component) return

        let head = this.html.find('.items-line__head')

        if(!head) return

        let origToggle = controller.toggle
        let origUp     = controller.up
        let origDown   = controller.down
        let origLeft   = controller.left
        let origRight  = controller.right

        let focusHead = ()=>{
            this.head_focused = true
            Controller.collectionSet(this.html)
            Controller.collectionFocus(head, this.html)
            this.emit('toggle')   // докрутить ряд в зону видимости
        }

        controller.toggle = ()=>{
            if(this.head_target){
                this.head_target = false
                focusHead()
            }
            else{
                this.head_focused = false
                origToggle()
            }
        }

        controller.up = ()=>{
            if(this.head_focused){ this.head_focused = false; origUp() }  // заголовок → пред. строка
            else focusHead()                                             // карточка → заголовок
        }

        controller.down = ()=>{
            if(this.head_focused){ this.head_focused = false; origToggle() } // заголовок → карточки
            else origDown()                                                 // карточка → след. строка
        }

        controller.left  = ()=>{ this.head_focused ? this.emit('left') : origLeft() }
        controller.right = ()=>{ if(!this.head_focused) origRight() }
    }
}
