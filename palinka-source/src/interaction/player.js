import Video from './player/video'
import Panel from './player/panel'
import Info from './player/info'
import Controller from '../core/controller'
import Template from './template'
import Utils from '../utils/utils'
import Playlist from './player/playlist'
import Storage from '../core/storage/storage'
import Platform from '../core/platform'
import Torserver from './torserver'
import StateSync from './state_sync'
import Android from '../core/android'
import Select from './select'
import Modal from './modal'
import Settings from './settings/settings'
import Subscribe from '../utils/subscribe'
import Noty from '../interaction/noty'
import Lang from '../core/lang'
import Arrays from '../utils/arrays'
import Background from './background'
import Footer from './player/footer'
import Segments from './player/segments'
import ExternalPlayer from '../core/externalPlayer.js'

let html
let listener = Subscribe()

let callback
let work = false
let launch_player
let timer_ask
let timer_save
let wait_for_loading_url = false
let wait_loading = false
let wait_for_disclaimer = false
let is_opened = false
let show_disclaimer = false

let preloader = {
    wait: false
}

let viewing = {
    time: 0,
    difference: 0,
    current: 0
}

/**
 * Подписываемся на события
 */

function init(){
    Panel.init()
    Video.init()
    Info.init()
    Footer.init()

    html = Template.get('player')
    html.append(Video.render())
    html.append(Panel.render())
    html.append(Info.render())
    html.append(Footer.render())

    let timer_hide_cursor

    html.on('mousemove',()=>{
        if(Storage.field('navigation_type') == 'mouse' && !Utils.isTouchDevice()) Panel.mousemove()

        html.css('cursor','auto')

        clearTimeout(timer_hide_cursor)

        timer_hide_cursor = setTimeout(()=>{
            html.css('cursor','none')
        },3000)
    })

    /** Следим за обновлением времени */
    Video.listener.follow('timeupdate',(e)=>{
        Panel.update('time',Utils.secondsToTime(e.current | 0,true))
        Panel.update('timenow',Utils.secondsToTime(e.current || 0))
        Panel.update('timeend',Utils.secondsToTime(e.duration || 0))
        Panel.update('position', (e.current / e.duration * 100) + '%')


        if(work && work.timeline && !work.timeline.waiting_for_user && !work.timeline.stop_recording && e.duration){
            // Резюм убран (W8.4): все плей-флоу ставят no_resume → к месту остановки
            // не перематываем, играем с начала, только пишем прогресс (для индикатора).
            // (Настройка player_timecode удалена — гейтит исключительно no_resume.)
            if(!work.timeline.continued && !work.no_resume){
                let exact = parseFloat(work.timeline.time + '')
                    exact = isNaN(exact) ? 0 : parseFloat(exact.toFixed(3))

                let prend = e.duration - 15,
                    posit = exact > 0 && exact < e.duration ? exact : Math.round(e.duration * work.timeline.percent / 100)

                if(posit > 10 && work.timeline.percent < 90) Video.to(posit > prend ? prend : posit)

                work.timeline.continued = true
            }
            else{
                work.timeline.percent  = Math.round(e.current / e.duration * 100)
                work.timeline.time     = e.current
                work.timeline.duration = e.duration
            }
        }

        viewing.difference = e.current - viewing.current

        viewing.current = e.current

        if(viewing.difference > 0 && viewing.difference < 3) viewing.time += viewing.difference
    })

    /** Буферизация видео */
    Video.listener.follow('progress',(e)=>{
        Panel.update('peding',e.down)
    })

    /** Может ли плеер начать играть */
    Video.listener.follow('canplay',(e)=>{
        Panel.canplay()
    })

    /** Плей видео */
    Video.listener.follow('play',(e)=>{
        Panel.update('play')

        Panel.rewind()
    })

    /** Пауза видео */
    Video.listener.follow('pause',(e)=>{
        Panel.update('pause')
    })

    /** Перемотка видео */
    Video.listener.follow('rewind', (e)=>{
        Panel.rewind()
    })

    /** Видео было завершено */
    Video.listener.follow('ended', (e)=>{
        if(Storage.field('playlist_next') && !$('body').hasClass('selectbox--open')) Playlist.next()
    })

    /** Дорожки полученые из видео */
    Video.listener.follow('tracks', (e)=>{
        if(!work.voiceovers) Panel.setTracks(e.tracks)
    })

    /** Субтитры полученые из видео */
    Video.listener.follow('subs', (e)=>{
        Panel.setSubs(e.subs)
    })

    /** Качество видео в m3u8 */
    Video.listener.follow('levels', (e)=>{
        Panel.setLevels(e.levels, e.current)
    })

    /** Размер видео */
    Video.listener.follow('videosize', (e)=>{
        Info.set('size', e)
    })

    /** Ошибка при попытки возпроизвести */
    Video.listener.follow('error', (e)=>{
        if(work){
            Info.set('error', e.error)

            if(e.fatal && work.url_reserve){
                Video.destroy(true)

                Video.url(work.url_reserve, true)

                delete work.url_reserve
            }

            if(e.fatal && work.error) work.error(work, (reserve_url)=>{
                Video.destroy(true)

                Video.url(reserve_url, true)
            })
        }
    })

    Video.listener.follow('translate',(e)=>{
        Panel.updateTranslate(e.where, e.translate)
    })

    Video.listener.follow('loadeddata',()=>{
        if(Video.video().duration < 60*3 && work.need_check_live_stream){
            Panel.hideRewind()
        }
    })

    /** Сбросить (продолжить) */
    Video.listener.follow('reset_continue', (e)=>{
        if(work && work.timeline && !work.timeline.continued_bloc) work.timeline.continued = false
    })

    /** Перемотка мышкой */
    Panel.listener.follow('mouse_rewind',(e)=>{
        let vid = Video.video()

        if(vid && vid.duration){
            if(!Platform.screen('mobile')) e.time.removeClass('hide').text(Utils.secondsToTime(vid.duration * e.percent)).css('left',(e.percent * 100)+'%')

            if(e.method == 'click'){
                Video.to(vid.duration * e.percent)
            }
        }
    })

    /** Плей/Пауза */
    Panel.listener.follow('playpause',(e)=>{
        Video.playpause()

        if(Platform.screen('mobile')) Panel.rewind()
    })

    /** Нажали на плейлист */
    Panel.listener.follow('playlist',(e)=>{
        Playlist.show()
    })

    /** Изменить размер видео */
    Panel.listener.follow('size',(e)=>{
        Video.size(e.size)

        Storage.set('player_size',e.size)
    })

    /** Изменить скорость видео */
    Panel.listener.follow('speed',(e)=>{
        Video.speed(e.speed)

        Storage.set('player_speed',e.speed)
    })

    /** Предыдущая серия */
    Panel.listener.follow('prev',(e)=>{
        Playlist.prev()
    })

    /** Следуюшия серия */
    Panel.listener.follow('next',(e)=>{
        Playlist.next()
    })

    /** Перемотать назад */
    Panel.listener.follow('rprev',(e)=>{
        Video.rewind(false)
    })

    /** Перемотать далее */
    Panel.listener.follow('rnext',(e)=>{
        Video.rewind(true)
    })

    /** Показать/скрыть субтитры */
    Panel.listener.follow('subsview',(e)=>{
        Video.subsview(e.status)
    })

    /** Состояние панели, скрыта или нет */
    Panel.listener.follow('visible',(e)=>{
        Info.toggle(e.status)
        Video.normalizationVisible(e.status)
        html.toggleClass('player--panel-visible', e.status)
    })

    /** К началу видео */
    Panel.listener.follow('to_start',(e)=>{
        Video.to(0)
    })

    /** К концу видео */
    Panel.listener.follow('to_end',(e)=>{
        if(Playlist.canNext()){
            Video.pause()

            if(work && work.timeline){
                work.timeline.waiting_for_user = true
                work.timeline.percent  = 100
                work.timeline.time     = work.timeline.duration || 0
            }

            Playlist.next()
        }
        else{
            Video.to(-1)
        }
    })

    /** На весь экран */
    Panel.listener.follow('fullscreen',()=>{
        Utils.toggleFullscreen()
    })

    /** Картинка в картинке */
    Panel.listener.follow('pip',(e)=>{
        Video.togglePictureInPicture()
    })

    /** Переключили качеcтво видео */
    Panel.listener.follow('quality',(e)=>{
        // Сохраняем выбранную дорожку/сабы ДО пересоздания потока (как при
        // переключении серии): panel пишет выбор только в живые объекты
        // дорожек, без saveParams смена качества сбрасывала озвучку на первую.
        Video.saveParams()

        Video.destroy(true)

        if(work){
            work.quality_switched = e.name
            work.url = e.url
        }

        Video.url(e.url, true)

        if(work && work.timeline){
            work.timeline.continued = false
            work.timeline.continued_bloc = false
        }
    })

    /** Переключили поток */
    Panel.listener.follow('flow',(e)=>{
        Video.saveParams() // дорожка/сабы переживают смену потока (см. quality)

        Video.destroy(true)

        Video.url(e.url, true)

        if(work && work.timeline){
            work.url = e.url

            if(work.timeline){
                work.timeline.continued = false
                work.timeline.continued_bloc = false
            }
        }
    })

    // Broadcast (CUB-share) удалён — кнопка «Отправить» в плеере
    // больше ни во что не открывает.

    /** Событие на переключение серии */
    Playlist.listener.follow('select',(e)=>{
        let type = typeof e.item.url
        let call = ()=>{
            let params = Video.saveParams()

            destroy()

            e.item.continue_play = true

            Playlist.set(Playlist.get()) //надо повторно отправить, чтобы появилась кнопка плейлиста

            play(e.item)

            Video.setParams(params)

            if(e.item.callback) e.item.callback()

            if(Torserver.ip() && e.item.url.indexOf(Torserver.ip()) > -1) Info.set('stat',e.item.url)

            Playlist.active()

            Panel.showNextEpisodeName({playlist: Playlist.get(), position: Playlist.position()})
        }

        if(type == 'string') call()
        if(type == 'function' && !wait_for_loading_url){
            Info.loading()

            wait_for_loading_url = true

            e.item.url(call)
        } 
    })

    /** Установить название следующей серии */
    Playlist.listener.follow('set',Panel.showNextEpisodeName)

    /** Прослушиваем на сколько загрузилось, затем запускаем видео */
    Info.listener.follow('stat',(e)=>{
        if(preloader.wait){
            let pb = e.data.preloaded_bytes || 0,
                ps = e.data.preload_size || 0
            
            let progress = Math.min(100,((pb * 100) / ps ))

            Panel.update('timenow',Math.round(progress) + '%')
            Panel.update('timeend',100 + '%')

            Panel.update('peding',progress + '%')

            if(progress >= 90 || isNaN(progress)){
                Panel.update('peding','0%')

                preloader.wait = false
                preloader.call()
            }
        }
    })
}

