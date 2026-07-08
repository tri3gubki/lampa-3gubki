import Reguest from '../../../utils/reguest'
import Arrays from '../../../utils/arrays'
import Storage from '../../storage/storage'
import Status from '../../../utils/status'
import Lang from '../../lang'
import Activity from '../../../interaction/activity/activity'
import TMDB from '../../tmdb/tmdb'
import Utils from '../../../utils/utils'
import Api from '../api'
import CardModule from '../../../interaction/card/module/module'
import ContentRows from '../../content_rows'
import Template from '../../../interaction/template'
import LineModule from '../../../interaction/items/line/module/module'
import Router from '../../router'
import Keys from '../../tmdb/keys'
import HomeTabs from '../../home_tabs'
import Favorite from '../../favorite'


let network   = new Reguest()
let menu_list = []
let day       = 60 * 24
let source    = 'tmdb'

let genres = {
    movie: [
        {"id":28,"title":"#{filter_genre_ac}"},
        {"id":12,"title":"#{filter_genre_ad}"},
        {"id":16,"title":"#{filter_genre_mv}"},
        {"id":35,"title":"#{filter_genre_cm}"},
        {"id":80,"title":"#{filter_genre_cr}"},
        {"id":99,"title":"#{filter_genre_dc}"},
        {"id":18,"title":"#{filter_genre_dr}"},
        {"id":10751,"title":"#{filter_genre_fm}"},
        {"id":14,"title":"#{filter_genre_fe}"},
        {"id":36,"title":"#{filter_genre_hi}"},
        {"id":27,"title":"#{filter_genre_ho}"},
        {"id":10402,"title":"#{filter_genre_mu}"},
        {"id":9648,"title":"#{filter_genre_de}"},
        {"id":10749,"title":"#{filter_genre_md}"},
        {"id":878,"title":"#{filter_genre_fa}"},
        {"id":10770,"title":"#{filter_genre_tv}"},
        {"id":53,"title":"#{filter_genre_tr}"},
        {"id":10752,"title":"#{filter_genre_mi}"},
        {"id":37,"title":"#{filter_genre_ve}"}
    ],
    tv: [
        {"id": 10759,"title": "#{filter_genre_aa}"},
        {"id": 16,"title": "#{filter_genre_mv}"},
        {"id": 35,"title": "#{filter_genre_cm}"},
        {"id": 80,"title": "#{filter_genre_cr}"},
        {"id": 99,"title": "#{filter_genre_dc}"},
        {"id": 18,"title": "#{filter_genre_dr}"},
        {"id": 10751,"title": "#{filter_genre_fm}"},
        {"id": 10762,"title": "#{filter_genre_ch}"},
        {"id": 9648,"title": "#{filter_genre_de}"},
        {"id": 10763,"title": "#{filter_genre_nw}"},
        {"id": 10764, "title": "#{filter_genre_rs}"},
        {"id": 10765,"title": "#{filter_genre_hf}"},
        {"id": 10766,"title": "#{filter_genre_op}"},
        {"id": 10767,"title": "#{filter_genre_tc}"},
        {"id": 10768,"title": "#{filter_genre_mp}"},
        {"id": 37,"title": "#{filter_genre_ve}"}
    ]
}

let keywords = {
    movie: [
        {id: 9663, title: '#{filter_keyword_sequel}'},
        {id: 9717, title: '#{filter_keyword_based_comic}'},
        {id: 9882, title: '#{filter_keyword_space}'},
        {id: 10349, title: '#{filter_keyword_survival}'},
        {id: 12377, title: '#{filter_keyword_zombie}'},
        {id: 10873, title: '#{filter_keyword_school}'},
        {id: 9748, title: '#{filter_keyword_revenge}'},
        {id: 703, title: '#{filter_keyword_detective}'},
        {id: 14544, title: '#{filter_keyword_robots}'},
        {id: 3133, title: '#{filter_keyword_vampires}'},
        {id: 9951, title: '#{filter_keyword_aliens}'},
        {id: 6149, title: '#{filter_keyword_police}'},
        {id: 5484, title: '#{filter_keyword_reincarnation}'},
        {id: 470, title: '#{filter_keyword_spy}'},
        {id: 10617, title: '#{filter_keyword_disaster}'}
    ],
    tv: [
        {id: 9882, title: '#{filter_keyword_space}'},
        {id: 10349, title: '#{filter_keyword_survival}'},
        {id: 12377, title: '#{filter_keyword_zombie}'},
        {id: 10873, title: '#{filter_keyword_school}'},
        {id: 9748, title: '#{filter_keyword_revenge}'},
        {id: 703, title: '#{filter_keyword_detective}'},
        {id: 14544, title: '#{filter_keyword_robots}'},
        {id: 3133, title: '#{filter_keyword_vampires}'},
        {id: 9951, title: '#{filter_keyword_aliens}'},
        {id: 6149, title: '#{filter_keyword_police}'},
        {id: 5484, title: '#{filter_keyword_reincarnation}'},
        {id: 470, title: '#{filter_keyword_spy}'},
        {id: 10617, title: '#{filter_keyword_disaster}'}
    ]
}

function url(u, params = {}){
    let ln = [Storage.field('tmdb_lang')]

    let genre = params.genres
        
    if(false) genre = genre ? genre + (genre == '16' ? '' : ',16') : '16'

    if(params.langs) ln = typeof params.langs == 'string' ? [params.langs] : ln.concat(params.langs.filter(n=>n !== ln[0]))

    u = add(u, 'api_key='+TMDB.key())
    u = add(u, 'language='+ln.join(','))

    if(genre && u.indexOf('with_genres') == -1)  u = add(u, 'with_genres='+genre)
    if(params.page)    u = add(u, 'page='+params.page)
    if(params.query)   u = add(u, 'query='+params.query)
    if(params.keywords)u = add(u, 'with_keywords='+params.keywords)
    if(params.watch_region) u = add(u, 'watch_region='+params.watch_region)
    if(params.watch_providers) u = add(u, 'with_watch_providers='+params.watch_providers)
    if(params.companies) u = add(u, 'with_companies='+params.companies)
    if(params.networks) u = add(u, 'with_networks='+params.networks)
    if(params.sort_by) u = add(u, 'sort_by='+params.sort_by)
    if(params.orig_lang) u = add(u, 'with_original_language='+params.orig_lang)

    if(params.filter){
        for(let i in params.filter){
            u = add(u, i+'='+params.filter[i])
        }
    }

    // Добавляем проверку для запросов по жанрам
    if (params.genres && u.indexOf('discover/') !== 0) {
        u = 'discover/' + u;
    }

    return TMDB.api(u)
}

function add(u, params){
    return u + (/\?/.test(u) ? '&' : '?') + params;
}

// P5 — кэширующий TMDB-прокси PalinkaCore. Адрес бэка = тот же /lc-фасад, что у
// стрима/истории (Storage 'torrserver_url'). Флаг torr_tmdb_proxy (дефолт ВКЛ;
// '0' = выкл → прямой TMDB). Все клиентские чтения (сезоны/поиск/персоны) идут
// через get() → один общий серверный кэш на все устройства, меньше хитов
// публичного ключа, быстрее холодные открытия. Фоллбэк на прямой TMDB при ошибке.
function lcBase(){
    return Utils.checkEmptyUrl(Storage.field('torrserver_url') || '').replace(/\/+$/, '')
}
function tmdbProxyOn(){
    return !!lcBase() && Storage.field('torr_tmdb_proxy') !== '0'
}
// Прямой TMDB-URL → URL прокси: https://api.themoviedb.org/3/<path>?<q> →
// <lc>/api/v1/tmdb?path=<path>&<q без api_key>. null, если не распознан.
function toProxy(direct){
    let m = String(direct || '').match(/api\.themoviedb\.org\/3\/([^?]+)(?:\?(.*))?$/)
    if(!m) return null
    let qs = (m[2] || '').split('&').filter(p => p && !/^api_key=/i.test(p)).join('&')
    return lcBase() + '/api/v1/tmdb?path=' + encodeURIComponent(m[1]) + (qs ? '&' + qs : '')
}

