import Template from "../../../interaction/template"
import Controller from '../../../core/controller'
import Select from '../../../interaction/select'
import Favorite from '../../../core/favorite'
import Lang from '../../../core/lang'

export default {
    onCreate: function(){
        this.html.find('.button--book').on('hover:enter',()=>{
            let status = Favorite.check(this.card)

            let label = (a)=>{
                Favorite.toggle(a.type, this.card)

                if(a.collect) Controller.toggle('content')
            }

            let items = ['book', 'like', 'wath', 'history'].map(type=>{
                return {
                    title: Lang.translate('title_' + type),
                    type: type,
                    checkbox: true,
                    checked: status[type]
                }
            })

            Select.show({
                // Без заголовка «Избранное» — компактное меню только из строк
                // (Select прячет шапку, когда title пустой).
                items: items,
                // Привязка к кнопке «Избранное» — окно поповером НАД ней (по левому
                // краю), как меню выбора качества/сезона и long-press в Загрузках,
                // а не оторванным дропдауном в углу.
                anchor: this.html.find('.button--book')[0],
                anchorAbove: true,
                onCheck: label,
                onSelect: label,
                onBack: ()=>{
                    Controller.toggle('content')
                },
                onDraw: (item, elem)=>{
                    if(elem.collect){
                        if(!false){
                            item.on('hover:enter', ()=>{
                                Select.close()

                                void 0
                            })
                        }
                    }
                }
            })
        })

        this.emit('updateFavorite')

        this.listenerFavorite = (e)=>{
            if(e.target == 'favorite'){
                if(e.card){
                    if(e.card.id == this.card.id) this.emit('updateFavorite')
                }
                else this.emit('updateFavorite')
            }
        }

        Palinka.Listener.follow('state:changed', this.listenerFavorite)
    },
    onUpdateFavorite: function(){
        let status = Favorite.check(this.card)
        let any    = Favorite.checkAnyNotHistory(status)

        $('.button--book path', this.html).attr('fill', any ? 'currentColor' : 'transparent')
    },
    onDestroy: function(){
        Palinka.Listener.remove('state:changed', this.listenerFavorite)
    }
}