/**
 * Главный контроллер
 */
function toggle(){
    Controller.add('player',{
        invisible: true,
        toggle: ()=>{
            Panel.hide()
        },
        up: ()=>{
            Panel.toggle()
        },
        down: ()=>{
            Panel.toggle()
        },
        right: ()=>{
            
            Video.rewind(true)
        },
        left: ()=>{
            
            Video.rewind(false)
        },
        enter: ()=>{
            
            Video.playpause()
        },
        playpause: () => {
            Video.playpause()
        },
        play: () => {
            Video.play()
        },
        pause: () => {
            Video.pause()
        },
        rewindForward: () => {
            Video.rewind(true)
        },
        rewindBack: () => {
            Video.rewind(false)
        },
        stop: backward,
        back: backward
    })

    Controller.add('player-loading',{
        invisible: true,
        toggle: ()=>{
            Controller.clear()
            
            Panel.show()
        },
        back: backward
    })

    Controller.toggle('player')
}

/**
 * Вызвать событие назад
 */

/**
 * Закрыть плеер
 * @doc
 * @name close
 * @alias Player
 */

function backward(){
    destroy()

    // callback (Player.callback) сам решает, какому контроллеру вернуть
    // фокус после плеера. Раньше Controller.toggle('content') шёл БЕЗУСЛОВНО
    // после callback'а и перетирал его выбор — на странице фильма
    // контроллера 'content' нет, фокус терялся. Теперь 'content' —
    // только дефолт для плеера без callback'а (трейлеры и т.п.).
    if(callback) callback()
    else Controller.toggle('content')

    callback = false
}