function get(method, params = {}, oncomplite, onerror, cache = false){
    let direct = url(method, params)
    let s = method.match(/tv\/(\d+)\/season\/(\d+)/)

    let success = (json)=>{
        json.url    = method
        json.source = source

        // Исправляем сезоны для сериалов
        if(s && s[2] == 1){
            let seasons = Utils.splitEpisodesIntoSeasons(json.episodes)

            // Считаем количество реальных сезонов и отмечаем в объекте
            json.seasons_count = Arrays.getKeys(seasons).length

            // Если есть 1й сезон, то заменяем эпизоды на него
            if(seasons[1]){
                // Оставляем оригинальные эпизоды на случай, если понадобятся все эпизоды
                json.episodes_original = json.episodes

                // Заменяем данные на 1й сезон
                json.episodes = seasons[1]
            }
        }

        // Фильтруем результаты по ключевым словам, чтобы не показывать фильмы с неуместными словами в названии
        if(json.results && Arrays.isArray(json.results)){
            json.results = json.results.filter(item => {
                let title = (item.title || item.name || '').toLowerCase()

                return !Keys.filter.find(word => {
                    let reg = new RegExp(word, 'i')

                    return reg.test(title)
                })
            })
        }

        oncomplite(Utils.addSource(json, source))
    }
    let failure = ()=>{
        // Если сезон не найден, то пробуем найти правильный сезон из 1го сезона
        if(s) seasonFix(parseInt(s[2]), method, params = {}, oncomplite, onerror, cache)
        else if(onerror) onerror()
    }

    let proxied = tmdbProxyOn() ? toProxy(direct) : null

    network.timeout(1000 * 10)
    if(proxied){
        // Прокси-первый: при ошибке прокси — прямой TMDB (фоллбэк), затем штатная
        // обработка ошибки (seasonFix/onerror).
        network.silent(proxied, success, ()=>{
            network.timeout(1000 * 10)
            network.silent(direct, success, failure, false, {cache: cache})
        }, false, {cache: cache})
    } else {
        network.silent(direct, success, failure, false, {cache: cache})
    }
}

function img(src, size){
    let poster_size  = Storage.field('poster_size')
    let baseimg      = 't/p/'+poster_size+'/'
    let path         = baseimg

    if(size) path = path.replace(new RegExp(poster_size,'g'),size)

    return src ? TMDB.image(path + src) : '';
}

function seasonFix(season_need, method, params = {}, oncomplite, onerror, cache){
    method = method.replace(/\/season\/(\d+)/,'/season/1')

    network.timeout(1000 * 10)
    network.silent(url(method, params),(new_json)=>{
        new_json.url    = method
        new_json.source = source

        let seasons = Utils.splitEpisodesIntoSeasons(new_json.episodes)

        // Считаем количество реальных сезонов и отмечаем в объекте
        new_json.seasons_count = Arrays.getKeys(seasons).length

        // Если нужный сезон есть, то отдаем его
        if(seasons[season_need]){

            // Заменяем данные на нужный сезон
            new_json.episodes      = seasons[season_need]
            new_json.season_number = season_need
            new_json.name          = Lang.translate('torrent_serial_season') + ' ' + season_need

            oncomplite(Utils.addSource(new_json, source))
        }
        else if(onerror) onerror()
    }, onerror, false, {
        cache: cache
    })
}

function find(find, params = {}){
    let finded

    let filtred = (items)=>{
        for(let i = 0; i < items.length; i++){
            let item = items[i]

            if(params.original_title == item.original_title || params.title == item.title){
                finded = item; break;
            }
        }
    }

    if(find.movie && find.movie.results.length)      filtred(find.movie.results)
    if(find.tv && find.tv.results.length && !finded) filtred(find.tv.results)

    return finded
}

// Дата-хелперы discover-окон (общие для main() и category()).
let datePad  = (n)=> ('0'+n).slice(-2)
let isoDate  = (d)=> d.getFullYear()+'-'+datePad(d.getMonth()+1)+'-'+datePad(d.getDate())
let shiftDay = (n)=>{ let d = new Date(); d.setDate(d.getDate()-n);   return isoDate(d) }
let shiftMon = (n)=>{ let d = new Date(); d.setMonth(d.getMonth()-n); return isoDate(d) }

// Регион-фильтр карточек (зеркало keepHomeCard в бэке home.go): нишевый язык
// без мирового интереса (<1000 оценок) и карточки без постера — мимо витрины.
let nicheLangs = {hi:1,ta:1,te:1,ml:1,kn:1,bn:1,mr:1,pa:1,gu:1,or:1,th:1,tl:1,ceb:1,id:1,ms:1,vi:1}
function keepMarketCard(c){
    if(!c || !c.poster_path) return false
    if(nicheLangs[c.original_language] && (c.vote_count||0) < 1000) return false
    return true
}

// marketMerge — строит «рыночно-релевантную» строку: тянет несколько
// discover/list-запросов (по регионам/медиа), сливает результаты, дедупит по
// media_type+id, сортирует и отдаёт топ-40 одним call({results,title}). Релевантность
// задаётся region (фильмы) / watch_region (сериалы) в URL источников — в ленту попадает
// только реально вышедшее/доступное на нужных рынках (US/RU/EU), без глобального трэша.
// sortBy: 'popularity' (деф.) | 'vote' (по оценке) | 'date' (новизна).
// icon: {svg,bg,color} — смысловая иконка строки (через LineModule 'Icon').
function marketMerge(sources, params, title, call, sortBy, icon){
    let collected = [], pending = sources.length

    let deliver = (results)=>{
        let out = {results, title, page: 1, total_pages: 1}
        if(icon){
            out.icon_svg     = icon.svg
            out.icon_bgcolor = icon.bg
            out.icon_color   = icon.color
            out.params       = {module: LineModule.toggle(LineModule.MASK.base, 'Icon')}
        }
        call(out)
    }

    if(!pending){ deliver([]); return }

    let finish = ()=>{
        let seen = {}, uniq = []
        collected.forEach(c=>{
            if(!c || c.id == null) return
            let k = (c.media_type || '') + ':' + c.id
            if(seen[k]) return
            seen[k] = true
            uniq.push(c)
        })

        // регион-фильтр + отсев не-кино/сериалов
        uniq = uniq.filter(c=>{
            let mt = c.media_type || ''
            if(mt && mt !== 'movie' && mt !== 'tv') return false
            return keepMarketCard(c)
        })

        let cmp = sortBy === 'vote' ? (a,b)=>(b.vote_average||0)-(a.vote_average||0)
                : sortBy === 'date' ? (a,b)=> String(b.release_date||b.first_air_date||'').localeCompare(String(a.release_date||a.first_air_date||''))
                : (a,b)=>(b.popularity||0)-(a.popularity||0)
        uniq.sort(cmp)

        deliver(uniq.slice(0, 40))
    }

    sources.forEach(s=>{
        get(s.url, params, (json)=>{
            if(json && Array.isArray(json.results)){
                json.results.forEach(c=>{ if(c && s.media) c.media_type = s.media })
                collected = collected.concat(json.results)
            }
            if(--pending === 0) finish()
        }, ()=>{ if(--pending === 0) finish() }, {life: day * 2})
    })
}

// P1 интеграции: серверная лента Главной. 1 запрос к PalinkaCore /api/v1/home —
// бэк сам ходит в TMDB по рынкам, кэширует, прогревает. done(rows|null); null →
// фоллбэк на клиентский marketMerge (ничего не ломаем). Таймаут 6с (бэк прогрет →
// обычно <1с; если сервер недоступен — уходим в фоллбэк, Главная не висит).
let home_feed_memo = {ts: 0, lang: '', rows: null}
function fetchHomeFeed(done){
    let base = (Storage.field('qbittorrent_url') || '').replace(/\/+$/, '')
    if(!base){ return done(null) }
    let lang = Storage.field('tmdb_lang') || Storage.field('language') || ''

    // мемо 5 мин: страницы разделов и смена вкладок берут ленту без лишнего запроса
    if(home_feed_memo.rows && home_feed_memo.lang === lang && Date.now() - home_feed_memo.ts < 5 * 60 * 1000) return done(home_feed_memo.rows)

    let url  = base + '/api/v1/home' + (lang ? '?lang=' + encodeURIComponent(lang) : '')

    let settled = false
    let finish  = (rows)=>{ if(settled) return; settled = true; clearTimeout(timer); done(rows) }
    let timer   = setTimeout(()=> finish(null), 6000)

    fetch(url, {headers: {'Accept': 'application/json'}})
        .then(r => r.ok ? r.json() : null)
        // Огрызок из 1 строки = деградированная сборка на бэке (TMDB недоответил) —
        // клиентский фоллбэк даст больше. Полная серверная лента — 5 строк.
        .then(j => {
            let rows = j && Array.isArray(j.rows) && j.rows.length >= 2 ? j.rows : null
            if(rows) home_feed_memo = {ts: Date.now(), lang: lang, rows: rows}
            finish(rows)
        })
        .catch(()=> finish(null))
}

