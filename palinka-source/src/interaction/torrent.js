import Utils from '../utils/utils'
import Player from '../interaction/player'
import Timeline from '../interaction/timeline'
import WatchedHistory from './watched_history'
import Torserver from '../interaction/torserver'
import Favorite from '../core/favorite'
import Noty from './noty'
import Lang from '../core/lang'
import Loading from './loading'
import Request from '../utils/reguest'

// W6.3: TorrServer-путь просмотра (Torrent.start: hash → окно файлов → плеер)
// снесён по решению владельца — «Смотреть» работает через qbit-загрузку
// (torrents_modal → Actions.qbitWatch → playLocal). Здесь остались только:
//  • preload()  — буферизационный гейт перед плеером (панель прогресса);
//  • playLocal() — запуск файла (с диска или догоняющим стримом) с памятью
//    просмотра.

function preload(data, run){
    let need_preload = Torserver.ip() && data.url.indexOf(Torserver.ip()) > -1 && data.url.indexOf('&preload') > -1

    if(need_preload){
        let checkout
        let network = new Request()
        let tries   = 0
        let fails   = 0      // подряд неудачных запросов к бэку (для диагноза)
        let last_pb = -1
        let stall   = 0      // тиков подряд без роста буфера
        let inflight   = false        // не наслаивать запросы: тик ждёт ответа
        let last_ok    = Date.now()   // время последнего УСПЕШНОГО ответа бэка
        let preload_ok = false        // первый &preload дошёл — прогрев запущен
        const PRELOAD_TARGET     = 64 * 1024 * 1024   // байт буфера перед запуском плеера
        const PRELOAD_SOFT_TRIES = 60                 // после ~60с можно стартовать с частичным буфером
        const PRELOAD_HARD_TRIES = 180                // ~3 мин — сдаёмся совсем
        const PRELOAD_MIN_START  = 16 * 1024 * 1024   // минимум для осмысленного старта «как есть»
        // Отказ «связь с бэком потеряна» — по ВРЕМЕНИ без успешного ответа, а не
        // по числу 2с-таймаутов: бэк, стабильно отвечающий за 2.5-3с (слабый
        // диск под нагрузкой), 8 раз подряд «не успевал» и получал ложный отказ
        // за ~8с (AUDIT-2026-07-09 F9). Таймаут запроса 5с, окно отказа 15с.
        const REQUEST_TIMEOUT_MS = 5000
        const FAIL_AFTER_MS      = 15000

        // Греем буфер с НАЧАЛА файла: резюм-с-середины убран (играем всегда с
        // начала), поэтому preload_offset не нужен. Бэк по &index выбирает нужный
        // ФАЙЛ раздачи, греет стартовое окно + хвост (контейнерный индекс MKV/MP4),
        // в &stat отдаёт их готовность.
        let preload_url = data.url
        let stat_url    = data.url.replace('&preload', '&stat')

        let finish = (and_run)=>{
            clearInterval(checkout)
            network.clear()
            Loading.stop()
            if(and_run) run()
        }

        // Статус-панель буферизации: прогресс, скорость, сиды/пиры, диагноз.
        // OK на пульте — запустить с тем буфером, что есть; Назад — отмена.
        let panel = $(`<div class="preload-status">
            <div class="preload-status__bar"><i style="width:0%"></i></div>
            <div class="preload-status__row">
                <span class="preload-status__spin"></span>
                <span class="preload-status__pct">0%</span>
                <span class="preload-status__speed"></span>
                <span class="preload-status__peers"></span>
            </div>
            <div class="preload-status__diag"></div>
        </div>`)

        let force_allowed = false

        Loading.start(()=>{
            finish(false)
        }, '', ()=>{
            // Enter: ручной старт «как есть» — только когда буфер не пустой,
            // иначе плеер гарантированно откроется и сразу умрёт.
            if(force_allowed) finish(true)
        })
        Loading.setContent(panel)
        // Гасим заголовок слоя («Загрузка»/дефолт): в окне буферизации нужны только
        // шкала/проценты/скорость/сиды. Пустой .loading-layer__text скрыт по :empty.
        Loading.setText('')
        // Помечаем слой как буферизационный вариант: SCSS убирает штатный flex-row
        // со space-between и левый спиннер (он переехал в строку к процентам),
        // центрирует и причёсывает бокс. closest работает по detached-дереву loader.
        panel.closest('.loading-layer').addClass('loading-layer--preload')

        let render = (pb, res, target)=>{
            let pct   = Math.round(Math.min(100, pb * 100 / (target || PRELOAD_TARGET)))
            let speed = res && res.download_speed ? res.download_speed : 0
            let seeds = res && typeof res.connected_seeders == 'number' ? res.connected_seeders : -1
            let peers = res && typeof res.active_peers == 'number' ? res.active_peers : -1

            panel.find('.preload-status__bar i').css('width', pct + '%')
            panel.find('.preload-status__pct').text(pct + '%')
            panel.find('.preload-status__speed').text(speed ? Utils.speedMbit(speed) : '')
            panel.find('.preload-status__peers').text(seeds >= 0 ? (Lang.translate('preload_seeds') + ': ' + seeds + (peers > seeds ? ' · ' + Lang.translate('preload_peers') + ': ' + peers : '')) : '')

            force_allowed = pb >= PRELOAD_MIN_START
            panel.toggleClass('preload-status--startable', force_allowed)

            // Диагноз: что происходит и чего ждать.
            let diag = ''
            if(fails > 0)                          diag = Lang.translate('preload_diag_offline')
            else if(seeds === 0 && stall >= 8)     diag = Lang.translate('preload_diag_noseeds')
            else if(speed > 0 && pb < (target || PRELOAD_TARGET)){
                let eta = Math.ceil(((target || PRELOAD_TARGET) - pb) / speed)
                if(eta > 60 && tries > 8) diag = Lang.translate('preload_diag_slow').replace('{eta}', Math.ceil(eta / 60))
            }
            else if(stall >= 12)                   diag = Lang.translate('preload_diag_stalled')

            panel.find('.preload-status__diag').text(diag)
        }

        let update = ()=>{
            if(inflight) return   // предыдущий запрос ещё в полёте — тик пропускаем
            inflight = true
            network.timeout(REQUEST_TIMEOUT_MS)

            // &preload шлём до ПЕРВОГО успешного ответа (не «только первый тик»):
            // если стартовый запрос оборвался, прогрев окна бэка мог не начаться —
            // stat-запросы его не инициируют.
            network.silent(preload_ok ? stat_url : preload_url, function (res) {
                inflight   = false
                preload_ok = true
                last_ok    = Date.now()
                let pb = res.preloaded_bytes || 0
                // Размер окна задаёт БЭК (адаптивный, 96–300МБ по весу файла);
                // фиксированный PRELOAD_TARGET — фоллбэк для старых ответов.
                let target = res.preload_size > 0 ? res.preload_size : PRELOAD_TARGET

                fails = 0
                stall = (pb <= last_pb) ? stall + 1 : 0
                last_pb = pb

                // Гейтим по АБСОЛЮТНОМУ скачанному буферу (не по проценту: старый
                // «progress %» на свежем торренте давал NaN и запускал плеер мгновенно
                // на пустом стриме). preloaded_bytes — готовность окон прогрева
                // ВЫБРАННОГО файла (старт + хвост с контейнерным индексом MKV/MP4).
                tries++

                if(pb >= target){
                    return finish(true)
                }

                // Мягкий бэкстоп: буфер частичный, но играбельный — стартуем.
                // Пустой буфер НЕ запускаем (раньше плеер открывался и сразу
                // закрывался) — ждём дальше, юзер видит диагноз и может выйти.
                if(tries >= PRELOAD_SOFT_TRIES && pb >= PRELOAD_MIN_START){
                    return finish(true)
                }

                if(tries >= PRELOAD_HARD_TRIES){
                    finish(false)
                    return Noty.show(Lang.translate('preload_failed'))
                }

                render(pb, res, target)
            }, function(){
                inflight = false
                fails++
                tries++
                render(Math.max(last_pb, 0), null)
                if(Date.now() - last_ok >= FAIL_AFTER_MS){
                    finish(false)
                    Noty.show(Lang.translate('preload_backend_lost'))
                }
            })
        }

        checkout = setInterval(update,1000)

        update()
    }
    else run()
}