/**
 * Уничтожить плеер
 */
function destroy(){
    saveTimeView()

    // Кросс-девайс синхронизация (P4): позиция просмотра уже записана локально
    // через saveTimeView → дозаливаем её на сервер НЕМЕДЛЕННО (не ждём дебаунс),
    // чтобы короткий просмотр+закрытие синкался на другие устройства.
    StateSync.flush('timeline')

    if(work.viewed) work.viewed(viewing.time)

    clearTimeout(timer_ask)
    clearInterval(timer_save)

    if(work.timeline) work.timeline.stop_recording = false

    work = false

    preloader.wait = false
    preloader.call = null

    wait_for_loading_url = false
    wait_loading = false
    wait_for_disclaimer = false

    viewing.time       = 0
    viewing.difference = 0
    viewing.current    = 0

    html.removeClass('player--ios')
    html.removeClass('player--panel-visible')
    html.removeClass('player--loading')


    Video.destroy()

    Video.clearParamas()

    Panel.destroy()

    Info.destroy()

    Footer.destroy()

    html.detach()

    is_opened = false

    Background.theme('reset')

    $('body').removeClass('player--viewing')

    if($('body').hasClass('selectbox--open')) Select.hide()

    listener.send('destroy',{})
}

/**
 * Запустить webos плеер
 * @param {Object} params 
 */