// Серверные строки → словарь key→thunk. Редизайн Главной (владелец,
// 2026-07-04): Популярное — стеклянная зона с центрированным заголовком;
// строки категорий живут ВНУТРИ вкладок (home_tabs) как стеклянные панели.
function serverTabParts(rows){
    // Кликабельный заголовок строки → открыть раздел (Router.call). Модуль HeadOpen
    // на фронте читает out.open. source — текущий источник (обычно tmdb).
    // Аниме: filter пробрасывает with_origin_country=JP в discover (через url()).
    let src   = Storage.field('source') || 'tmdb'
    let LINKS = {
        movies:   { component: 'category', url: 'movie', source: src },
        series:   { component: 'category', url: 'tv',    source: src },
        cartoons: { component: 'category', url: 'movie', source: src, genres: 16 },
        anime:    { component: 'category', url: 'tv',    source: src, genres: 16, filter: { with_origin_country: 'JP' } }
    }
    let map = {}
    rows.forEach(row=>{
        map[row.key] = (call)=>{
            // Популярное — без заголовка (владелец 2026-07-05): только карточки в стекле.
            let out = { results: row.items || [], title: row.key === 'popular' ? '' : (row.title || ''), page: 1, total_pages: 1 }
            out.params = { type: row.key === 'popular' ? 'home-popular' : 'home-glass' }
            let link = LINKS[row.key]
            if(link) out.open = Object.assign({title: out.title}, link)
            call(out)
        }
    })
    return map
}

// История просмотров — вкладка Главной: карточки из Favorite type=history.
function historyPart(){
    return (call)=>{
        let items = []
        try { items = (Favorite.get({type: 'history'}) || []).slice(0, 40) } catch(e){}
        call({ results: items, title: Lang.translate('title_history'), params: { type: 'home-glass' } })
    }
}

// Контент-строки ВКЛАДКИ (без Популярного и самих вкладок).
// headless: заголовок строки дублирует подпись пилюли (владелец 2026-07-04) —
// убираем title/иконку/клик-переход; module: undefined → базовая маска Line,
// пустая голова уберётся сама (base.js). Страница Загрузок — long-press пилюли.
function headlessRow(fn){
    return (call)=> fn((out)=>{
        if(out){
            out.title = ''
            delete out.open
            delete out.icon_svg
            out.params = Object.assign({}, out.params, { type: 'home-glass', module: undefined })
        }
        call(out)
    })
}

function contentPartsFor(tab, byKey, params){
    let parts = []

    // Личные вкладки: каждая строит ровно свою строку через ContentRows
    // (ключи-экраны home_downloads / home_continue — см. downloads_row/favorite).
    if(tab === 'downloads' || tab === 'continue'){
        let personal = []
        ContentRows.call(tab === 'downloads' ? 'home_downloads' : 'home_continue', params, personal)
        personal.forEach(fn=> parts.push(headlessRow(fn)))
    }
    else if(tab === 'history') parts.push(headlessRow(historyPart()))
    else if(byKey[tab]) parts.push(headlessRow(byKey[tab]))

    return parts
}

// Сборка parts_data Главной: Популярное → вкладки → контент активной вкладки.
function assembleHomeParts(tab, byKey, params){
    return [byKey.popular, HomeTabs.part(tab)].filter(Boolean).concat(contentPartsFor(tab, byKey, params))
}

// Живой билдер контента вкладок ТЕКУЩЕЙ Главной (ставится в main()):
// смена вкладки подменяет строки на месте, без пересоздания активности.
let home_content_builder = null

// homeTabContent: собрать готовые out-объекты строк вкладки и отдать done().
// Пустые строки отбрасываются (как partEmpty у partNext).
function homeTabContent(tab, done){
    if(!home_content_builder) return done([])
    let thunks = home_content_builder(tab)
    if(!thunks.length) return done([])
    let outs = new Array(thunks.length), pending = thunks.length
    thunks.forEach((fn, i)=>{
        try{
            fn((out)=>{
                outs[i] = out
                if(--pending === 0) done(outs.filter(o=> o && o.results && o.results.length))
            })
        }catch(e){
            if(--pending === 0) done(outs.filter(o=> o && o.results && o.results.length))
        }
    })
}

