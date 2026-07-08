import Api from '../core/api/api'
import Main from '../interaction/items/main'
import Background from '../interaction/background'
import Utils from '../utils/utils'
import Router from '../core/router'
import TMDB from '../core/api/sources/tmdb'

/**
 * Компонент главной страницы
 * @param {object} object - Параметры компонента
 * @return {object} - Экземпляр компонента
 */
function component(object){
    let comp = Utils.createInstance(Main, object)
    let next = null

    // Смена вкладки Главной (home_tabs): подменяем ТОЛЬКО строки ниже
    // вкладок (Main.replaceFrom) — активность не пересоздаётся, фокус
    // остаётся на пилюле, страница не мигает.
    let onTabSwitch = (e)=>{
        object.home_tab = e.tab   // состояние вкладки переживает back/restore

        TMDB.homeTabContent(e.tab, (outs)=>{
            let idx = comp.items ? comp.items.findIndex(it=> it.data && it.data.params && it.data.params.type === 'home-tabs') : -1
            if(idx < 0) return
            comp.replaceFrom(idx + 1, outs)
        })
    }

    comp.use({
        onCreate: function(){
            Palinka.Listener.follow('home_tab_switch', onTabSwitch)

            let nextCall = Api.main(object, this.build.bind(this), this.empty.bind(this))

            if(typeof nextCall == 'function') next = nextCall
        },
        onDestroy: function(){
            Palinka.Listener.remove('home_tab_switch', onTabSwitch)
        },
        onNext: function(resolve, reject){
            if(next){
                next(resolve.bind(this), reject.bind(this))
            }
            else reject.call(this)
        },
        onInstance: function(item, data){
            item.use({
                onMore: Router.call.bind(Router, 'category_full', data),
                onInstance: function(card, data){
                    card.use({
                        onEnter: Router.call.bind(Router, 'full', data),
                        onFocus: function(){
                            Background.change(Utils.cardImgBackground(data))
                        }
                    })
                }
            })
        }
    })

    return comp
}

export default component