function runWebOS(params){
    webOS.service.request("luna://com.webos.applicationManager", {
        method: "launch",
        parameters: { 
            "id": params.need, 
            "params": {
                "payload":[
                    {
                        "fullPath": params.url,
                        "artist":"",
                        "subtitle":"",
                        "dlnaInfo":{
                            "flagVal":4096,
                            "cleartextSize":"-1",
                            "contentLength":"-1",
                            "opVal":1,
                            "protocolInfo":"http-get:*:video/x-matroska:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000",
                            "duration":0
                        },
                        "mediaType":"VIDEO",
                        "thumbnail":"",
                        "deviceType":"DMR",
                        "album":"",
                        "fileName": params.name,
                        "lastPlayPosition": params.position
                    }
                ]
            }
        },
        onSuccess: function () {
            console.log('Player', 'The app is launched');
        },
        onFailure: function (inError) {
            console.log('Player', "Failed to launch the app ("+params.need+"): ", "[" + inError.errorCode + "]: " + inError.errorText);

            if(params.need == 'com.webos.app.photovideo'){
                params.need = 'com.webos.app.smartshare'

                runWebOS(params)
            }
            if(params.need == 'com.webos.app.smartshare'){
                params.need = 'com.webos.app.mediadiscovery'

                runWebOS(params)
            }
        }
    });
}

/**
 * Показать предзагрузку торрента
 * @param {Object} data 
 * @param {Function} call 
 */
function preload(data, call){
    data.url = data.url.replace('&preload','&play')

    return call()
}

/**
 * Спросить продолжать ли просмотр
 */
function ask(){
    // no_resume (qbit-флоу): резюм убран — диалог «продолжить» не показываем.
    if(work && work.no_resume) return

    if(work && work.timeline && work.timeline.percent){
        work.timeline.waiting_for_user = false

        if(Storage.field('player_timecode') == 'ask'){
            work.timeline.waiting_for_user = true

            Select.show({
                items: [
                    {
                        title: Lang.translate('player_start_from') + ' ' + Utils.secondsToTime(work.timeline.time)+'?',
                        yes: true
                    },
                    {
                        title: Lang.translate('settings_param_no')
                    }
                ],
                onBack: ()=>{
                    work.timeline.continued = true
                    work.timeline.continued_bloc = true

                    toggle()

                    clearTimeout(timer_ask)
                },
                onSelect: (a)=>{
                    work.timeline.waiting_for_user = false

                    if(!a.yes){
                        work.timeline.continued = true
                        work.timeline.continued_bloc = true
                    } 

                    toggle()

                    clearTimeout(timer_ask)
                }
            })

            clearTimeout(timer_ask)

            timer_ask = setTimeout(()=>{
                work.timeline.continued = true
                work.timeline.continued_bloc = true

                Select.hide()
                
                toggle()
            },8000)
        }
    }
}