function main(params = {}, oncomplite, onerror){
    let parts_limit = 6

    // ===== Рыночно-релевантная витрина Главной =====
    // Вместо глобальных trending/popular/top — discover по рынкам US/RU/GB/FR/DE
    // (region для фильмов / watch_region для сериалов), слитые marketMerge. В ленту
    // попадает только популярное/доступное на EU/US/RU — без глобального азиатского
    // трэша (происхождение любое, важен рынок). category() (Фильмы/Сериалы) не тронут.
    let regions  = ['US','RU','GB','FR','DE']
    let now_iso  = isoDate(new Date())

    // release_type 4|5 = ТОЛЬКО цифровой/диск-релиз = доступно онлайн (не «только в кино»).
    let movieRel = (r, extra)=> 'discover/movie?sort_by=popularity.desc&region='+r+'&with_release_type=4|5&'+extra
    // сериалы — доступность на стримингах рынка.
    let tvAvail  = (r, extra)=> 'discover/tv?sort_by=popularity.desc&watch_region='+r+'&with_watch_monetization_types=flatrate|free|ads|rent|buy&'+extra

    // 1) Сейчас смотрят — МИКС (фильмы+сериалы+мультики+аниме), ~12 мес, votes>=300
    let nowSrc = []
    regions.forEach(r=>{
        nowSrc.push({media:'movie', url: movieRel(r, 'vote_count.gte=300&release_date.gte='+shiftMon(12)+'&release_date.lte='+now_iso)})
        nowSrc.push({media:'tv',    url: tvAvail(r,  'vote_count.gte=300&first_air_date.gte='+shiftMon(12))})
    })

    // 2) Новинки — МИКС (фильмы + сериалы + мультики + аниме), свежее ~90 дней
    let newSrc = []
    regions.forEach(r=>{
        newSrc.push({media:'movie', url: movieRel(r, 'vote_count.gte=50&release_date.gte='+shiftDay(90)+'&release_date.lte='+now_iso)})
        newSrc.push({media:'tv',    url: tvAvail(r,  'vote_count.gte=20&first_air_date.gte='+shiftDay(90))})
    })

    // 3) Высокий рейтинг (свежее) — МИКС, последние ~2 года, по оценке
    let topSrc = []
    regions.forEach(r=>{
        topSrc.push({media:'movie', url: 'discover/movie?sort_by=vote_average.desc&region='+r+'&with_release_type=4|5&vote_count.gte=500&release_date.gte='+shiftMon(24)+'&release_date.lte='+now_iso})
        topSrc.push({media:'tv',    url: 'discover/tv?sort_by=vote_average.desc&watch_region='+r+'&with_watch_monetization_types=flatrate|free|ads|rent|buy&vote_count.gte=300&first_air_date.gte='+shiftMon(24)})
    })

    // 4) Аниме — популярное сейчас (animation + origin JP), ~18 мес
    let animeSrc = [
        {media:'tv',    url:'discover/tv?sort_by=popularity.desc&with_genres=16&with_origin_country=JP&vote_count.gte=100&first_air_date.gte='+shiftMon(18)},
        {media:'movie', url:'discover/movie?sort_by=popularity.desc&with_genres=16&with_origin_country=JP&vote_count.gte=100&release_date.gte='+shiftMon(18)}
    ]

    // 4б) Мультфильмы (фоллбэк-вкладка) — анимация movie+tv, ~3 года.
    let cartoonClientSrc = []
    regions.forEach(r=>{
        cartoonClientSrc.push({media:'movie', url: movieRel(r, 'with_genres=16&vote_count.gte=80&release_date.gte='+shiftMon(36)+'&release_date.lte='+now_iso)})
        cartoonClientSrc.push({media:'tv',    url: tvAvail(r,  'with_genres=16&vote_count.gte=80&first_air_date.gte='+shiftMon(36))})
    })

    // 5) В тренде — глобальный недельный тренд TMDB (микс movie/tv; media_type в карточке).
    // Заменил «Смотрите в кинозалах» (movie/upcoming) — там были премьеры без онлайна.
    let trendSrc = [{media:'', url:'trending/all/week'}]

    // Смысловые иконки строк (спрайты + кружок), стиль как у «Популярное»:
    // белый фон + цветная иконка.
    let ic = (sprite, color)=> ({svg: '<svg><use xlink:href="#sprite-'+sprite+'"></use></svg>', bg: '#fff', color: color})

    // Клиентский ФОЛЛБЭК (marketMerge) — если серверная лента недоступна.
    // Та же вкладочная структура: каждый ключ — свой merge прямыми запросами.
    let glassify = (thunk, type)=> (call)=> thunk((out)=>{
        if(out) out.params = Object.assign({}, out.params, { type })
        call(out)
    })
    let clientTabParts = ()=> ({
        popular:  glassify((call)=> marketMerge(trendSrc.concat(nowSrc), params, '', call, 'popularity'), 'home-popular'),
        movies:   glassify((call)=> marketMerge(nowSrc.filter(s=>s.media == 'movie'), params, Lang.translate('menu_movies'), call, 'popularity'), 'home-glass'),
        series:   glassify((call)=> marketMerge(nowSrc.filter(s=>s.media == 'tv'), params, Lang.translate('menu_tv'), call, 'popularity'), 'home-glass'),
        cartoons: glassify((call)=> marketMerge(cartoonClientSrc, params, Lang.translate('menu_multmovie'), call, 'popularity'), 'home-glass'),
        anime:    glassify((call)=> marketMerge(animeSrc, params, Lang.translate('menu_anime'), call, 'popularity'), 'home-glass')
    })

    let deferredNext = null
    // Стартовая вкладка Главной (холодный старт: home_tab не задан — activity.js
    // его удаляет). Если есть что продолжать — «Продолжить просмотр»; если нечего
    // (новый пользователь / всё досмотрено) — не встречаем пустотой, открываем
    // «Фильмы» (владелец, 2026-07-08). Внутри сессии Back возвращает выбранную.
    let hasContinue = false
    try { hasContinue = Favorite.continues('tv').length > 0 } catch(e){}
    let home_tab = params.home_tab || (hasContinue ? 'continue' : 'movies')
    let setup = (byKey)=>{
        home_content_builder = (tab)=> contentPartsFor(tab, byKey, params)
        let parts_data = assembleHomeParts(home_tab, byKey, params)
        let loadPart = (partLoaded, partEmpty)=> Api.partNext(parts_data, parts_limit, partLoaded, partEmpty)
        deferredNext = loadPart
        loadPart(oncomplite, onerror)
    }

    // СЕРВЕРНАЯ лента (1 запрос). Успех → строки с сервера; иначе клиентский
    // фоллбэк (те же вкладки, источники — прямые discover-запросы).
    fetchHomeFeed((rows)=> setup(rows ? serverTabParts(rows) : clientTabParts()))

    // nextCall для пагинации (onNext сработает уже после первой страницы, когда
    // deferredNext установлен; серверные строки одностраничные).
    return (resolve, reject)=>{ if(deferredNext) deferredNext(resolve, reject) }
}

