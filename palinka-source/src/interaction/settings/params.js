import Storage from '../../core/storage/storage'
import Arrays from '../../utils/arrays'
import Input from './input'
import Platform from '../../core/platform'
import Select from '../select'
import Controller from '../../core/controller'
import Subscribe from '../../utils/subscribe'
import Lang from '../../core/lang'

let values   = {}
let defaults = {}
let listener = Subscribe()

/**
 * Запуск
 */
function init(){
    select('navigation_type', {
        'controll': '#{settings_param_navigation_remote}',
        'mouse': '#{settings_param_navigation_mouse}',
        'touch': '#{settings_param_navigation_touch}',
    }, Platform.is('browser') || Platform.desktop() ? 'mouse' : Platform.screen('mobile') ? 'touch' : 'controll')


    select('tmdb_lang',Lang.codes(),'ru')

    // баг со старыми телеками, неправильно работает Utils.protocol()
    // let agent = navigator.userAgent.toLowerCase()
    // let versi = agent.match(/chrome\/(\d+)/)

    // versi = versi ? parseInt(versi[1]) : 60
    // versi = isNaN(versi) ? 60 : versi

    select('protocol', {
        'http': '#{settings_param_no}',
        'https': '#{settings_param_yes}',
    }, 'https')

    trigger('request_caching', Platform.is('orsay') || Platform.is('netcast') ? false : true)
}

/**
 * Переключатель
 * @param {string} name - название
 * @param {boolean} value_default - значение по дефолту
 */
function trigger(name,value_default){
    values[name] = {
        'true':'#{settings_param_yes}',
        'false':'#{settings_param_no}'
    }

    defaults[name] = value_default
}

/**
 * Выбрать
 * @param {string} name - название
 * @param {{key:string}} select_data - значение
 * @param {string} select_default_value - значение по дефолту
 */
function select(name, select_data, select_default_value){
    values[name] = select_data

    defaults[name] = select_default_value
}

/**
 * Биндит события на элемент
 * @param {object} elems
 */
function bind(elems, elems_html){
    elems.on('hover:enter',(event)=>{
        let elem = $(event.target)
        let type = elem.data('type')
        let name = elem.data('name')
        let onChange = elem.data('onChange')

        if(type == 'toggle'){
            let params   = values[name]
            let keys     = Arrays.isArray(params) ? params : Arrays.getKeys(params),
			    value    = Storage.get(name,defaults[name]) + '',
			    position = keys.indexOf(value)

                position++

                if(position >= keys.length) position = 0

                position = Math.max(0,Math.min(keys.length - 1, position))

                value = keys[position]

                Storage.set(name,value)

                update(elem,elems,elems_html)

                if(onChange) onChange(value)
        }

        if(type == 'input'){
            Input.edit({
                elem: elem,
                name: name,
                nomic: true,
                value: elem.data('string') ? window.localStorage.getItem(name) || defaults[name] : Storage.get(name,defaults[name]) + ''
            },(new_value)=>{
                Storage.set(name,new_value)

                update(elem,elems,elems_html)

                if(onChange) onChange(new_value)
            })
        }

        if(type == 'button'){
            listener.send('button',{
                name: name
            })

            if(onChange) onChange()
        }

        if(type == 'add'){
            Input.edit({
                value: '',
            },(new_value)=>{
                if(new_value && Storage.add(name, new_value)){
                    displayAddItem(elem, new_value)

                    listener.send('update_scroll')
                }
            })
        }

        if(type == 'select'){
            let params   = values[name]
            let value    = Storage.get(name,defaults[name]) + ''
            let items    = []

            for(let i in params){
                items.push({
                    title: Lang.translate(params[i]),
                    value: i,
                    selected: i == value
                })
            }

            let enabled = Controller.enabled().name

            Select.show({
                items: items,
                onBack: ()=>{
                    Controller.toggle(enabled)
                },
                onSelect: (a)=>{
                    Storage.set(name,a.value)

                    update(elem,elems,elems_html)

                    Controller.toggle(enabled)

                    if(onChange) onChange(a.value)
                }
            })
        }
    }).on('hover:hover hover:touch',(e)=>{
        Navigator.focused(e.target)
    }).each(function(){
        if(!$(this).data('static')) update($(this),elems,elems_html)
    })

    if(elems.eq(0).data('type') == 'add'){
        displayAddList(elems.eq(0))
    }
}

/**
 * Добавить дополнительное полу
 * @param {object} elem
 * @param {object} element
 */
function displayAddItem(elem, element){
    let name  = elem.data('name')
    let item  = $('<div class="settings-param selector"><div class="settings-param__name">'+element+'</div>'+'</div>')

    item.on('hover:long',()=>{
        let list = Storage.get(name,'[]')

        Arrays.remove(list, element)

        Storage.set(name, list)

        item.css({opacity: 0.5})
    })

    elem.after(item)
}

/**
 * Вывести дополнительные поля
 * @param {object} elem
 */