/**
 * Сохранить отметку просмотра
 */
function saveTimeView(){
    if(work.timeline && work.timeline.handler && !work.timeline.stop_recording) work.timeline.handler(work.timeline.percent, work.timeline.time, work.timeline.duration)
}

/**
 * Сохранять отметку просмотра каждые 2 минуты
 */
function saveTimeLoop(){
    // Сбрасываем прежний интервал ПЕРЕД установкой: ready-обработчик может
    // сработать повторно за одну сессию (смена качества/источника) и без сброса
    // заводил второй параллельный таймер → лишние записи прогресса каждые 2 мин.
    clearInterval(timer_save)
    if(work.timeline && !work.timeline.stop_recording){
        timer_save = setInterval(saveTimeView,1000*60*2)
    }
}

function locked(data, call){
    let name = Controller.enabled().name

    if(data.locked){
                    Controller.toggle(name)
        
    }
    call()
}

function externalPlayer(player_need, data, players){
    let player   = Storage.field(player_need)
    let url      = encodeURIComponent(data.url.replace('&preload','&play'))
    let _url     = encodeURI(data.url.replace('&preload','&play'))
    let furl     = data.url.replace('&preload','&play')
    let playlist = data.playlist ? encodeURIComponent(JSON.stringify(data.playlist)) : ''
    let segments = data.segments ? encodeURIComponent(JSON.stringify(data.segments)) : ''

    for(let p in players){
        players[p] = players[p].replace('${url}', url).replace('${_url}', _url).replace('${furl}', furl).replace('${playlist}', playlist).replace('${segments}', segments)
    }

    return players[player]
}

function needInnerPlayerDisclaimer(player_need){
    return (Storage.field(player_need) == 'inner' || launch_player == 'inner') && Platform.is('apple_tv') && !show_disclaimer
}

function showInnerPlayerDisclaimer(call){
    wait_for_disclaimer = true
    show_disclaimer = true

    function openPlayerSettingSidebar(){
        let openPlayer = (event)=>{
            if(event.name !== 'player') return

            Settings.listener.remove('open', openPlayer)

            if(!Controller.enabled() || Controller.enabled().name !== 'settings_component'){
                Controller.toggle('settings_component')
            }

            let player_field = event.body.find('[data-name="player"]')

            if(player_field.length) player_field.trigger('hover:enter')
        }

        Settings.listener.follow('open', openPlayer)

        Controller.toggle('settings')
        Settings.create('player')
    }

    Modal.open({
        title: Lang.translate('inner_player_disclaimer_title'),
        size: 'small',
        scroll: {
            nopadding: true
        },
        html: $('<div class="about">' + Lang.translate('inner_player_disclaimer_text') + '</div>'),
        buttons: [
            {
                name: Lang.translate('confirm'),
                onSelect: ()=>{
                    wait_for_disclaimer = false
                    Modal.close()
                    call()
                }
            },
            {
                name: Lang.translate('inner_player_disclaimer_change_player'),
                onSelect: ()=>{
                    wait_for_disclaimer = false
                    Modal.close()
                    openPlayerSettingSidebar()
                }
            }
        ],
        onBack: ()=>{
            wait_for_disclaimer = false
            Modal.close()
        }
    })
}