function category(params = {}, oncomplite, onerror){
    let fullcat  = !(params.genres || params.keywords)

    // Живые декады вместо хардкода 2000/2010/2015: текущая + три предыдущие,
    // самая старая подаётся как «Классика».
    let this_year = new Date().getFullYear()
    let cur_dec   = Math.floor(this_year / 10) * 10
    let decades   = [cur_dec, cur_dec - 10, cur_dec - 20, cur_dec - 30]
    let now_iso   = isoDate(new Date())

    let parts_limit = 6

    // Серверная blend-лента раздела (та же курация, что на Главной, но только
    // своя категория) — если страница совпадает с одной из четырёх секций.
    let blendKey = null
    if(params.url == 'movie') blendKey = fullcat ? 'movies' : (String(params.genres) === '16' ? 'cartoons' : null)
    if(params.url == 'tv')    blendKey = fullcat ? 'series' : (String(params.genres) === '16' && params.filter && params.filter.with_origin_country == 'JP' ? 'anime' : null)

    // Зеркало регион-фильтра Главной на каждую строку страницы.
    let clean = (json)=>{ if(json && Arrays.isArray(json.results)) json.results = json.results.filter(keepMarketCard) }

    // Порог голосов для рейтинговых/архивных строк — против нулевого шума.
    // На жанровых страницах (аниме, мультфильмы) голосов на TMDB меньше — порог ÷3.
    let votes = (n)=> '&vote_count.gte=' + (fullcat ? n : Math.max(20, Math.round(n / 3)))

    // Смысловые иконки строк (как на Главной). iconFields → поля иконки; iconMod →
    // модуль 'Icon' для json.params (мерджить, если у строки уже есть params).
    let iconFields = (sprite, color)=> ({
        icon_svg:     '<svg><use xlink:href="#sprite-'+sprite+'"></use></svg>',
        icon_bgcolor: '#fff',
        icon_color:   color
    })
    let iconMod = ()=> LineModule.toggle(LineModule.MASK.base, 'Icon')
    let parts_data  = [
        // Популярное раздела: серверный blend; фоллбэк — trending (чистые
        // разделы movie/tv) либо discover по жанру (trending жанр не умеет).
        (call)=>{
            let deliver = (json)=>{
                json.title        = Lang.translate('title_popular')
                json.icon_svg     = Template.string('icon_fire')
                json.icon_bgcolor = '#fff'
                json.icon_color   = '#fd4518'
                json.params       = {module: iconMod()}

                call(json)
            }
            let fallback = ()=>{
                let u = fullcat ? 'trending/' + params.url + '/week'
                                : 'discover/' + params.url + '?sort_by=popularity.desc' + votes(100)

                get(u, params, (json)=>{ clean(json); deliver(json) }, call, {life: day * 3})
            }

            if(blendKey) fetchHomeFeed((rows)=>{
                let row = rows && rows.find(r=> r.key == blendKey)

                if(row && Arrays.isArray(row.items) && row.items.length) deliver({results: row.items.slice(0, 40), page: 1, total_pages: 1})
                else fallback()
            })
            else fallback()
        },
        // Сейчас смотрят: цифровой релиз за последние 3 месяца — реально есть
        // где смотреть (release_type=1 были кинопремьеры без онлайна).
        (call)=>{
            if(params.url == 'movie'){
                get('discover/movie?with_release_type=4|5&release_date.gte=' + shiftDay(90) + '&release_date.lte=' + now_iso + votes(20),params,(json)=>{
                    json.title = Lang.translate('title_now_watch')
                    Object.assign(json, iconFields('play', '#2ea3f2'))
                    json.params = {module: iconMod()}

                    clean(json)
                    call(json)
                },call, {life: day})
            }
            else call()
        },
        (call)=>{
            get('discover/' + params.url + '?'+(params.url == 'movie' ? 'primary_release_year' : 'first_air_date_year')+'=' + (this_year - 1) + votes(150),params,(json)=>{
                json.title = Lang.translate('title_last_year')
                Object.assign(json, iconFields('calendar', '#16a085'))
                json.params = {module: iconMod()}

                clean(json)
                call(json)
            },call, {life: day * 7})
        },
        (call)=>{
            let reg = (params.url == 'movie' ? 'primary_release_date' : 'first_air_date')
            let lte = reg + '.lte=' + (this_year - 2) + '-12-31'
            let gte = reg + '.gte=' + (this_year - 7) + '-01-01'

            get('discover/' + params.url + '?' + lte + '&' + gte + votes(150),params,(json)=>{
                json.title = Lang.translate('title_worth_rewatch')
                Object.assign(json, iconFields('viewed', '#9b59b6'))
                json.params = {module: iconMod()}

                clean(json)
                call(json)
            },call, {life: day * 7})
        },
        (call)=>{
            let reg = (params.url == 'movie' ? 'primary_release_date' : 'first_air_date')
            let lte = reg + '.lte=' + (this_year - 2) + '-12-31'
            let gte = reg + '.gte=' + (this_year - 7) + '-01-01'

            get('discover/' + params.url + '?' + lte + '&' + gte + '&vote_average.gte=8&vote_average.lte=9' + votes(params.url == 'movie' ? 500 : 300),params,(json)=>{
                json.title        = Lang.translate('title_hight_voite')
                json.icon_svg     = Template.string('icon_star')
                json.icon_bgcolor = '#fff'
                json.icon_color   = '#212121'

                json.params = {
                    module: LineModule.toggle(LineModule.MASK.base, 'Icon')
                }

                clean(json)
                call(json)
            },call, {life: day * 7})
        },
        (call)=>{
            if(params.genres) return call()

            if(params.url == 'tv'){
                get('trending/tv/week',params,(json)=>{
                    json.title = Lang.translate('title_this_week')
                    Object.assign(json, iconFields('broadcast', '#e67e22'))
                    json.params = {module: iconMod()}

                    clean(json)
                    call(json)
                },call, {life: day * 3})
            }
            else{
                // Свежая цифра: вышедшее онлайн за месяц (вместо «Смотрите в
                // кинозалах» — те премьеры смотреть было негде).
                get('discover/movie?with_release_type=4|5&release_date.gte=' + shiftDay(30) + '&release_date.lte=' + now_iso,params,(json)=>{
                    json.title = Lang.translate('title_fresh_digital')
                    Object.assign(json, iconFields('movie', '#6c5ce7'))

                    clean(json)

                    // широким карточкам нужен бекдроп
                    json.results = (json.results || []).filter(card=> card.backdrop_path)
                    json.results.forEach(card=>{
                        card.params = {
                            style: {
                                name: 'wide',
                            }
                        }
                    })

                    json.params = {
                        items: {
                            view: 3
                        },
                        module: iconMod()
                    }

                    call(json)
                },call, {life: day})
            }
        }
    ]

    // Дух Рождества
    //Arrays.insert(parts_data, 1, Api.partKeyword({id: 207317, title: '#{filter_keyword_christmas}'}, params.url, params))

    ContentRows.call('category', params, parts_data)

    let start_shuffle = parts_data.length + 2

    Arrays.insert(parts_data, 0, Api.partKeywords(parts_data, params.url, start_shuffle, [], params))

    if(fullcat) Arrays.insert(parts_data, 0, Api.partPersons(parts_data, parts_limit, params.url, start_shuffle))
    
    if(fullcat && genres[params.url]){
        genres[params.url].forEach(genre=>{
            let event = (call)=>{
                get('discover/' + params.url+'?with_genres='+genre.id,params,(json)=>{
                    json.title = Lang.translate(genre.title.replace(/[^a-z_]/g,''))
                    Object.assign(json, iconFields('catalog', '#607d8b'))
                    json.params = {module: iconMod()}

                    clean(json)
                    call(json)
                },call, {life: day * 7})
            }

            parts_data.push(event)
        })
    }

    decades.forEach((dec, index)=>{
        let classic = index == decades.length - 1
        let label   = dec < 2000 ? String(dec).slice(2) : String(dec)   // «90-х» / «2020-х»
        let reg     = (params.url == 'movie' ? 'primary_release_date' : 'first_air_date')
        let gte     = reg + '.gte=' + dec + '-01-01'
        let lte     = reg + '.lte=' + Math.min(dec + 9, this_year) + '-12-31'

        let eventDecade = (call)=>{
            get('discover/' + params.url + '?' + gte + '&' + lte ,params,(json)=>{
                json.title = Lang.translate(classic ? 'title_classics_decade' : 'title_best_of_decade').replace('{decade}', label)
                Object.assign(json, iconFields('top', '#e02129'))
                json.params = {module: iconMod()}

                clean(json)
                call(json)
            },call, {life: day * 7})
        }

        parts_data.push(eventDecade)

        let eventComedy = (call)=>{
            get('discover/' + params.url + '?' + gte + '&' + lte + '&with_genres=35',params,(json)=>{
                json.title = Lang.translate('title_comedy_of_decade').replace('{decade}', label)
                Object.assign(json, iconFields('reaction', '#f39c12'))
                json.params = {module: iconMod()}

                clean(json)
                call(json)
            },call, {life: day * 7})
        }

        if(fullcat) parts_data.push(eventComedy)
    })

    Arrays.shuffleArrayFromIndex(parts_data, start_shuffle)

    function loadPart(partLoaded, partEmpty){
        Api.partNext(parts_data, parts_limit, partLoaded, partEmpty)
    }

    loadPart(oncomplite, onerror)

    return loadPart
}

// P2: серверная карточка (1 запрос к /api/v1/card). Успех → собираем data из неё
// (episodes для tv добираем КЛИЕНТСКИ — seasonFix не трогаем); иначе фоллбэк на
// fullClient (полная клиентская сборка, ничего не ломаем).
function fetchServerCard(params, done){
    let base = (Storage.field('qbittorrent_url') || '').replace(/\/+$/, '')
    if(!base || !params || !params.id || (params.method !== 'movie' && params.method !== 'tv')) return done(null)
    let lang = Storage.field('tmdb_lang') || Storage.field('language') || ''
    let url  = base + '/api/v1/card?id=' + encodeURIComponent(params.id) + '&type=' + encodeURIComponent(params.method) + (lang ? '&lang=' + encodeURIComponent(lang) : '')

    let settled = false
    let finish  = (card)=>{ if(settled) return; settled = true; clearTimeout(timer); done(card) }
    let timer   = setTimeout(()=> finish(null), 6000)

    fetch(url, {headers: {'Accept': 'application/json'}})
        .then(r => r.ok ? r.json() : null)
        .then(j => finish(j && j.movie && j.movie.id ? j : null))   // sanity-гейт: без movie.id → фоллбэк
        .catch(()=> finish(null))
}

function full(params = {}, oncomplite, onerror){
    if(Utils.dcma(params.method, params.id)) return onerror()

    fetchServerCard(params, (card)=>{
        if(!card) return fullClient(params, oncomplite, onerror)   // фоллбэк

        let data = { movie: card.movie }
        if(card.persons)    data.persons    = card.persons
        if(card.videos)     data.videos     = card.videos
        if(card.collection) data.collection = card.collection

        // episodes (tv) — клиентский fetch (countSeasons + seasonFix НЕ портим).
        if(params.method === 'tv'){
            let season = Utils.countSeasons(card.movie)
            get('tv/' + card.movie.id + '/season/' + season, {}, (ep)=>{
                data.episodes = ep
                oncomplite(data)
            }, ()=>{ oncomplite(data) }, {life: day * 3})
        }
        else oncomplite(data)
    })
}

function fullClient(params = {}, oncomplite, onerror){
    // Было Status(9): + reactions + discuss; CUB-source удалён → -2.
    // Блоки «Рекомендации» и «Похожие» удалены → ещё -2.
    let status = new Status(5)
        status.onComplite = oncomplite

    if(Utils.dcma(params.method, params.id)) return onerror()

    get(params.method+'/'+params.id+'?append_to_response=content_ratings,release_dates,external_ids,keywords,alternative_titles',params,(json)=>{
        json.source = 'tmdb'

        if(json.external_ids){
            json.imdb_id = json.external_ids.imdb_id
        }
		
        if (!json.overview?.trim() && Storage.field('tmdb_lang') !== 'en') {
            get(params.method + '/' + params.id, { langs: 'en' }, (enjson) => {
                if (enjson.overview?.trim()) json.overview = enjson.overview

                status.need--

                status.check()
            }, status.error.bind(status), { life: day * 7 })
        }
        else status.need--
        
        if(params.method == 'tv'){
            let season = Utils.countSeasons(json)

            get('tv/'+json.id+'/season/'+season,{},(ep)=>{
                status.append('episodes', ep)
            },status.error.bind(status), {life: day * 3})
        }
        else status.need--

        if(json.belongs_to_collection){
            get('collection/'+json.belongs_to_collection.id,{},(collection)=>{
                collection.results = collection.parts.slice(0,19)

                status.append('collection', collection)
            },status.error.bind(status), {life: day * 7})
        }
        else status.need--

        status.append('movie', json)
    },()=>{
        status.need -= 2

        status.error()
    }, {life: day * 7})

    get(params.method+'/'+params.id+'/credits',params,(json)=>{
        status.append('persons', json)
    },status.error.bind(status), {life: day * 7})

    videos(params, (json)=>{
        status.append('videos', json)
    },status.error.bind(status))
}

