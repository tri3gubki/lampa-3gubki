import Constructor from '../interaction/constructor'
import Callback from './module/callback'
import MaskHelper from '../utils/mask'
import Arrays from '../utils/arrays'
import Lang from './lang'
import Router from './router'
import Storage from './storage/storage'

/**
 * Вкладки-категории Главной (редизайн владельца 2026-07-04): стеклянные
 * кнопки под зоной «Популярное». Выбор вкладки НЕ пересоздаёт активность:
 * шлём событие home_tab_switch — компонент Главной (components/main.js)
 * подменяет строки ниже вкладок на месте (Main.replaceFrom). Фокус остаётся
 * на нажатой пилюле, активность помечается классом здесь же.
 */

const TABS = [
    {key: 'continue',  title: ()=> Lang.translate('title_continue')},
    {key: 'downloads', title: ()=> Lang.translate('menu_downloads')},
    {key: 'movies',    title: ()=> Lang.translate('menu_movies')},
    {key: 'series',    title: ()=> Lang.translate('menu_tv')},
    {key: 'cartoons',  title: ()=> Lang.translate('menu_multmovie')},
    {key: 'anime',     title: ()=> Lang.translate('menu_anime')},
    // короткий ярлык (menu_history) — 9 пилюль должны влезать в ряд на 1080p;
    // полная страница остаётся «История просмотров» (title_history).
    {key: 'history',   title: ()=> Lang.translate('menu_history')},
    // Пилюли-КНОПКИ (перенесены из трея, владелец 2026-07-05): не вкладки —
    // нажатие сразу открывает модальное окно раздела, контент ниже не трогают.
    {key: 'favorite',  title: ()=> Lang.translate('settings_input_links'), page: ()=> Router.call('bookmarks', {title: Lang.translate('settings_input_links')})},
    {key: 'timetable', title: ()=> Lang.translate('title_timetable'),      page: ()=> Router.call('timetable', {title: Lang.translate('title_timetable')})}
]

const TabModule = {
    onCreate: function(){
        let tab    = this.data.tab
        let active = this.data.active

        this.html = $(`<div class="card selector home-tab${active ? ' home-tab--active' : ''}">
            <div class="home-tab__title"></div>
        </div>`)

        this.html.find('.home-tab__title').text(tab.title())

        // Элемент нужен onlyEnter-замыканию (переключение классов на месте).
        this.data.el = this.html
    },
    onDestroy: function(){
        this.data.el = null
    }
}

const TabMap  = { Card: TabModule, Callback }
const TabMask = new MaskHelper(Arrays.getKeys(TabMap))
class TabCard extends Constructor(TabMap) {}

// part(active) → thunk строки вкладок для parts_data Главной.
function part(active){
    let current = active

    return (call)=>{
        let results = TABS.map(t=>{
            let data = { id: 'tab:' + t.key, tab: t, active: t.key === active }
            data.params = {
                createInstance: (item)=> new TabCard(item),
                module: TabMask.only('Card', 'Callback'),
                emit: {
                    // Долгое нажатие на пилюлю — ПОЛНАЯ страница раздела
                    // (внутри свои подборки): Загрузки, категории (category),
                    // Продолжить/История (favorite). Владелец, 2026-07-04.
                    onlyLong: ()=>{
                        if(t.page) return t.page()

                        let src = Storage.field('source') || 'tmdb'
                        let PAGES = {
                            downloads: ()=> Router.call('downloads', {title: Lang.translate('title_downloads')}),
                            continue:  ()=> Router.call('favorite',  {title: Lang.translate('title_continue'), type: 'continued'}),
                            history:   ()=> Router.call('favorite',  {title: Lang.translate('title_history'),  type: 'history'}),
                            movies:    ()=> Router.call('category',  {title: Lang.translate('menu_movies'),    url: 'movie', source: src}),
                            series:    ()=> Router.call('category',  {title: Lang.translate('menu_tv'),        url: 'tv',    source: src}),
                            cartoons:  ()=> Router.call('category',  {title: Lang.translate('menu_multmovie'), url: 'movie', source: src, genres: 16}),
                            anime:     ()=> Router.call('category',  {title: Lang.translate('menu_anime'),     url: 'tv',    source: src, genres: 16, filter: { with_origin_country: 'JP' }})
                        }
                        if(PAGES[t.key]) PAGES[t.key]()
                    },
                    onlyEnter: ()=>{
                        // Кнопка-пилюля: открыть окно, вкладки не трогать.
                        if(t.page) return t.page()

                        if(t.key === current) return
                        current = t.key

                        // Белая пилюля — на выбранную (без перерисовки строки).
                        if(data.el){
                            let line = data.el.closest('.items-line')
                            line.find('.home-tab--active').removeClass('home-tab--active')
                            data.el.addClass('home-tab--active')
                        }

                        // Контент ниже подменит компонент Главной.
                        Palinka.Listener.send('home_tab_switch', {tab: t.key})
                    },
                    onlyFocus: ()=>{}
                }
            }
            return data
        })
        call({ results, title: '', params: { type: 'home-tabs' } })
    }
}

export default { part }