function start(data, need, inner){
    // Один селект 'player' для всего контента — раздельных
    // player_torrent / player_iptv больше нет.
    let player_need = 'player'
    // external-only: встроенный плеер убран из выбора. Все пути, которые раньше
    // открывали встроенный (`launchInner`) — явный выбор, фоллбэк при неустановленном
    // внешнем, общий фоллбэк — теперь показывают подсказку «выбери/установи внешний
    // плеер». Внешние/нативные ветки (Android intent, webOS/Tizen native, Apple-схемы)
    // отрабатывают ВЫШЕ и сюда не доходят. (Код inner-плеера снесём отдельной Фазой B.)
    let launchInner = ()=>{
        Noty.show(Lang.translate('player_none_text'))
        listener.send('external', data)
    }

    if(data.launch_player) launch_player = data.launch_player

    // Гейт: если плеер не выбран — показываем тост-подсказку снизу и
    // выходим. YouTube-трейлеры и явно запрошенный inner
    // (data.launch_player='inner') пропускаем — они не зависят от настройки.
    if(Storage.field(player_need) == 'none' && launch_player != 'inner' && launch_player != 'palinka' && !Video.verifyTube(data.url)){
        Noty.show(Lang.translate('player_none_text'))
        listener.send('external', data)
        return
    }

    // Явный inner-форс через data.launch_player (трейлеры, manual call)
    if(launch_player == 'palinka' || launch_player == 'inner' || Video.verifyTube(data.url)){
        launchInner()
        return
    }

    // Если выбран 'inner' в настройках — встроенный, без внешнего
    if(Storage.field(player_need) == 'inner'){
        launchInner()
        return
    }

    if(Platform.is('apple')){
        // 'ios' = нативный плеер Safari (всё ещё через <video>)
        if(Storage.field(player_need) == 'ios'){
            html.addClass('player--ios')
            launchInner()
            return
        }

        let external_url = externalPlayer(player_need, data, {
            vlc:         'vlc://${furl}',
            nplayer:     'nplayer-${furl}',
            infuse:      'infuse://x-callback-url/play?url=${url}',
            senplayer:   'senplayer://x-callback-url/play?url=${url}',
            vidhub:      'open-vidhub://x-callback-url/open?&url=${url}',
            svplayer:    'svplayer://x-callback-url/stream?url=${url}',
            tracyplayer: 'tracy://open?url=${url}'
        })

        if(external_url){
            listener.send('external', data)
            window.location.assign(external_url)
            return
        }

        // Fallback — внешний не сработал
        launchInner()
        return
    }

    if(Platform.macOS()){
        let external_url = externalPlayer(player_need, data, {
            mpv:    'mpv://${_url}',
            iina:   'iina://weblink?url=${url}',
            nplayer:'nplayer-${_url}',
            infuse: 'infuse://x-callback-url/play?url=${url}'
        })

        if(external_url){
            listener.send('external', data)
            window.location.assign(external_url)
            return
        }

        launchInner()
        return
    }

    if(Platform.is('apple_tv')){
        let apple_tv_client = Storage.field('apple_tv_client') ?? 'palinka';
        let external_url = externalPlayer(player_need, data, {
            vlc:         'vlc-x-callback://x-callback-url/stream?url=${url}',
            infuse:      `infuse://x-callback-url/play?x-success=${apple_tv_client}://infuseDidFinish&x-error=${apple_tv_client}://infuseDidFail&url=\${url}&playlist=\${playlist}`,
            senplayer:   'SenPlayer://x-callback-url/play?url=${url}',
            vidhub:      'open-vidhub://x-callback-url/open?url=${url}',
            svplayer:    'svplayer://x-callback-url/stream?url=${url}',
            tracyplayer: 'tracy://open?url=${url}',
            tvospro:     'palinka://video?player=tvospro&src=${url}&playlist=${playlist}&segments=${segments}',
            tvos:        'palinka://video?player=tvos&src=${url}&playlist=${playlist}&segments=${segments}',
            tvosl:       'palinka://video?player=tvosav&src=${url}&playlist=${playlist}&segments=${segments}',
            tvosSelect:  'palinka://video?player=lists&src=${url}&playlist=${playlist}&segments=${segments}'
        })

        if(external_url){
            listener.send('external', data)
            window.location.assign(external_url)
            return
        }

        launchInner()
        return
    }

    if(Platform.is('webos') && (Storage.field(player_need) == 'webos' || launch_player == 'webos')){
        runWebOS({
            need: 'com.webos.app.photovideo',
            url: data.url.replace('&preload','&play'),
            name: data.path || data.title,
            position: (!data.no_resume && data.timeline) ? (data.timeline.time || -1) : -1
        })

        listener.send('external', data)
        return
    }

    if(Platform.is('android') && (Storage.field(player_need) == 'android' || launch_player == 'android' || data.torrent_hash)){
        data.url   = data.url.replace('&preload','&play')
        data.title = Utils.clearHtmlTags(data.title || '').trim()

        if(data.playlist && Array.isArray(data.playlist)){
            data.playlist = data.playlist.filter(p=>typeof p.url == 'string')

            data.playlist.forEach(a=>{
                a.url   = a.url.replace('&preload','&play')
                a.title = Utils.clearHtmlTags(a.title || '').trim()
            })
        }

        data.position = (!data.no_resume && data.timeline) ? (data.timeline.time || -1) : -1

        Android.openPlayer(data.url, data)
        listener.send('external', data)
        return
    }

    if(Platform.desktop() && Storage.field(player_need) == 'other'){
        const path = Storage.field('player_nw_path')
        const supportedTypes = Object.values(ExternalPlayer.PLAYER_TYPES)
        const detectedType = supportedTypes.find(type => path.toLowerCase().indexOf(type) !== -1)

        const url = data.url.replace('&preload','&play')
        if(detectedType){
            ExternalPlayer.openPlayer(url, data, {
                type: detectedType,
                fullscreen: Storage.field('player_external_fullscreen')
            })
        }
        else{
            const file = require('fs')
            if(file.existsSync(path)){
                const spawn = require('child_process').spawn
                spawn(path, [encodeURI(url)])
            }
            else{
                Noty.show(Lang.translate('player_not_found') + ': ' + path)
            }
        }
        listener.send('external', data)
        return
    }

    // Фолбек — встроенный (если ни одна ветка не сработала)
    launchInner()
}