function videos(params = {}, oncomplite, onerror){
    let lg = Storage.field('tmdb_lang')
    let status = new Status(lg == 'en' ? 1 : 2)
        status.onComplite = (res)=>{
            let data = []

            if(res.one && res.one.results && res.one.results.length) data = data.concat(res.one.results)
            if(res.two && res.two.results && res.two.results.length) data = data.concat(res.two.results)

            oncomplite({results: data})
        }

    get(params.method+'/'+params.id+'/videos',{langs: Storage.field('tmdb_lang')},(json)=>{
        status.append('one', json)
    },status.error.bind(status), {life: day * 7})

    if(lg !== 'en'){
        get(params.method+'/'+params.id+'/videos',{langs: 'en'},(json)=>{
            status.append('two', json)
        },status.error.bind(status), {life: day * 7})
    }
}

function list(params = {}, oncomplite, onerror){
    let u = url(params.url, params)

    network.silent(u, (data)=>{
        oncomplite(Utils.addSource(data, source))
    }, onerror, false, {
        cache: {life: day * 2}
    })
}

function search(params = {}, oncomplite){
    let status = new Status(3)
        status.onComplite = (data)=>{
            let items = []

            if(data.movie && data.movie.results.length) items.push(data.movie)
            if(data.tv && data.tv.results.length) items.push(data.tv)
            if(data.person && data.person.results.length) items.push(data.person)

            oncomplite(items)
        }

    get('search/movie',params,(json)=>{
        json.title = Lang.translate('menu_movies')
        json.type = 'movie'

        status.append('movie', json)
    },status.error.bind(status))

    get('search/tv',params,(json)=>{
        json.title = Lang.translate('menu_tv')
        json.type = 'tv'

        status.append('tv', json)
    },status.error.bind(status))

    get('search/person',params,(json)=>{
        json.title = Lang.translate('title_actors')
        json.type = 'person'

        json.results.forEach(person=>{
            person.params = {
                module: CardModule.only('Card', 'Release', 'Callback')
            }
        })

        status.append('person', json)
    },status.error.bind(status))
}

/**
 * Мульти-поиск TMDB (movie+tv+person в одном запросе). Используется
 * новым popup-поиском в head bar — отбрасываем persons, сортируем по
 * популярности, возвращаем готовый смешанный список.
 */
function multi(params = {}, oncomplite, onerror){
    get('search/multi', params, (json)=>{
        let results = (json.results || [])
            .filter(r => r.media_type === 'movie' || r.media_type === 'tv')
            .map(r => {
                if(r.media_type === 'tv'){
                    r.title          = r.name || r.title
                    r.original_title = r.original_name || r.original_title
                }
                r.source = 'tmdb'
                return r
            })
            .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))

        oncomplite({results})
    }, onerror)
}

function discovery(){
    return {
        title: 'TMDB',
        search: search,
        params: {
            save: true
        },
        onRecall: (rows, last_query)=>{
            rows.forEach((row) => {
                if(row.type == 'person'){
                    row.results.forEach((element) => {
                        element.params = {
                            module: CardModule.only('Card', 'Release', 'Callback')
                        }
                    })
                }
            })
        },
        onSelect: (params, close)=>{
            close()
            
            Router.call(params.element.gender ? 'actor' : 'full', params.element)
        },
        onMore: (params, close)=>{
            close()

            Activity.push({
                url: 'search/' + params.data.type,
                title: Lang.translate('search') + ' - ' + params.query,
                component: 'category_full',
                page: 2,
                query: encodeURIComponent(params.query),
                source: source
            })
        },
        onCancel: network.clear.bind(network)
    }
}

function person(params = {}, oncomplite, onerror){
    const sortCredits = (credits) => {
        return Utils.addSource(credits
            .map((a) => {
                a.year = parseInt(((a.release_date || a.first_air_date || '0000') + '').slice(0,4))
                return a;
            })
            .sort((a, b) => b.vote_average - a.vote_average && b.vote_count - a.vote_count) //сортируем по оценке и кол-ву голосов (чтобы отсечь мусор с 1-2 оценками)
        , source);
    }

    const convert = (credits, person_data) => {
        if(params.only_credits){
            let cast  = sortCredits(credits.cast)
            let result = {}

            result[params.only_credits] = sortCredits(cast.filter(media => media.media_type === params.only_credits))

            return result
        }
        else{
            let department = ['directing','writing','editing','creator']

            credits.crew.forEach((a) => {
                a.department = Lang.translate(department.indexOf(a.department.toLowerCase()) == -1 ? 'settings_main_rest' : 'full_' + a.department.toLowerCase())
            })

            let cast  = sortCredits(credits.cast),
                crew  = sortCredits(credits.crew),
                tv    = sortCredits(cast.filter(media => media.media_type === 'tv')),
                movie = sortCredits(cast.filter(media => media.media_type === 'movie')),
                knownFor

            //Наиболее известные работы человека
            //1. Группируем все работы по департаментам (Актер, Режиссер, Сценарист и т.д.)
            knownFor = Arrays.groupBy(crew, 'department')

            if(movie.length > 0) knownFor[Lang.translate('menu_movies')] = movie;
            if(tv.length > 0) knownFor[Lang.translate('menu_tv')] = tv;

            //2. Для каждого департамента суммируем кол-ва голосов (вроде бы сам TMDB таким образом определяет knownFor для людей)
            knownFor = Object.entries(knownFor).map(([depIdx, dep]) => {
                //убираем дубликаты (человек может быть указан в одном департаменте несколько раз на разных должностях (job))
                let set = {},
                    credits = dep.filter(credit => set.hasOwnProperty(credit.original_title || credit.original_name) ?
                        false : (credit.original_title ? set[credit.original_title] = true : set[credit.original_name] = true));
                return {
                    name: depIdx,
                    credits,
                    vote_count: dep.reduce((a, b) => a + b.vote_count, 0)
                }
            //3. Сортируем департаменты по кол-ву голосов
            }).sort((a, b) => b.credits.length - a.credits.length);

            return {
                raw: credits, cast, crew, tv, movie, knownFor
            }
        }
    }

    let status = new Status(params.only_credits ? 1 : 2)
        status.onComplite = ()=>{
            let fulldata = {}

            if(status.data.person) fulldata.person = status.data.person

            if(status.data.credits) fulldata.credits = convert(status.data.credits, status.data.person || {})

            oncomplite(fulldata)
        }
    
    if(!params.only_credits){
        get('person/'+params.id,params,(json)=>{
            status.append('person', json)
        },status.error.bind(status), {life: day * 7})
    }

    get('person/'+params.id+'/combined_credits',params,(json)=>{
        status.append('credits', json)
    },status.error.bind(status), {life: day * 7})
}

function menu(params = {}, oncomplite){
    if(menu_list.length) oncomplite(menu_list)
    else{
        let u = url('genre/movie/list',params)

        network.silent(u,(j)=>{
            j.genres.forEach((g)=>{
                menu_list.push({
                    title: g.name,
                    id: g.id
                })
            })

            oncomplite(menu_list)
        })
    }
}

function menuCategory(params, oncomplite){
    let menu = []

    if(params.action !== 'tv'){
        menu.push({
            title: Lang.translate('title_now_watch'),
            url: params.action+'/now_playing'
        })
    }

    menu.push({
        title: Lang.translate('title_popular'),
        url: params.action+'/popular'
    })

    let date  = new Date()
    let query = []
        query.push('sort_by=release_date.desc')
        query.push('year='+date.getFullYear())
        query.push('first_air_date_year='+date.getFullYear())
        query.push('vote_average.gte=7')

    menu.push({
        title: Lang.translate('title_new'),
        url: 'discover/'+params.action+'?'+query.join('&')
    })

    if(params.action == 'tv'){
        menu.push({
            title: Lang.translate('title_tv_today'),
            url: params.action+'/airing_today'
        })

        menu.push({
            title: Lang.translate('title_this_week'),
            url: params.action+'/on_the_air'
        })
    }

    menu.push({
        title: Lang.translate('title_in_top'),
        url: params.action+'/top_rated'
    })

    oncomplite(menu)
}