/**
 * Воспроизвести ЛОКАЛЬНЫЙ файл qbit-загрузки (скачанный — с диска, недокачанный —
 * догоняющим стримом). Ключ Timeline считаем тем же Torserver.parse({movie, path}),
 * что и онлайн-список серий → общий continue-watching по TMDB-контенту. Плюс
 * добавляем карточку в историю (как при обычном просмотре).
 * @param {object} movie — TMDB-карточка
 * @param {object} file  — { url, name, path?, title?, length? }
 */
function playLocal(movie, file){
    if(!file || !file.url) return

    let info = Torserver.parse({
        movie:    movie || {},
        files:    [],
        filename: file.name || '',
        path:     file.path || file.name || '',
        is_file:  false,
        season_hint: file.season_hint || 0   // ключ Timeline = ключ окна серий (F5)
    })
    // Память просмотра ТОЛЬКО для индикатора «смотрел/не смотрел» (галочки/полоса
    // на карточках и в списке серий). Резюм (перемотка к месту остановки + диалог
    // «продолжить/сначала») УБРАН по решению владельца — работал криво на внешних
    // плеерах. view даёт hash+handler: прогресс ПИШЕТСЯ при воспроизведении (для
    // индикатора), но воспроизведение ВСЕГДА с начала.
    let view = Timeline.view(info.hash)

    if(movie && movie.id) Favorite.add('history', movie, 100)

    // Отметка «что смотрели» для плашки истории карточки и кросс-девайс
    // галочек (BUGS №11): fire-and-forget, флоу воспроизведения не трогает.
    try{
        let mark = {}
        if(info.season)  mark.season  = info.season
        if(info.episode) mark.episode = info.episode
        // Без идентичности (ручной торрент/пустая мета) file_id считался бы от
        // undefined — ВСЕ такие записи коллизировали в один ключ и history
        // засорялась пустыми объектами (AUDIT-2026-07-09 F13). Ключ WatchedHistory
        // строится ровно от original_name/original_title — гейтим по ним же.
        let ident = movie && (movie.number_of_seasons ? movie.original_name : movie.original_title)
        if(ident) new WatchedHistory(movie).set(mark)
    }catch(e){}

    let data = {
        title:    file.title || file.name || (movie && (movie.title || movie.name)) || '',
        url:      file.url,
        timeline: view,
        season:   info.season,
        episode:  info.episode,
        length:   file.length || 0,
        no_resume: true   // не перематывать и не спрашивать — играем с начала (см. player.js)
    }

    // Недокачанный файл играется потоком с «&preload» в URL → буферизационный
    // гейт (панель прогресса ДО плеера). Скачанный (/files, «&play») гейт пропускает.
    preload(data, ()=>{
        Player.play(data)
        Player.stat(file.url)
    })
}

export default {
    playLocal,
    preload     // буферизационный гейт (страница Загрузок — догоняющий стрим)
}