/**
 * Получить URL по качеству видео
 * @doc
 * @name getUrlQuality
 * @alias Player
 * @param {object} quality JSON({"480p": "http://example/video.mp4", "720p": {"url": "http://example/video.mp4", "label": "HD"}, "1080p": {"label": "FHD", "call": "{function} - вызвать при выборе"}})
 * @param {boolean} set_better установить лучшее качество, если нет дефолтного
 * @returns {string} URL
 */

function getUrlQuality(quality, set_better = true){
    if(typeof quality !== 'object') return ''

    let url = ''
    
    for(let q in quality){
        let qa = quality[q]
        let qu = typeof qa == 'object' ? qa.url : typeof qa == 'string' ? qa : ''

        if(parseInt(q) == Storage.field('video_quality_default') && qu) return qu
    }
    
    if(!url && set_better){
        let sort_quality = Arrays.getKeys(quality)

        sort_quality.sort(function(a, b) {
            return parseInt(b) - parseInt(a)
        })

        sort_quality.forEach(q=>{
            let qa = quality[q]
            let qu = typeof qa == 'object' ? qa.url : typeof qa == 'string' ? qa : ''

            if(qu && !url) url = qu
        })
    }

    return url
}

/**
 * Запустить плеер
 * @doc
 * @name play
 * @alias Player
 * @param {object} data JSON({"url": "http://example/video.mp4", "quality": {"1080p": "http://example/video.mp4"}, "title": "Video title", "translate": [{"name": "Перевод", "language": "ru", "extra": {"channels": 2}}], "subtitles": [{"url": "http://example/subs.srt", "label": "RU Force"}], "card": "{object} - TMDB Card", "timeline": "{object} - Palinka.Timeline.view", "iptv": "{boolean} - запустить IPTV плеер", "tv": "{boolean} - имитация IPTV", "torrent_hash": "{string}", "playlist": [{"title":"{string} - Серия 1", "url":"{string} - http://example/video.mp4"}]})
 */