function external_ids(params = {}, oncomplite, onerror){
    get((params.type || 'tv') + '/'+params.id+'/external_ids', params, oncomplite, onerror, {life: day * 7})
}

function external_imdb_id(params = {}, oncomplite){
    get(params.type+'/'+params.id+'/external_ids', params, (ids)=>{
        oncomplite(ids.imdb_id || '')
    }, ()=>{
        oncomplite('')
    }, {life: day * 7})
}

function company(params = {}, oncomplite, onerror) {
    let status = new Status(3)
        status.onComplite = ()=>{
            function sortResultsByVoteAverage(results) {
                return results.sort((a, b) => b.vote_average - a.vote_average)
            }

            if(status.data.company){
                let fulldata = {
                    company: status.data.company,
                    lines: []
                }

                if(status.data.movie && status.data.movie.results.length) fulldata.lines.push({
                    total_pages: status.data.movie.total_pages, 
                    url: 'discover/movie', 
                    title: Lang.translate('menu_movies') + ' (' + status.data.movie.total_results + ')', 
                    results: sortResultsByVoteAverage(status.data.movie.results),
                    total_results: status.data.movie.total_results
                })

                if(status.data.tv && status.data.tv.results.length)       fulldata.lines.push({
                    total_pages: status.data.tv.total_pages, 
                    url: 'discover/tv', 
                    title: Lang.translate('menu_tv') + ' (' + status.data.tv.total_results + ')', 
                    results: sortResultsByVoteAverage(status.data.tv.results),
                    total_results: status.data.tv.total_results
                })

                oncomplite(fulldata)
            }
            else onerror()
        }

    get('company/' + params.id,params,(json)=>{
        status.append('company', json)
    },status.error.bind(status), {life: day * 7})

    get('discover/movie?sort_by=vote_count.desc&with_companies=' + params.id,params,(json)=>{
        status.append('movie', json)
    },status.error.bind(status), {life: day * 7})

    get('discover/tv?sort_by=vote_count.desc&with_companies=' + params.id,params,(json)=>{
        status.append('tv', json)
    },status.error.bind(status), {life: day * 7})
}

function seasons(tv, from, oncomplite){
    let status = new Status(from.length)
        status.onComplite = oncomplite

    from.forEach(season => {
        get('tv/'+tv.id+'/season/'+season,{},(json)=>{
            status.append(''+season, json)
        },status.error.bind(status), {life: day * 3})
    })
}

function parsePG(movie){
    let pg
    let cd = Storage.field('language')

    if(movie.content_ratings){
        try{
            let find = movie.content_ratings.results.find(a=>a.iso_3166_1 == cd.toUpperCase())

            if(!find) find = movie.content_ratings.results.find(a=>a.iso_3166_1 == 'US')
            
            if(find) pg = Utils.decodePG(find.rating)
        }
        catch(e){}
    }
    
    if(movie.release_dates && movie.release_dates.results && !pg){
        try{
            let find = movie.release_dates.results.find(a=>a.iso_3166_1 == cd.toUpperCase())

            if(!find) find = movie.release_dates.results.find(a=>a.iso_3166_1 == 'US')

            if(find && find.release_dates.length){
                pg = Utils.decodePG(find.release_dates[0].certification)
            }
        }
        catch(e){}
    }
    
    if(movie.restrict) pg = movie.restrict + '+'

    return pg
}