function displayAddList(elem){
    let list = Storage.get(elem.data('name'),'[]')

    list.forEach(element => {
        displayAddItem(elem, element)
    })

    listener.send('update_scroll')
}

/**
 * Обновляет значения на элементе
 * @param {object} elem
 */
function update(elem,elems,elems_html){
    let name = elem.data('name')

    let key = elem.data('string') ? window.localStorage.getItem(name) || defaults[name] : Storage.get(name, defaults[name] + '')
    let val = typeof values[name] == 'string' ? key : values[name][key] || values[name][defaults[name]]
    let plr = elem.attr('placeholder')

    if(!val && plr) val = plr

    elem.find('.settings-param__value').text(Lang.translate(val))

    let children = elem.data('children')

    if(children){
        let parent = elems_html ? elems_html.find('[data-parent="'+children+'"]') : elems.filter('[data-parent="'+children+'"]')
        let value  = elem.data('children-value')
        let visibl = value ? Storage.field(name) !== value : !Storage.field(name)

        if(elem.data('children-reverse')) visibl = !visibl

        parent.toggleClass('hide',visibl)

        parent.filter('[data-visible-value]').each(function(){
            $(this).toggleClass('hide', $(this).data('visible-value') !== key)
        })

        parent.filter('[data-visible-value-in]').each(function() {
            const valueStr = this.getAttribute('data-visible-value-in');
            const valueList = valueStr.split(',').map(function (item) {
                return item.trim().toLowerCase();
            });

            let isVisible = false;
            for (let i = 0; i < valueList.length; i++) {
                if (key.toLowerCase().indexOf(valueList[i]) !== -1) {
                    isVisible = true;
                    break;
                }
            }

            $(this).toggleClass('hide', !isVisible);
        });

        listener.send('update_scroll_position')
    }
}

/**
 * Получить значение параметра
 * @param {string} name
 * @returns *
 */
function field(name){
    return Storage.get(name, defaults[name] + '')
}


/**
 * Добовляем селекторы
 */
select('interface_size',{
    'small': '#{settings_param_interface_size_small}',
    'normal': '#{settings_param_interface_size_normal}',
    'bigger': '#{settings_param_interface_size_bigger}'
},'normal')

select('navigation_type', {
    'controll': '#{settings_param_navigation_remote}',
    'mouse': '#{settings_param_navigation_mouse}',
    'touch': '#{settings_param_navigation_touch}',
}, 'controll')

// poster_size зашит на 'w500' (UI скрыт). Сам ключ в Storage оставлен —
// его читают core/api/sources/tmdb.js и components/full/start.js.
select('poster_size',{
    'w500': '#{settings_param_poster_quality_high}'
},'w500')

select('background_type',{
    'complex': '#{settings_param_background_complex}',
    'simple': '#{settings_param_background_simple}',
    'poster': '#{settings_param_background_image}',
},'simple')

select('pages_save_total',{
    '1': '1',
    '2': '2',
    '3': '3',
    '4': '4',
    '5': '5',
    '10': '10',
    '20': '20',
},'5')

select('torrserver_use_link',{
    'one': '#{settings_param_link_use_one}',
    'two': '#{settings_param_link_use_two}'
},'one')

select('parse_timeout',{
    '15': '15',
    '30': '30',
    '60': '60',
    '90': '90',
    '120': '120'
},'15')

select('start_page', {
    'main': '#{title_main}',
    'favorite@bookmarks': '#{settings_input_links}',
    'favorite@history': '#{title_history}',
    // 'mytorrents' убран — страница «Торренты» скрыта (см. menu.js).
    'last': '#{title_last}'
}, 'main')

select('card_views_type', {
    'preload': '#{settings_param_card_view_load}',
    'view': '#{settings_param_card_view_all}'
}, 'preload')

select('card_interfice_type', {
    'old': '#{settings_param_card_interface_old}',
    'new': '#{settings_param_card_interface_new}'
}, 'new')



/**
 * Добовляем триггеры
 */
trigger('animation',true)
trigger('background',true)
trigger('torrserver_savedb',false)
trigger('torrserver_preload', true)
trigger('cloud_use',false)
trigger('account_use',false)
trigger('torrserver_auth',false)
trigger('proxy_other', true)
trigger('helper', true)
trigger('card_episodes', true)
trigger('card_interfice_poster', true)
trigger('black_style', false)
trigger('hide_outside_the_screen', true)
trigger('card_interfice_cover', true)
trigger('cache_images', false)
trigger('adult_content_view', false)


/**
 * Добовляем поля
 */
select('prowlarr_url','','');
select('kinozal_username','','')
select('kinozal_password','','')
select('torrserver_url','','')
select('torrserver_url_two','','')
select('torrserver_login','','')
select('torrserver_password','','')
select('parser_website_url','','')
select('cloud_token','','')
select('account_email','','')
select('account_password','','')
select('device_name','','Palinka')

export default {
    listener,
    init,
    bind,
    update,
    field,
    select,
    trigger,
    values: values,
    defaults: defaults
}