function play(data){
    let run = true

    listener.send('create', {data, abort: () => run = false})

    if(!run) return console.log('Player','play aborted by callback')

    console.log('Player','url:',data.url)

    if(data.quality){
        if(Arrays.getKeys(data.quality).length == 1) delete data.quality
        else{
            data.url = getUrlQuality(data.quality, false) || data.url
        }
    }

    let lauch = ()=>{
        work = data

                    Background.theme('black')

            $('body').addClass('player--viewing')

            preload(data, ()=>{
                html.toggleClass('tv',data.tv ? true : false)

                html.toggleClass('youtube', Boolean(data.url.indexOf('youtube.com') >= 0))

                listener.send('start',data)

                Storage.set('player_subs_shift_time', '0')

                if(work.timeline) work.timeline.continued = false

                Segments.set(data.segments)

                Playlist.url(data.url)

                Playlist.set(Playlist.get()) //надо повторно отправить, а то после рекламы неправильно показывает

                Panel.quality(data.quality,data.url)

                if(data.translate) Panel.setTranslate(data.translate)

                Video.url(data.url)

                Video.size(Storage.get('player_size','default'))

                Video.speed(Storage.get('player_speed','default'))

                if(data.subtitles) Video.customSubs(data.subtitles)
                if(data.voiceovers) Panel.setTracks(data.voiceovers)

                Info.set('name',data.title)

                if(true){
                    if(data.card) Footer.appendAbout(data.card)
                    else{
                        Palinka.Activity.active().movie && Footer.appendAbout(Palinka.Activity.active().movie)
                    }
                }
                
                if(!preloader.call) {
                    is_opened = true

                    $('body').append(html)
                }

                toggle()

                Panel.show(true)

                ask()

                saveTimeLoop()

                listener.send('ready',data)
            })
        
    }

    start(data, data.torrent_hash ? 'torrent' : '', lauch)

    launch_player = ''
}



/**
 * Статистика для торрсервера
 * @param {String} url 
 */
function stat(url){
    if(work || preloader.wait) Info.set('stat',url)
}

/**
 * Установить плейлист
 * @doc
 * @name playlist
 * @alias Player
 * @param {array} data JSON([{"title":"{string} - Серия 1", "url":"{string} - http://example/video.mp4"}])
 */

function playlist(playlist){
    if(work || preloader.wait || wait_for_disclaimer) Playlist.set(playlist)
}

/**
 * Установить субтитры для видео
 * @doc
 * @name subtitles
 * @alias Player
 * @param {array} subs JSON([{"index":"{integer}", "label":"{string}", "url":"http://example/subs.srt"}])
 */

function subtitles(subs){
    if(work || preloader.wait){
        Video.customSubs(subs)
    } 
}

/**
 * Запустить другой плеер
 * @doc
 * @name runas
 * @alias Player
 * @param {string} need android, ios, webos, apple, apple_tv, macos, desktop, other
 */

function runas(need){
    launch_player = need
}

/**
 * Обратный вызов при закрытии плеера
 * @doc
 * @name callback
 * @alias Player
 * @param {function} back 
 */

function onBack(back){
    callback = back
}

/**
 * Рендер плеера
 * @returns Html
 */
function render(){
    return html
}

/**
 * Возвращает статус, открыт ли плеер
 * @doc
 * @name opened
 * @alias Player
 * @returns {boolean}
 */

function opened(){
    return is_opened
}

/**
 * Показать процесс загрузки
 * @doc
 * @name loading
 * @alias Player
 * @param {boolean} status cтатус загрузки, `true` - показать, `false` - скрыть
 */

function loading(status){
    if(!work) return

    wait_loading = status

    html.toggleClass('player--loading',Boolean(status))

    if(wait_loading){
        Controller.toggle('player-loading')

        Video.pause()
    }
    else{
        Video.play()

        toggle()
    }
}

function timecodeRecording(status){
    if(work && work.timeline){
        work.timeline.stop_recording = !status
    }
}

export default {
    init,
    listener,
    play,
    playlist,
    render,
    stat,
    subtitles,
    runas,
    callback: onBack,
    opened,
    close: backward,
    getUrlQuality,
    loading,
    timecodeRecording,
    playdata: ()=>work
}