function parseCountries(movie){
    let iso_countries = {
        'AD' : Lang.translate('country_ad'),
        'AE' : Lang.translate('country_ae'),
        'AF' : Lang.translate('country_af'),
        //'AG' : 'Antigua And Barbuda',
        //'AI' : 'Anguilla',
        'AL' : Lang.translate('country_al'),
        'AM' : Lang.translate('country_am'),
        //'AN' : 'Netherlands Antilles',
        'AO' : Lang.translate('country_ao'),
        //'AQ' : 'Antarctica',
        'AR' : Lang.translate('country_ar'),
        //'AS' : 'American Samoa',
        'AT' : Lang.translate('country_at'),
        'AU' : Lang.translate('country_au'),
        'AW' : Lang.translate('country_aw'),
        'AZ' : Lang.translate('country_az'),
        'BA' : Lang.translate('country_ba'),
        //'BB' : 'Barbados',
        'BD' : Lang.translate('country_bd'),
        'BE' : Lang.translate('country_be'),
        //'BF' : 'Burkina Faso',
        'BG' : Lang.translate('country_bg'),
        'BH' : Lang.translate('country_bh'),
        'BI' : Lang.translate('country_bi'),
        'BJ' : Lang.translate('country_bj'),
        //'BL' : 'Saint Barthelemy',
        //'BM' : 'Bermuda',
        //'BN' : 'Brunei Darussalam',
        'BO' : Lang.translate('country_bo'),
        'BR' : Lang.translate('country_br'),
        'BS' : Lang.translate('country_bs'),
        'BT' : Lang.translate('country_bt'),
        //'BV' : 'Bouvet Island',
        'BW' : Lang.translate('country_bw'),
        'BY' : Lang.translate('country_by'),
        //'BZ' : 'Belize',
        'CA' : Lang.translate('country_ca'),
        //'CC' : 'Cocos (Keeling) Islands',
        //'CD' : 'Congo, Democratic Republic',
        //'CF' : 'Central African Republic',
        //'CG' : 'Congo',
        'CH' : Lang.translate('country_ch'),
        //'CI' : 'Cote D\'Ivoire',
        //'CK' : 'Cook Islands',
        'CL' : Lang.translate('country_cl'),
        'CM' : Lang.translate('country_cm'),
        'CN' : Lang.translate('country_cn'),
        'CO' : Lang.translate('country_co'),
        'CR' : Lang.translate('country_cr'),
        'CU' : Lang.translate('country_cu'),
        'CV' : Lang.translate('country_cv'),
        //'CX' : 'Christmas Island',
        'CY' : Lang.translate('country_cy'),
        'CZ' : Lang.translate('country_cz'),
        'DE' : Lang.translate('country_de'),
        'DJ' : Lang.translate('country_dj'),
        'DK' : Lang.translate('country_dk'),
        //'DM' : 'Dominica',
        'DO' : Lang.translate('country_do'),
        'DZ' : Lang.translate('country_dz'),
        'EC' : Lang.translate('country_ec'),
        'EE' : Lang.translate('country_ee'),
        'EG' : Lang.translate('country_eg'),
        //'EH' : 'Western Sahara',
        //'ER' : 'Eritrea',
        'ES' : Lang.translate('country_es'),
        'ET' : Lang.translate('country_et'),
        'FI' : Lang.translate('country_fi'),
        //'FJ' : 'Fiji',
        //'FK' : 'Falkland Islands (Malvinas)',
        //'FM' : 'Micronesia, Federated States Of',
        'FO' : Lang.translate('country_fo'),
        'FR' : Lang.translate('country_fr'),
        'GA' : Lang.translate('country_ga'),
        'GB' : Lang.translate('country_gb'),
        //'GD' : 'Grenada',
        'GE' : Lang.translate('country_ge'),
        //'GF' : 'French Guiana',
        //'GG' : 'Guernsey',
        'GH' : Lang.translate('country_gh'),
        //'GI' : 'Gibraltar',
        'GL' : Lang.translate('country_gl'),
        //'GM' : 'Gambia',
        //'GN' : 'Guinea',
        'GP' : Lang.translate('country_gp'),
        //'GQ' : 'Equatorial Guinea',
        'GR' : Lang.translate('country_gr'),
        //'GS' : 'South Georgia And Sandwich Isl.',
        'GT' : Lang.translate('country_gt'),
        //'GU' : 'Guam',
        //'GW' : 'Guinea-Bissau',
        //'GY' : 'Guyana',
        'HK' : Lang.translate('country_hk'),
        //'HM' : 'Heard Island & Mcdonald Islands',
        //'HN' : 'Honduras',
        'HR' : Lang.translate('country_hr'),
        'HT' : Lang.translate('country_ht'),
        'HU' : Lang.translate('country_hu'),
        'ID' : Lang.translate('country_id'),
        'IE' : Lang.translate('country_ie'),
        'IL' : Lang.translate('country_il'),
        //'IM' : 'Isle Of Man',
        'IN' : Lang.translate('country_in'),
        //'IO' : 'British Indian Ocean Territory',
        'IQ' : Lang.translate('country_iq'),
        'IR' : Lang.translate('country_ir'),
        'IS' : Lang.translate('country_is'),
        'IT' : Lang.translate('country_it'),
        //'JE' : 'Jersey',
        'JM' : Lang.translate('country_jm'),
        'JO' : Lang.translate('country_jo'),
        'JP' : Lang.translate('country_jp'),
        'KE' : Lang.translate('country_ke'),
        'KG' : Lang.translate('country_kg'),
        'KH' : Lang.translate('country_kh'),
        //'KI' : 'Kiribati',
        //'KM' : 'Comoros',
        //'KN' : 'Saint Kitts And Nevis',
        'KP' : Lang.translate('country_kp'),
        'KR' : Lang.translate('country_kr'),
        'KW' : Lang.translate('country_kw'),
        //'KY' : 'Cayman Islands',
        'KZ' : Lang.translate('country_kz'),
        'LA' : Lang.translate('country_la'),
        'LB' : Lang.translate('country_lb'),
        //'LC' : 'Saint Lucia',
        'LI' : Lang.translate('country_li'),
        'LK' : Lang.translate('country_lk'),
        'LR' : Lang.translate('country_lr'),
        //'LS' : 'Lesotho',
        'LT' : Lang.translate('country_lt'),
        'LU' : Lang.translate('country_lu'),
        'LV' : Lang.translate('country_lv'),
        'LY' : Lang.translate('country_ly'),
        'MA' : Lang.translate('country_ma'),
        'MC' : Lang.translate('country_mc'),
        'MD' : Lang.translate('country_md'),
        'ME' : Lang.translate('country_me'),
        //'MF' : 'Saint Martin',
        //'MG' : 'Madagascar',
        //'MH' : 'Marshall Islands',
        'MK' : Lang.translate('country_mk'),
        //'ML' : 'Mali',
        'MM' : Lang.translate('country_mm'),
        'MN' : Lang.translate('country_mn'),
        'MO' : Lang.translate('country_mo'),
        //'MP' : 'Northern Mariana Islands',
        //'MQ' : 'Martinique',
        //'MR' : 'Mauritania',
        //'MS' : 'Montserrat',
        'MT' : Lang.translate('country_mt'),
        'MU' : Lang.translate('country_mu'),
        'MV' : Lang.translate('country_mv'),
        'MW' : Lang.translate('country_mw'),
        'MX' : Lang.translate('country_mx'),
        'MY' : Lang.translate('country_my'),
        'MZ' : Lang.translate('country_mz'),
        'NA' : Lang.translate('country_na'),
        //'NC' : 'New Caledonia',
        'NE' : Lang.translate('country_ne'),
        //'NF' : 'Norfolk Island',
        'NG' : Lang.translate('country_ng'),
        'NI' : Lang.translate('country_ni'),
        'NL' : Lang.translate('country_nl'),
        'NO' : Lang.translate('country_no'),
        'NP' : Lang.translate('country_np'),
        //'NR' : 'Nauru',
        //'NU' : 'Niue',
        'NZ' : Lang.translate('country_nz'),
        'OM' : Lang.translate('country_om'),
        'PA' : Lang.translate('country_pa'),
        'PE' : Lang.translate('country_pe'),
        //'PF' : 'French Polynesia',
        'PG' : Lang.translate('country_pg'),
        'PH' : Lang.translate('country_ph'),
        'PK' : Lang.translate('country_pk'),
        'PL' : Lang.translate('country_pl'),
        //'PM' : 'Saint Pierre And Miquelon',
        //'PN' : 'Pitcairn',
        'PR' : Lang.translate('country_pr'),
        'PS' : Lang.translate('country_ps'),
        'PT' : Lang.translate('country_pt'),
        //'PW' : 'Palau',
        'PY' : Lang.translate('country_py'),
        'QA' : Lang.translate('country_qa'),
        //'RE' : 'Reunion',
        'RO' : Lang.translate('country_ro'),
        'RS' : Lang.translate('country_rs'),
        'RU' : Lang.translate('country_ru'),
        'RW' : Lang.translate('country_rw'),
        'SA' : Lang.translate('country_sa'),
        //'SB' : 'Solomon Islands',
        //'SC' : 'Seychelles',
        'SD' : Lang.translate('country_sd'),
        'SE' : Lang.translate('country_se'),
        'SG' : Lang.translate('country_sg'),
        //'SH' : 'Saint Helena',
        'SI' : Lang.translate('country_si'),
        //'SJ' : 'Svalbard And Jan Mayen',
        'SK' : Lang.translate('country_sk'),
        //'SL' : 'Sierra Leone',
        //'SM' : 'San Marino',
        'SN' : Lang.translate('country_sn'),
        //'SO' : 'Somalia',
        //'SR' : 'Suriname',
        //'ST' : 'Sao Tome And Principe',
        'SU' : Lang.translate('country_su'),
        'SV' : Lang.translate('country_sv'),
        'SY' : Lang.translate('country_sy'),
        //'SZ' : 'Swaziland',
        //'TC' : 'Turks And Caicos Islands',
        //'TD' : 'Chad',
        //'TF' : 'French Southern Territories',
        //'TG' : 'Togo',
        'TH' : Lang.translate('country_th'),
        'TJ' : Lang.translate('country_tj'),
        //'TK' : 'Tokelau',
        //'TL' : 'Timor-Leste',
        'TM' : Lang.translate('country_tm'),
        'TN' : Lang.translate('country_tn'),
        //'TO' : 'Tonga',
        'TR' : Lang.translate('country_tr'),
        //'TT' : 'Trinidad And Tobago',
        //'TV' : 'Tuvalu',
        'TW' : Lang.translate('country_tw'),
        'TZ' : Lang.translate('country_tz'),
        'UA' : Lang.translate('country_ua'),
        'UG' : Lang.translate('country_ug'),
        //'UM' : 'United States Outlying Islands',
        'US' : Lang.translate('country_us'),
        'UY' : Lang.translate('country_uy'),
        'UZ' : Lang.translate('country_uz'),
        //'VA' : 'Holy See (Vatican City State)',
        //'VC' : 'Saint Vincent And Grenadines',
        'VE' : Lang.translate('country_ve'),
        //'VG' : 'Virgin Islands, British',
        //'VI' : 'Virgin Islands, U.S.',
        'VN' : Lang.translate('country_vn'),
        //'VU' : 'Vanuatu',
        //'WF' : 'Wallis And Futuna',
        'WS' : Lang.translate('country_ws'),
        'YE' : Lang.translate('country_ye'),
        //'YT' : 'Mayotte',
        'YU' : Lang.translate('country_yu'),
        'ZA' : Lang.translate('country_za'),
        'ZM' : Lang.translate('country_zm'),
        'ZW' : Lang.translate('country_zw')
    }

    return movie.production_countries ? movie.production_countries.map(a => {
        //let cc = 'country_' + a.iso_3166_1.toLowerCase()
        //return Lang.translate(cc) // FIXME! return a.name as fallback
        if (iso_countries.hasOwnProperty(a.iso_3166_1)) {
          return iso_countries[a.iso_3166_1]
        } else {
          return a.name
        }
    }) : ''
}

function getGenresNameFromIds(card_type, ids){
    let finded = []
    let where  = genres[card_type]
    
    ids.forEach(a=>{
        let find = where.find(i=>i.id == a)

        if(find) finded.push(Utils.capitalizeFirstLetter(Lang.translate(find.title)))
    })

    return finded
}

function clear(){
    network.clear()
}

export default {
    homeTabContent,
    main,
    menu,
    img,
    full,
    list,
    category,
    search,
    multi,
    clear,
    company,
    person,
    seasons,
    find,
    external_ids,
    get,
    menuCategory,
    discovery,
    parsePG,
    parseCountries,
    genres,
    keywords,
    external_imdb_id,
    getGenresNameFromIds,
    videos
}
