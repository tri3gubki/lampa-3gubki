// Общие утилиты для торрент-модалок (фильмы / сериалы / аниме).
// Фильтр мусора + релевантности, раскладка по бакетам качества.
// Разбор названия релиза вынесен в ./release (чистые тестируемые функции).

import Release from './release'
import Storage from '../../core/storage/storage'

// Профиль предпочтений для авто-выбора (возможности ТВ + вкус). Берётся из
// настроек (Storage), дефолт — release.DEFAULT_PROFILE.
//
// ВАЖНО: Storage.field(name) для НЕзарегистрированного поля возвращает строку
// "undefined" (Params.field → Storage.get(name, defaults[name] + ''), а
// undefined + '' === "undefined"). Поэтому `|| default` НЕ срабатывает —
// "undefined" истинно. Валидируем значение по списку допустимых: невалидное
// (в т.ч. "undefined"/'') → дефолт.
function pickField(key, def, allowed){
    let v = Storage.field(key)
    return (typeof v === 'string' && allowed.indexOf(v) >= 0) ? v : def
}
function getProfile(){
    let d = Release.DEFAULT_PROFILE
    return {
        // voice и priority убраны из профиля — зашиты (voice → «русская» в release.
        // score; priority → «баланс»). Настройки скрыты из UI, тюнятся в коде.
        hdr:      pickField('torr_profile_hdr', d.hdr, ['hdr', 'sdr']),
        priority: d.priority   // DEFAULT_PROFILE.priority = 'balance'
    }
}

// Качество автоплея для кнопки «Смотреть» (настройка пользователя): конкретный
// тир ('4khdr'|'4k'|'1080') → выбор качества пропускаем, берём его (а нет —
// лучшее доступное); 'ask' (дефолт) → показываем выбор, когда вариантов >1.
function autoplayQuality(){
    return pickField('torr_autoplay_quality', 'ask', ['ask', '4khdr', '4k', '1080'])
}


// Доп. названия из TMDB alternative_titles — для языконезависимого матчинга
// (региональные/переводные варианты, которыми может быть назван релиз на трекере).
// Только релевантные регионы (RU/US/GB/UA + страна языка оригинала) и только
// МНОГОсловные (≥2 токена): одиночные («Noir» для «Паук-Нуар») слишком общие и
// дают ложные совпадения. Расширяет titles[] для relevance (берётся максимум).
function altTitles(card){
    let out = []
    let alt = card && card.alternative_titles && card.alternative_titles.titles
    if(!alt || !alt.length) return out
    let ok = {ru: 1, us: 1, gb: 1, ua: 1}
    let oc = {ko: 'kr', ja: 'jp', zh: 'cn', en: 'us', uk: 'ua', ru: 'ru'}[(card && card.original_language) || '']
    if(oc) ok[oc] = 1
    let seen = {}
    for(let i = 0; i < alt.length; i++){
        let a = alt[i]
        if(!a || !a.title || !ok[((a.iso_3166_1 || '') + '').toLowerCase()]) continue
        if(Release.tokens(a.title).length < 2) continue        // одиночные — слишком общие
        let key = a.title.toLowerCase()
        if(!seen[key]){ seen[key] = 1; out.push(a.title) }
    }
    return out
}

// Анимация/аниме по TMDB-карточке (жанр 16 ИЛИ японский оригинал) — для особой
// обработки: аниме на Kinozal идёт СКВОЗНОЙ нумерацией серий (не TMDB-сезонами),
// и субтитры там норма (не штрафуем за отсутствие дубляжа).
function isAnim(card){
    if(!card) return false
    if(card.original_language === 'ja') return true
    let g = card.genres
    if(Array.isArray(g)) for(let i = 0; i < g.length; i++){ if(g[i] && (g[i].id === 16 || g[i] === 16)) return true }
    return false
}

// Год сезона попадает в диапазон годов раздачи (±1). Для сборников/аниме-паков с
// диапазоном лет в названии («1999-2024») строгий ±1 (yearOk) не подходит.
function yearInRange(title, year){
    if(!year) return true
    let ys = ((title || '').match(/\b(?:19|20)\d{2}\b/g) || []).map(y => parseInt(y, 10))
    if(!ys.length) return true
    return year >= Math.min.apply(null, ys) - 1 && year <= Math.max.apply(null, ys) + 1
}

const TRASH_TAGS_RE = /\b(cam|hdcam|ts|hdts|hdtc|tc|telesync|telecine|workprint|screener|dvdscr)\b/i

// Минимальный размер фильма ПО КАЧЕСТВУ (раньше был плоский 3 ГБ — выкидывал
// нормальный лёгкий 1080p WEB-DL ~2.5 ГБ и пропускал фейковый «4K» на 3 ГБ).
const GB = 1024 * 1024 * 1024
const MIN_MOVIE_SIZE = {
    'remux': 4 * GB,
    '4khdr': 6 * GB,
    '4k':    6 * GB,
    '1080':  1.5 * GB,
    '720':   0.7 * GB,
    'sd':    0.25 * GB
}

// Порог релевантности названию (симметричный Дайс, см. release.relevance).
// 0.6 — у нужной раздачи имя совпадает с запросом ≈1.0; чужие надмножества того
// же слова («Друзья и соседи»=0.5, «Лунтик и его друзья»=0.4) отсекаются. Год
// добивает сиквелы/одноимённые того же типа. Recall (старый) этого не умел.
const REL_MIN = 0.6
// Заметная разница релевантности названия в bucketize = РАЗНЫЙ фильм (короткое имя
// + лишнее слово: «Ритмы мечты»/«Мечты сбываются» при запросе «Мечты»). Такой
// релиз НЕ должен бить точное совпадение живучестью — _rel решает рано, до сидеров.
// Близкая разница (< порога) = вариации одного фильма → не влияет, дальше качество.
const REL_TIER = 0.2

// Порядок качеств — лучшее → худшее. 'sd' (DVDRip/DVD Remux/SATRip) — последний,
// нужен для старых сериалов/фильмов, у которых нет HD-раздач вовсе.
// 'remux' — ОТДЕЛЬНЫЙ бакет «тяжёлых» (Remux / BDRip-в-одном-mkv), ВНЕ разрешений.
// Стоит ПОСЛЕ всех по-разрешению, чтобы фокус/рекомендация по умолчанию (buckets[0])
// доставались ЖИВОЙ лёгкой раздаче, а тяжёлое было отдельной кнопкой выбора качества.
const QUALITY_ORDER = ['4khdr', '4k', '1080', '720', 'sd', 'remux']
const QUALITY_LABEL = {
    '4khdr': '4K HDR',
    '4k':    '4K',
    '1080':  '1080p',
    '720':   '720p',
    'sd':    'SD',
    'remux': 'Remux'
}

/**
 * Качество раздачи по названию: '4khdr'|'4k'|'1080'|'720'|'sd'|null.
 * 2160p+HDR/DV → 4khdr; 2160p без HDR → 4k. SD-источник (DVDRip/DVD Remux/
 * SATRip) без HD-разрешения → 'sd' (старые сериалы/фильмы иначе терялись).
 * 1080p+HDR → null (отсекаем): настоящий HDR — это UHD/4K-мастеринг; «1080p HDR»
 * почти всегда фейк/тонмап-перекодировка с битым цветом на SDR-панели. 1080 =
 * только SDR; кому нужен HDR — берёт 4khdr.
 */
function detectQuality(title){
    let src = Release.source(title)
    // ТОЛЬКО Remux/BDRemux («BluRay в одном mkv», БЕЗ перекодирования — десятки ГБ) —
    // в ОТДЕЛЬНЫЙ бакет «Remux», ВНЕ бакетов по разрешению. Так ★ обычного качества
    // достаётся живой ЛЁГКОЙ раздаче (WEB-DL с бóльшими сидерами), а тяжёлое — отдельной
    // кнопкой (осознанный выбор юзера). BDRip (СЖАТЫЙ рип) сюда НЕ относим — это обычная
    // лёгкая раздача, её место в бакете по разрешению. SD-remux (DVD) → 'sd'.
    if(src === 'remux' && !Release.isSD(title)) return 'remux'

    let res = Release.resolution(title)
    if(res === '2160') return Release.isHDR(title) ? '4khdr' : '4k'
    if(res === '1080') return Release.isHDR(title) ? null : '1080'
    if(res === '720')  return '720'
    if(res === '480')  return 'sd'

    // Нет ЧИСЛА разрешения — рипы «BDRip-AVC» / «HDRip» / «WEB-DLRip» без тега 720p/
    // 1080p. Раньше → null → фильтр их ВЫБРАСЫВАЛ. Трактуем по ИСТОЧНИКУ: BluRay(BDRip)/
    // WEB/HDTV-рип без res → HD-класс (720p-тир, выше DVD и проходит фильтр); SD/DVD → sd.
    if(Release.isSD(title)) return 'sd'
    if(src === 'bluray' || src === 'webdl' || src === 'webrip' || src === 'hdrip' || src === 'hdtv') return '720'
    return null
}

/** Сезон(ы) раздачи: {from,to}|null. Обёртка над release.parseSeasonEpisode. */
function detectSeason(title){
    return Release.parseSeasonEpisode(title).season
}

/**
 * Дедуп раздач по сигнатуре «качество|кодек|bucket-размера(100MB)» — схлопывает
 * одинаковые релизы (в т.ч. с разных трекеров) в самый живой. Object-based +
 * массив порядка: НЕ используем Map/Array.from(values()) — на старом WebKit
 * (Apple TV / webOS) Map-итератор может не работать и список окажется пустым.
 */
function dedupe(items){
    let seen = {}, order = []
    items.forEach(it => {
        let q      = detectQuality(it.Title)
        let c      = Release.codec(it.Title) || '-'
        let bucket = Math.round((it.Size || 0) / (100 * 1024 * 1024))
        let key    = q + '|' + c + '|' + bucket
        let prev   = seen[key]
        if(!prev){ seen[key] = it; order.push(key) }
        else if((it.Seeders || 0) > (prev.Seeders || 0)) seen[key] = it
    })
    let out = []
    for(let i = 0; i < order.length; i++) out.push(seen[order[i]])
    return out
}

/**
 * Фильтр мусора для фильмов: живые (Seeders ≥ 1), с распознанным качеством, не
 * камрипы/сканы, размером ≥ порога по качеству, совпадающие по НАЗВАНИЮ и году.
 * Каждой выжившей раздаче проставляется ._rel (релевантность) для ранжирования.
 *
 * @param {Array} items — Results от Parser
 * @param {{titles?:string[], year?:number}} [query] — названия (orig+лок) и год
 *   карточки для матчинга. Без query проверка названия/года пропускается.
 * @returns {Array}
 */
function filterMovies(items, query){
    if(!Array.isArray(items)) return []
    query = query || {}
    let titles  = query.titles || []
    let year    = query.year || 0
    let profile = query.profile || getProfile()
    let runtime = query.runtime || 0
    // Гигиена липких флагов на кэшированных объектах (см. filterSeries).
    items.forEach(it => { it._pack = false; it._altVersion = false })

    let clean = items.filter(it => {
        if((it.Seeders || 0) < 1) return false
        if(TRASH_TAGS_RE.test(it.Title || '')) return false
        if(Release.isUpscale(it.Title)) return false     // нейросетевой апскейл (фейк-4K) — вон
        if(profile.hdr === 'sdr' && Release.isHDR(it.Title)) return false  // SDR-ТВ — HDR не показываем (отброс до ранжирования)
        if(Release.isDiscImage(it.Title)) return false   // образ диска (BDMV/ISO) — плеер не читает, нужен Remux
        if(!query.anim && Release.isExternalAudio(it.Title)) return false // RUS(ext): для аниме играбельно через /hls, см. filterSeries
        if(Release.isCollection(it.Title)) return false  // дилогия/коллекция — это не один фильм
        let q = detectQuality(it.Title)
        if(!q) return false
        if((it.Size || 0) < (MIN_MOVIE_SIZE[q] || 0)) return false
        if(!Release.yearOk(it.Title, year)) return false
        let rel = Release.relevance(it.Title, titles)
        if(rel < REL_MIN) return false
        it._rel   = rel
        it._score = Release.score(it.Title, {
            sizeBytes: it.Size, runtimeMin: runtime, seeders: it.Seeders,
            leechers: it.Peers, torStatus: it.TorStatus,
            videoBitrateKbps: it.VideoBitrate, anim: query.anim, profile: profile
        })
        // Абсолютная ступень сортировки «с русской всегда выше» (bucketize);
        // аниме не помечаем — саб там легитимный выбор.
        it._noRus = !query.anim && !Release.hasRusAudio(it.Title)
        return true
    })

    return dedupe(clean)
}

/** Шоу выпущено с канон-версией «нуар» (ч/б)? — имя содержит «нуар»/«noir».
 *  Тогда цветную версию демоутим (см. _altVersion). */
function prefersNoir(titles){
    return (titles || []).some(t => /нуар|noir/i.test(String(t || '')))
}

/**
 * Фильтр для сериалов: ТОЛЬКО точный сезон. Живые, с качеством, не камрипы, БЕЗ
 * спецматериалов и одиночных эпизодов (нужны именно сезоны), совпадающие по
 * названию и году. Сборники (диапазон сезонов) — в filterSeriesPacks.
 *
 * @param {Array} items
 * @param {number} season_number — нужный сезон
 * @param {number} [season_year] — год сезона (TMDB) для дисамбигуации
 * @param {string[]} [titles] — названия шоу (лок+orig) для матчинга
 * @returns {Array}
 */
function filterSeries(items, season_number, season_year, titles, opts){
    if(!Array.isArray(items)) return []
    titles = titles || []
    opts = opts || {}
    let profile = getProfile()
    // Гигиена липких флагов: объекты Results живут в SearchCache 10 минут и
    // переиспользуются между сезонами — _pack/_altVersion, выставленные при
    // просмотре ОДНОГО сезона, искажали ранжирование СЛЕДУЮЩЕГО (порядок
    // просмотра сезонов влиял на ★, AUDIT-2026-07-09 R8). Пересчитываем с нуля.
    items.forEach(it => { it._pack = false; it._altVersion = false })
    // Нуар-шоу (Spider-Noir и т.п.) выходят в ДВУХ версиях: ч/б «Нуар» (канон) и
    // колоризованной «Цветная». Если имя шоу содержит «нуар/noir» — канон именно
    // ч/б → цветную версию ДЕМОУТИМ (`_altVersion`), чтобы ★ был на нуар-версии,
    // а цветная/прочие ушли ниже (доп. список).
    let preferNoir = prefersNoir(titles)

    // Имя арки/сезона из TMDB (Блич S2 = «Тысячелетняя кровавая война»): такие
    // сезоны на трекерах живут ОТДЕЛЬНЫМ заголовком с ВНУТРЕННЕЙ нумерацией
    // серий — ни релевантность по имени шоу, ни абс-окна их не находят
    // (сезонная валидация 2026-07-02: Блич S2 пустой). Матчим по
    // ОТЛИЧИТЕЛЬНЫМ токенам арки — тем, которых нет в имени шоу: иначе арка
    // «Хвост феи. Начало» (имя шоу + слово) ложно матчила ЛЮБОЙ релиз шоу.
    // Релиз должен содержать ВСЕ отличительные токены арки.
    let arcName = ((opts.seasonName || '') + '').trim()
    let arcDistinct = null
    if(arcName){
        let showTok = {}
        titles.forEach(t => Release.tokens(t).forEach(w => { showTok[w] = 1 }))
        arcDistinct = Release.tokens(arcName).filter(w => !showTok[w])
        if(!arcDistinct.length) arcDistinct = null   // арка неотличима от имени шоу
    }
    let arcOk = (title) => {
        if(!arcDistinct) return false
        let has = {}
        Release.tokens(title).forEach(w => { has[w] = 1 })
        for(let i = 0; i < arcDistinct.length; i++) if(!has[arcDistinct[i]]) return false
        return true
    }

    let clean = items.filter(it => {
        if((it.Seeders || 0) < 1) return false
        if(TRASH_TAGS_RE.test(it.Title || '')) return false
        if(Release.isUpscale(it.Title)) return false   // нейросетевой апскейл (фейк-4K) — вон
        if(Release.isDiscImage(it.Title)) return false // образ диска (BDMV/ISO) — плеер не читает, нужен Remux
        // RUS(ext) (рус. озвучка отдельными файлами) — для АНИМЕ ПУСКАЕМ: сервер
        // склеивает внешнюю дорожку с видео в единый HLS-поток (/hls, выбор дорожки,
        // рус по умолчанию), так что дубляж играет. Не-аниме фильтруем как раньше.
        if(!opts.anim && Release.isExternalAudio(it.Title)) return false
        if(profile.hdr === 'sdr' && Release.isHDR(it.Title)) return false  // SDR-ТВ — HDR не показываем
        if(!detectQuality(it.Title)) return false
        if(Release.isSpecial(it.Title)) return false        // спецматериалы/доп/трейлеры — убрать
        if(Release.isSingleEpisode(it.Title)) return false  // один эпизод — это не сезон
        if(Release.isFilm(it.Title)) return false           // полнометражный фильм — не серия сезона

        let pe = Release.parseSeasonEpisode(it.Title || '')
        let s = pe.season
        // OVA/OAD/ONA БЕЗ номера сезона — бонусные спецэпизоды (Атака титанов «OAD
        // [8 из 8]» подмешивалась в S1 через абс-сопоставление серий). Сезон-пак с
        // бонус-OVA имеет номер сезона (s) → не трогаем.
        if(Release.isOVA(it.Title) && !s) return false
        let yok
        // ТВ-юнит (anime_units.tvUnits): у шоу трекерная «ТВ-ось» не совпадает
        // с TMDB-сезонами (Гинтама, финал Хвоста Феи как ТВ-3) — юнит матчит
        // ТОЛЬКО явный сезон своего номера, без проверки года.
        if(opts.tvUnit){
            if(!(s && s.from === s.to && s.from === opts.tvUnit)) return false
            yok = true
        } else if(opts.jp){
            // ЯПОНСКОЕ аниме: нумерация серий на трекерах СМЕШАННАЯ — либо
            // ОТНОСИТЕЛЬНАЯ по сезону («3 сезон: 1-12»), либо СКВОЗНАЯ без сезона
            // («One Piece 1-1000 серии»). ПОРЯДОК ВАЖЕН:
            // 1) Если есть ЯВНЫЙ номер сезона — матчим ПО НЕМУ (релиз с относит.
            //    нумерацией). Иначе «2 сезон: 1-11» ложно попадал бы в S1 (его
            //    относит. серии 1-11 ∈ абс-диапазон S1) — реальный баг.
            // 2) Нет явного сезона (сквозная) — по АБСОЛЮТНОМУ диапазону серий
            //    против absStart..absEnd (кумулятив episode_count из TMDB).
            let seasonEps = (opts.absEnd >= opts.absStart) ? (opts.absEnd - opts.absStart + 1) : 0
            let relSpan   = pe.episode ? (pe.episode.to - pe.episode.from + 1) : 0
            let markPack  = () => { if(seasonEps && relSpan > seasonEps * 1.5 && relSpan > seasonEps + 6) it._pack = true }
            if(s && s.from === s.to){
                if(s.from !== season_number && !arcOk(it.Title)) return false // явный сезон — строго свой (кроме совпавшей арки)
                // Строгий yearOk не годится: части сезона аниме выходят в РАЗНЫЕ
                // годы (АоТ ТВ-4 2020 → Части 2022/2023). Но совсем без года в
                // сезоны АНИМЕ просачивался одноимённый live-action (Netflix
                // «Ван-Пис» 2023 с «Сезон: 1» лез в S1 аниме 1999). Мягкое окно:
                // годы релиза должны НАЧИНАТЬСЯ не позже season_year+4 (запас на
                // поздние части) и ЗАКАНЧИВАТЬСЯ не раньше season_year-1.
                let ys = ((it.Title || '') + '').match(/\b(?:19|20)\d{2}\b/g)
                if(ys && ys.length && season_year){
                    let nums = ys.map(Number)
                    let ymin = Math.min.apply(null, nums), ymax = Math.max.apply(null, nums)
                    // Оценочный год (интерполяция дат TMDB, opts.yearEst) —
                    // шире допуск: оценка может гулять на годы.
                    let up = opts.yearEst ? 8 : 4, dn = opts.yearEst ? 3 : 1
                    if(ymin > season_year + up || ymax < season_year - dn) return false
                }
                yok = true
                markPack()                                     // «1 сезон: 1-220» (Наруто, шире TMDB-сезона) → пак
            } else if(s && s.from !== s.to){
                // Многосезонный сборник («1-2 сезоны») → запас, если содержит сезон.
                if(season_number < s.from || season_number > s.to) return false
                yok = yearInRange(it.Title, season_year)
                it._pack = true
            } else if(pe.episode && opts.absStart && opts.absEnd >= opts.absStart){
                // Арочный релиз с ВНУТРЕННЕЙ нумерацией ([1-13 из 13] у арки):
                // абс-окно шоу его отвергло бы — совпадение имени арки сильнее.
                if(pe.episode.to < opts.absStart || pe.episode.from > opts.absEnd){
                    if(!arcOk(it.Title)) return false
                }
                // Год — только «не моложе сезона»: сквозные релизы несут год СТАРТА
                // франшизы («Ван-Пис … [1999, …]» ≤ года любого сезона), а строгий
                // yearInRange ложно резал ВСЕ поздние сезоны (S21+ пустые, репорт
                // 2026-07-02). Но перепаковки арок с ВНУТРЕННЕЙ нумерацией («Остров
                // Рыболюдей [1-19]», 2011) без проверки лезли в ранние сезоны —
                // их выдаёт год ВЫПУСКА (2011 > сезона-1999): min(годов) обязан
                // быть ≤ season_year+1.
                if(season_year){
                    let ys2 = ((it.Title || '') + '').match(/\b(?:19|20)\d{2}\b/g)
                    if(ys2 && ys2.length && Math.min.apply(null, ys2.map(Number)) > season_year + 1) return false
                }
                yok = true
                markPack()                                     // сквозной пак шире сезона → запас
            } else if(season_number === 1 && !s){
                yok = Release.yearOk(it.Title, season_year)    // season-less, трактуем как S1
            } else if(arcOk(it.Title)){
                yok = true                                     // имя арки = принадлежность сезону
            } else {
                return false
            }
        } else if(s){
            if(s.from !== s.to) return false           // точный сезон, не сборник
            if(s.from !== season_number) return false
            yok = Release.yearOk(it.Title, season_year)
        } else {
            // Не аниме: у ОДНОСЕЗОННЫХ шоу Kinozal пишет только серии («1-8 серии
            // из 8», Паук-Нуар) — трактуем как сезон 1. Одиночные/спец уже отсеяны.
            if(season_number !== 1) return false
            yok = Release.yearOk(it.Title, season_year)
        }
        if(!yok) return false

        // «Голый» релиз БЕЗ ЕДИНОГО признака сериальности (ни сезона, ни диапазона
        // серий, ни слов «сезон/серии/эпизод») — почти наверняка ФИЛЬМ-однофамилец:
        // «Кокаиновый медведь» в S1 «Медведя», «Мои друзья» у «Друзей» (валидация
        // 2026-07-10, класс «домин»-аномалий). Год ±1 от свежих однофамильцев не
        // спасает — таким путь в сезон только при ПОЧТИ ТОЧНОМ имени (rel ≥ 0.9).
        // Легитимные season-less раздачи сериалов несут «1-8 серии из 8» → pe.episode.
        let bare = !pe.season && !pe.episode &&
            !/сезон|season|сери[ияй]|episod|эпизод/.test(Release.norm(it.Title))

        // Релевантность: имя ШОУ, а для арочного сезона — ещё и имя АРКИ
        // (длинный арочный заголовок разбавляет Дайс по имени шоу ниже порога).
        let rel = Release.relevance(it.Title, titles)
        if(rel < REL_MIN && arcName) rel = Math.max(rel, Release.relevance(it.Title, [arcName]))
        if(rel < (bare ? 0.9 : REL_MIN)) return false
        it._rel   = rel
        // Число серий В РАЗДАЧЕ (reuse уже разобранного pe) — для ОТНОСИТЕЛЬНОЙ
        // полноты сезона (см. ниже). Сезон-пак без диапазона серий → 0.
        it._epCount = pe.episode ? (pe.episode.to - pe.episode.from + 1) : 0
        if(preferNoir && Release.seriesVersion(it.Title) === 'color') it._altVersion = true
        it._part = Release.seasonPart(it.Title)   // часть многочастного сезона (0 = нет)
        // Юнит-фильтр (аниме, series.js/anime_units): выбран конкретный пункт
        // списка сезонов — «Часть P» держит только релизы этой части,
        // «целиком» — только безчастевые. Оба флага не заданы (обычный сезон/
        // не-аниме) → поведение прежнее: все части вместе, сорт по part.
        if(opts.part && it._part !== opts.part) return false
        if(opts.partWhole && it._part) return false
        return true
    })

    // ОТНОСИТЕЛЬНАЯ полнота сезона: максимум серий, реально доступный В ВЫДАЧЕ —
    // для онгоинга это и есть «полный» на сейчас. score() штрафует релизы НИЖЕ
    // этого максимума (а не по абсолютному TMDB-итогу), так что честный «1-8 из
    // 10» не проигрывает размытому «Сезон 4», пока 9-10 не вышли. Сезон-паки без
    // диапазона серий (0) на максимум не влияют и не штрафуются.
    // _pack-гигапаки ИСКЛЮЧЕНЫ из максимума: «1-1122» Ван-Писа задирал maxEps
    // так, что спред штрафа между «57 из 57» и «1-26» схлопывался ниже TIE —
    // сидовый огрызок забирал ★ у полного сезона (AUDIT-2026-07-09 R5).
    let maxEps = 0
    for(let i = 0; i < clean.length; i++) if(!clean[i]._pack && clean[i]._epCount > maxEps) maxEps = clean[i]._epCount
    for(let i = 0; i < clean.length; i++){
        let it = clean[i]
        // Без длительности (у сезона/пака её толком нет) — score по
        // HDR/источнику/озвучке/здоровью, без битрейта. anim → саб не штрафуется.
        it._score = Release.score(it.Title, {sizeBytes: it.Size, seeders: it.Seeders, leechers: it.Peers, torStatus: it.TorStatus, videoBitrateKbps: it.VideoBitrate, episodes: it._epCount, epRuntime: opts.runtime || 0, seasonEpisodes: opts.seasonEpisodes || 0, maxEpisodes: maxEps, noSizeProxy: true, anim: opts.anim, profile: profile})
        it._noRus = !opts.anim && !Release.hasRusAudio(it.Title)   // ступень «с русской всегда выше»
    }

    return dedupe(clean)
}

/**
 * Запасной фильтр: многосезонные сборники, содержащие нужный сезон. Нужен для
 * старых завершённых сериалов (GoT, Breaking Bad), которые лежат почти только
 * полными сборниками S1-8. Те же исключения (спецматериалы/название), но год
 * проверяется как попадание в диапазон годов сборника.
 *
 * @param {Array} items
 * @param {number} season_number
 * @param {number} [season_year]
 * @param {string[]} [titles]
 * @param {{anim?:boolean}} [opts]
 * @returns {Array}
 */
function filterSeriesPacks(items, season_number, season_year, titles, opts){
    if(!Array.isArray(items)) return []
    titles = titles || []
    opts = opts || {}
    let profile = getProfile()
    let preferNoir = prefersNoir(titles)   // нуар-шоу → цветную версию демоутим

    // Имя арки/сезона из TMDB (Блич S2 = «Тысячелетняя кровавая война»): такие
    // сезоны на трекерах живут ОТДЕЛЬНЫМ заголовком с ВНУТРЕННЕЙ нумерацией
    // серий — ни релевантность по имени шоу, ни абс-окна их не находят
    // (сезонная валидация 2026-07-02: Блич S2 пустой). Матчим по
    // ОТЛИЧИТЕЛЬНЫМ токенам арки — тем, которых нет в имени шоу: иначе арка
    // «Хвост феи. Начало» (имя шоу + слово) ложно матчила ЛЮБОЙ релиз шоу.
    // Релиз должен содержать ВСЕ отличительные токены арки.
    let arcName = ((opts.seasonName || '') + '').trim()
    let arcDistinct = null
    if(arcName){
        let showTok = {}
        titles.forEach(t => Release.tokens(t).forEach(w => { showTok[w] = 1 }))
        arcDistinct = Release.tokens(arcName).filter(w => !showTok[w])
        if(!arcDistinct.length) arcDistinct = null   // арка неотличима от имени шоу
    }
    let arcOk = (title) => {
        if(!arcDistinct) return false
        let has = {}
        Release.tokens(title).forEach(w => { has[w] = 1 })
        for(let i = 0; i < arcDistinct.length; i++) if(!has[arcDistinct[i]]) return false
        return true
    }

    let clean = items.filter(it => {
        if((it.Seeders || 0) < 1) return false
        if(TRASH_TAGS_RE.test(it.Title || '')) return false
        if(Release.isUpscale(it.Title)) return false   // нейросетевой апскейл (фейк-4K) — вон
        if(Release.isDiscImage(it.Title)) return false // образ диска (BDMV/ISO) — плеер не читает, нужен Remux
        if(!opts.anim && Release.isExternalAudio(it.Title)) return false // RUS(ext): для аниме играбельно через /hls, см. filterSeries
        if(profile.hdr === 'sdr' && Release.isHDR(it.Title)) return false  // SDR-ТВ — HDR не показываем
        if(!detectQuality(it.Title)) return false
        if(Release.isSpecial(it.Title)) return false
        if(Release.isFilm(it.Title)) return false           // полнометражный фильм — не серия сезона

        let s = detectSeason(it.Title || '')
        if(!s) return false
        if(s.from === s.to) return false           // только сборники (диапазон)
        if(season_number < s.from || season_number > s.to) return false

        // Год сезона должен попадать в диапазон годов сборника (±1).
        if(season_year){
            let years = ((it.Title || '').match(/\b(?:19|20)\d{2}\b/g) || []).map(y => parseInt(y, 10))
            if(years.length){
                let lo = Math.min.apply(null, years) - 1
                let hi = Math.max.apply(null, years) + 1
                if(season_year < lo || season_year > hi) return false
            }
        }

        let rel = Release.relevance(it.Title, titles)
        if(rel < REL_MIN) return false
        it._rel   = rel
        it._score = Release.score(it.Title, {sizeBytes: it.Size, seeders: it.Seeders, leechers: it.Peers, torStatus: it.TorStatus, videoBitrateKbps: it.VideoBitrate, episodes: (function(e){ return e ? (e.to - e.from + 1) : 0 })(Release.parseSeasonEpisode(it.Title).episode), epRuntime: opts.runtime || 0, seasonEpisodes: opts.seasonEpisodes || 0, noSizeProxy: true, anim: opts.anim, profile: profile})
        it._noRus = !opts.anim && !Release.hasRusAudio(it.Title)   // ступень «с русской всегда выше»
        if(preferNoir && Release.seriesVersion(it.Title) === 'color') it._altVersion = true
        it._part = Release.seasonPart(it.Title)
        return true
    })

    return dedupe(clean)
}

// Все МНОГОсезонные паки (диапазон сезонов) — для отдельной вкладки «Пак сезонов».
// Приоритет: ОХВАТ (больше сезонов = ближе к «все вышедшие») → качество → ближе к
// последнему сезону → сидеры. Топ помечается _best. На каждый — _cover{from,to,n}.
// Не зависит от конкретного сезона (в отличие от filterSeriesPacks).
const PACK_QRANK = { 'remux': 6, '4khdr': 5, '4k': 4, '1080': 3, '720': 2, 'sd': 1 }
function seasonPacks(items, titles, opts){
    if(!Array.isArray(items)) return []
    titles = titles || []
    opts = opts || {}
    let profile = getProfile()
    let preferNoir = prefersNoir(titles)

    let clean = items.filter(it => {
        if((it.Seeders || 0) < 1) return false
        if(TRASH_TAGS_RE.test(it.Title || '')) return false
        if(Release.isUpscale(it.Title)) return false
        if(Release.isDiscImage(it.Title)) return false
        if(!opts.anim && Release.isExternalAudio(it.Title)) return false // RUS(ext): для аниме играбельно через /hls, см. filterSeries
        if(profile.hdr === 'sdr' && Release.isHDR(it.Title)) return false
        let q = detectQuality(it.Title)
        if(!q) return false
        if(Release.isSpecial(it.Title)) return false
        if(Release.isFilm(it.Title)) return false      // полнометражка — не пак сериала
        let s = detectSeason(it.Title || '')
        if(!s || s.from === s.to) return false          // только диапазоны сезонов (паки)
        let rel = Release.relevance(it.Title, titles)
        if(rel < REL_MIN) return false
        it._rel   = rel
        it._cover = { from: s.from, to: s.to, n: s.to - s.from + 1 }
        it._qkey  = q
        if(preferNoir && Release.seriesVersion(it.Title) === 'color') it._altVersion = true
        return true
    })
    clean = dedupe(clean)

    clean.sort((a, b) => {
        let av = a._altVersion ? 1 : 0, bv = b._altVersion ? 1 : 0
        if(av !== bv) return av - bv                                   // неканон (цвет у нуара) ниже
        let cd = b._cover.n - a._cover.n                               // больше сезонов выше
        if(cd) return cd
        let qd = (PACK_QRANK[b._qkey] || 0) - (PACK_QRANK[a._qkey] || 0) // качество выше
        if(qd) return qd
        let td = b._cover.to - a._cover.to                            // ближе к последнему сезону
        if(td) return td
        return (b.Seeders || 0) - (a.Seeders || 0)                    // живее выше
    })
    clean.forEach(it => { it._best = false })
    if(clean.length) clean[0]._best = true
    return clean
}

// Авто-фильтр здоровья в bucketize (без настроек). Порог сидеров для показа =
// min(HEALTH_ABS, лидер×HEALTH_FRAC). HEALTH_ABS=20 — раздачи с ≥20 сидерами
// показываем ВСЕГДА (объективно нормальная скорость), HEALTH_FRAC=0.25 — для
// слабо-сидерных бакетов порог падает, чтобы не опустошать редкие тайтлы.
const HEALTH_ABS  = 20
const HEALTH_FRAC = 0.25

// Пак-фолбэк для ★ (сериалы). Одиночный сезон предпочтительнее многосезонного
// пака — НО только если он реально качаемый. SINGLE_OK — порог «нормального»
// одиночного: с таким числом сидеров он ★, паки его НЕ перебивают (появится
// нормальный одиночный — поднимется в топ-1). Ниже порога (почти мёртвый, как
// R&M S2 = 1 сидер) ★ уходит на самый ЖИВОЙ пак, покрывающий сезон (≥PACK_OK):
// лучше скачать сезон в составе пака, чем висеть на 1-сидерном одиночном.
const SINGLE_OK = 10
const PACK_OK   = 20

// Пол источника. ПРЕМИУМ-трио (remux/bluray/webdl) — выбор «качество↔размер»,
// меж собой НЕ режем. JUNK (webrip/hdtv/dvd/hdrip) скрываем, когда в том же
// бакете (одно разрешение+HDR) есть премиум — на их фоне они избыточны.
// Применяется на ОБЪЕДИНЁННОМ пуле (Kinozal+RuTracker), бэкенд режет то же
// по-трекерно ещё до резолва. Размах источника в score() мягкий (25→2), поэтому
// junk может обойти премиум по сидерам — этот жёсткий пол это исправляет.
const SRC_PREMIUM = {remux: 1, bluray: 1, webdl: 1}
const SRC_JUNK    = {webrip: 1, hdtv: 1, dvd: 1, hdrip: 1}

/**
 * Разложить раздачи по бакетам качества: только непустые, лучшее→худшее, внутри
 * топ-N. Сортировка внутри бакета — по баллу предпочтительности (см. ниже);
 * верхняя раздача помечается `._best=true` («★ рекомендуем»).
 *
 * 720p — только когда нет ничего лучше; SD — только когда нет вообще ничего.
 * @param {Array} items
 * @param {number} [top_n]
 * @returns {[{key:string, label:string, items:Array}]}
 */
// Толеранс «равного качества» в баллах: внутри бакета релизы с разницей score
// ≤ этого считаются равными по качеству → их порядок решают СИДЕРЫ. Поднят 6→16
// (2026-06-15): Remux вынесен в ОТДЕЛЬНЫЙ бакет → внутри бакета остались мелкие
// разрывы (кодек-кредит, битрейт-оценка, асимметрия MediaInfo kinozal↔rutor), а
// они НЕ должны бить высокосидовую раздачу (правило юзера: «больше сидеров = топ»).
// Подтверждено свипом на корпусе (аномалии «★ доминируется» 5→3) + live 10+20
// (фильмы Годзилла/Джокер/Назад: gap 13-15 < 16 → решают сидеры). Крупные разрывы
// (озвучка ±? — но она теперь ~плоская; HDR-аромат) выше 16 по-прежнему решает балл.
const QUALITY_TIE = 16

// Порог «живого» HD-бакета (сидеры): ниже — HD считается полумёртвым и не
// прячет 720-класс (см. bucketize). Значение в духе правила «Remux <30 не
// топ-1»: единицы сидеров ≠ живая альтернатива.
const LIVE_HD_MIN = 10

function bucketize(items, top_n){
    let buckets = {}

    items.forEach(it => {
        let q = detectQuality(it.Title)
        if(!q) return
        if(!buckets[q]) buckets[q] = []
        buckets[q].push(it)
    })

    // 720p — только когда нет ничего ЖИВОГО лучше; SD — только когда нет вообще
    // ничего (старый сериал/фильм без HD-раздач). Remux-бакет = тоже HD-класс.
    // «Живость» HD: макс. сидеров по HD-бакетам ≥ LIVE_HD_MIN. Полумёртвый HD
    // (единицы сидеров) НЕ прячет живой 720-класс — иначе 184-сидерный
    // WEB-DLRip сезона исчезал, а «Рекомендуем» доставалось 5-сидерному паку
    // (репорт владельца 2026-07-02, «Вне кампуса»). Дух того же правила ★:
    // тяжёлое/малосидовое не должно затмевать живую лёгкую альтернативу.
    let hdKeys = ['4khdr', '4k', '1080', 'remux']
    let hasHD  = hdKeys.some(k => buckets[k])
    let hdAlive = hdKeys.some(k => (buckets[k] || []).some(it => (it.Seeders || 0) >= LIVE_HD_MIN))
    if(buckets['720'] && hasHD && hdAlive) delete buckets['720']
    // SD — симметрично 720: прячется только за ЖИВЫМ классом выше. Старый
    // сериал с полумёртвым 1080 (1-2 сидера) и 100+-сидовым DVDRip терял
    // живой SD, ★ уходила полумёртвому HD (AUDIT-2026-07-09 R6).
    let alive720 = (buckets['720'] || []).some(it => (it.Seeders || 0) >= LIVE_HD_MIN)
    if(buckets['sd'] && (hdAlive || alive720)) delete buckets['sd']

    let out = []

    QUALITY_ORDER.forEach(key => {
        let list = buckets[key]
        if(!list || !list.length) return

        // Сортировка по БАЛЛУ предпочтительности (score: HDR под возможности ТВ,
        // источник, битрейт видео, желаемая озвучка, здоровье). При равенстве —
        // по релевантности названию, затем по размеру.
        // Полосы качества/релевантности ЗАЯКОРЕНЫ НА ЛИДЕРЕ списка: фиксированная
        // сетка (round(score/TIE)) ломалась на границе полосы — Δ=8 внутри
        // толеранса раскладывался в СОСЕДНИЕ полосы, и сидерное правило не
        // срабатывало (репро «Prada 2»: 205s kinozal с измеренным битрейтом
        // (+8 баллов) бил 334s rutracker, у которого mytracker битрейт не меряет).
        // Всё в пределах TIE от лидера — его полоса → решают сидеры, как задумано.
        let leadScore = 0, leadRel = 0
        for(let li = 0; li < list.length; li++){
            if((list[li]._score || 0) > leadScore) leadScore = list[li]._score || 0
            if((list[li]._rel || 0) > leadRel)     leadRel   = list[li]._rel || 0
        }
        let scoreBand = (it) => Math.max(0, Math.floor(((leadScore - (it._score || 0)) - 1e-9) / QUALITY_TIE))
        let relBand   = (it) => Math.max(0, Math.floor(((leadRel - (it._rel || 0)) + 1e-9) / REL_TIER))
        list.sort((a, b) => {
            // Многосезонные паки-ЗАПАС (._pack) — всегда НИЖЕ одиночных сезонов
            // (для фильмов ._pack нет → не влияет).
            let pd = (a._pack ? 1 : 0) - (b._pack ? 1 : 0)
            if(pd) return pd
            // Неканон-версия (цветная у нуар-шоу) — НИЖЕ канона (нуар), но выше
            // мёртвых. Для шоу без версий `_altVersion` нет → не влияет.
            let vd = (a._altVersion ? 1 : 0) - (b._altVersion ? 1 : 0)
            if(vd) return vd
            // Многочастный сезон аниме («Часть 1/2/3» = РАЗНЫЕ серии): ★ должна сесть
            // на РАННЮЮ часть (часть 1), а не на мелкую часть 3 по баллу — сортируем
            // по возрастанию части. НО только когда ОБА релиза ЯВНО нумерованы
            // (_part>0). Релиз БЕЗ метки «часть» (_part=0) — это НЕ обязательно полный
            // сезон: бывает тот же кор под другим именем («4 сезон: 1-12») или огрызок
            // (финал «04x29-30»). Раньше _part=0 всегда вставал ВЫШЕ части 1 и крал ★ у
            // живой части 1 (репорт «Доктор Стоун»: мёртвый 1с «4 сезон 1-12» бил 10с
            // «ТВ-4 часть 1»; «Атака титанов»: 2-серийный финал бил часть 1). Если хоть
            // один _part=0 — решают балл/сидеры (ниже); полнота сезона уже в score.
            if(a._part && b._part){ let prt = a._part - b._part; if(prt) return prt }
            // ТРАНЗИТИВНОСТЬ (R9): раньше парные epsilon-сравнения (|Δrel|≥REL_TIER,
            // |Δбалла|≤QUALITY_TIE) давали циклы A<B<C<A — Array.sort с таким
            // компаратором отдаёт движко-зависимый порядок (webOS-WebKit ≠ V8).
            // Полосы (у каждого элемента своя, от лидера — см. выше): семантика
            // та же — «в пределах толеранса решают сидеры» — но порядок строгий
            // и одинаковый на всех движках.
            // Релевантность названия: РАЗНЫЙ фильм (лишнее слово — «Ритмы мечты» при
            // запросе «Мечты») НЕ должен бить точное совпадение живучестью. ТОЛЬКО
            // для одиночек: у паков _rel шумная (имена арок занижают rel).
            if(!a._pack){
                let rb = relBand(a) - relBand(b)
                if(rb) return rb
            }
            // РУССКАЯ ДОРОЖКА — АБСОЛЮТНАЯ ступень (решение владельца 2026-07-10):
            // релиз с русской озвучкой всегда выше релиза без неё. Сидеры/битрейт
            // больше не топят дубляж в пределах толеранса (кейс «Дикий робот»:
            // ★ уходила BDRemux 2xUkr/2xEng при живом ДБ). После релевантности
            // (чужой фильм с дубляжом не бьёт точное совпадение), до полос.
            // Аниме не помечается _noRus (саб — легитимный выбор).
            let nr = (a._noRus ? 1 : 0) - (b._noRus ? 1 : 0)
            if(nr) return nr
            // «Примерно равное качество» (полоса лидера ±TIE) → решают СИДЕРЫ,
            // а не микро-разница балла (hybrid +4, HDR10+ и т.п. — репорт Avatar).
            // Крупные разрывы (тир/разрешение/озвучка — дальняя полоса) решает балл.
            let qb = scoreBand(a) - scoreBand(b)
            if(qb) return qb
            let sd = (b.Seeders || 0) - (a.Seeders || 0)
            if(sd) return sd
            let cd = (b._score || 0) - (a._score || 0)
            if(cd) return cd   // сидеры равны → по баллу в пределах полосы
            let rd = (b._rel || 0) - (a._rel || 0)
            if(rd) return rd
            return (b.Size || 0) - (a.Size || 0)
        })

        // ПОЛ ИСТОЧНИКА: если в бакете есть премиум (remux/bluray/webdl) — скрываем
        // мусорные источники (webrip/hdtv/dvd/hdrip), они избыточны на его фоне.
        // Топ-по-баллу (list[0], будущий ★) не трогаем; премиум меж собой не режем;
        // бакет не опустошаем (нет премиума → ничего не режем).
        if(list.some(it => SRC_PREMIUM[Release.source(it.Title)])){
            let kept = list.filter((it, i) => i === 0 || !SRC_JUNK[Release.source(it.Title)])
            if(kept.length) list = kept
        }

        // АВТО-фильтр ЗДОРОВЬЯ (без ручных настроек): отбрасываем «мусор на фоне
        // топа» — раздачи, слабые И относительно (мало сидеров против лидера), И
        // абсолютно (ниже комфортного уровня). Порог = min(HEALTH_ABS, лидер×
        // HEALTH_FRAC):
        //  • много-сидерный бакет (лидер 88/135) → режем всё <HEALTH_ABS=20
        //    (явный мусор: 3/8/16 сидеров), но ≥20 НЕ трогаем (объективно ок,
        //    даже на фоне мега-популярного — не теряем нормальные альтернативы);
        //  • слабо-сидерный/редкий тайтл (лидер мал) → порог = лидер×0.25,
        //    падает → режется мало, не опустошаем.
        // Топ-по-баллу (list[0], будущий ★) не режем никогда.
        let maxS = list.reduce((m, it) => Math.max(m, it.Seeders || 0), 0)
        if(maxS > 0){
            let floor = Math.min(HEALTH_ABS, maxS * HEALTH_FRAC)
            let kept = list.filter((it, i) => i === 0 || (it.Seeders || 0) >= floor)
            if(kept.length) list = kept
        }

        let top = top_n ? list.slice(0, top_n) : list
        // ★-флаг сбрасываем по ВСЕМУ бакету, не только по топ-срезу: вкладки
        // трекеров рендерят bucket.all, и залипший _best с прошлого bucketize
        // рисовал вторую «★ Рекомендуем» за пределами топа (AUDIT-2026-07-09 R8).
        list.forEach(it => { it._best = false })
        // ★ «рекомендуем». Приоритет — ЖИВОЙ ОДИНОЧНЫЙ сезон (не пак). Но если
        // лучший одиночный почти мёртв (< SINGLE_OK сидеров), ★ уходит на самый
        // ЖИВОЙ пак, покрывающий сезон (≥ PACK_OK) — лучше качаемый пак, чем
        // 1-сидерный одиночный (R&M S2). Здоровый одиночный (≥ SINGLE_OK) паки НЕ
        // перебивают. Выбранную раздачу переносим в НАЧАЛО бакета — ★ всегда топ-1.
        if(top.length){
            // ЖЁСТКИЙ ★-health-gate тяжёлых источников (правило юзера, кейс «Супер
            // Марио»: ★=Remux 56ГБ/23с при живом WEB-DL 125с; паттерн «домин» из
            // db.jsonl). Тяжёлый ниже порога (Release.heavyFloor: remux 30 / bluray
            // 20 сидеров) ВООБЩЕ не кандидат в ★, если в бакете есть живая раздача,
            // проходящая гейт. Мягкого штрафа score (п.5в, −1.6/сидер) не хватало:
            // бонусы источника (+25) и битрейта по размеру его перекрывали. В списке
            // «Раздач» тяжёлый остаётся — гейт только про авто-выбор. Нет ни одной
            // живой прошедшей гейт → гейт выключаем (лучше тяжёлый ★, чем никакого).
            // priority='quality' — осознанный выбор качества, гейт не применяем
            // (зеркально условию мягкого штрафа п.5в).
            let gateOn   = getProfile().priority !== 'quality'
            let passGate = (it)=>{
                if(!gateOn) return true
                let f = Release.heavyFloor(it.Title)
                // Тяжёлый ПО БИТРЕЙТУ, а не только по тегу источника: WEB-DL с
                // remux-классовым измеренным битрейтом (напр. 4K 43Мбит/16ГБ-серию)
                // — такой же неподъёмный на малых сидерах, как remux. Тот же гейт:
                // не топ-1 при живой лёгкой альтернативе (кейс «Лучше звоните Солу»
                // 160ГБ/6с kinozal vs 54ГБ/37с). Порог — выше потолка хорошего WEB-DL.
                if(!f && (it.VideoBitrate || 0) > 0){
                    let r = Release.resolution(it.Title)
                    let thr = r === '2160' ? 35000 : (r === '1080' ? 22000 : 12000)
                    if((it.VideoBitrate || 0) > thr) f = 30
                }
                return !f || (it.Seeders || 0) >= f
            }
            // «Живая альтернатива», ради которой гейтуем тяжёлый — это раздача
            // с ≥ SINGLE_OK сидеров, а не ≥1: 19-сидовый BDRip не должен терять
            // ★ в пользу 6-сидового WEB-DL — кто из них «живее», очевидно
            // (AUDIT-2026-07-09 R4). Нет живой прошедшей гейт → гейт выключаем.
            if(gateOn && !top.some(it => (it.Seeders || 0) >= SINGLE_OK && passGate(it))) gateOn = false

            let bestSingle = null  // первый живой одиночный, ПРОШЕДШИЙ гейт (лучший по сорту)
            let bestSingleAlive = null  // первый живой одиночный БЕЗ учёта гейта (тяжёлый тоже)
            let bestPack   = null  // самый СИДИРУЕМЫЙ живой пак (фолбэк = качаемость)
            let anyLive    = null
            for(let i = 0; i < top.length; i++){
                let s = top[i].Seeders || 0
                if(s < 1) continue
                // Одиночный сезон предпочтительнее пака для просмотра ОДНОГО сезона,
                // даже если он тяжёлый: гейт выбрасывает его из bestSingle, но ★ НЕ
                // должна из-за этого уходить ПАКУ (пак ещё больше — 200-468ГБ на 1
                // сезон). Запоминаем лучшую живую одиночку отдельно, до гейта.
                if(!top[i]._pack && !bestSingleAlive) bestSingleAlive = top[i]
                if(!passGate(top[i])) continue
                if(!anyLive) anyLive = top[i]
                if(!top[i]._pack){ if(!bestSingle) bestSingle = top[i] }
                else if(!bestPack || s > (bestPack.Seeders || 0)) bestPack = top[i]
            }
            let found
            if(bestSingle && (bestSingle.Seeders || 0) >= SINGLE_OK) found = bestSingle
            // Пак берёт ★ только если он ЖИВЕЕ лучшей живой одиночки (вкл. тяжёлую,
            // отброшенную гейтом): R&M S2 (одиночка ~1с, живой пак) → пак; Smallville/
            // Декстер (одиночка 7-11с remux, малосидовый пак) → одиночка, а не пак.
            else if(bestPack && (bestPack.Seeders || 0) >= PACK_OK &&
                    (!bestSingleAlive || (bestPack.Seeders || 0) > (bestSingleAlive.Seeders || 0))) found = bestPack
            else found = bestSingle || bestSingleAlive || anyLive || top[0]
            found._best = true
            let fi = top.indexOf(found)
            if(fi > 0){ top.splice(fi, 1); top.unshift(found) }
        }

        // items — топ-N (как раньше, ★ первой); all — ПОЛНЫЙ отсортированный
        // список после всех фильтров: вкладки трекеров в окне раздач
        // (release_list.js) показывают топ по КАЖДОМУ трекеру из него.
        out.push({key: key, label: QUALITY_LABEL[key], items: top, all: list})
    })

    return out
}

/**
 * Раздачи для окна «Раздачи» — бакеты по качеству, до `max` в каждом
 * (по умолчанию ≤10, против прежних 5). Тонкая обёртка над bucketize: тот же
 * формат [{key,label,items}], верхняя в бакете помечена ._best.
 *
 * @param {Array} filtered — раздачи ПОСЛЕ filterMovies/filterSeries
 * @param {number} [max=10] — потолок раздач на бакет качества
 * @returns {[{key:string, label:string, items:Array}]}
 */
function topReleases(filtered, max){
    return bucketize(filtered || [], max || 10)
}

/**
 * Бакет качества для авто-плея кнопки «Смотреть» по настройке «Качество
 * автоплея»: заданный тир (а нет среди доступных — лучший доступный); 'ask'
 * (дефолт) + одно качество → оно; 'ask' + несколько → null (показать выбор).
 * @param {[{key:string}]} buckets — результат topReleases/bucketize
 * @returns {object|null}
 */
function autoBucket(buckets){
    if(!buckets || !buckets.length) return null
    let q = autoplayQuality()
    if(q !== 'ask'){
        for(let i = 0; i < buckets.length; i++) if(buckets[i].key === q) return buckets[i]
        return buckets[0]                        // приоритет: заданное, иначе лучшее доступное
    }
    return buckets.length === 1 ? buckets[0] : null
}

// Метки источника/озвучки для бейджей раздачи. Источник/звук — нейтральные
// (латиница), озвучка — по-русски (основной язык пользователя). После
// исключения образов дисков «bluray» среди выживших = BDRip (одиночный файл).
const SOURCE_LABEL = {remux: 'Remux', bluray: 'BDRip', webdl: 'WEB-DL', webrip: 'WEBRip', hdtv: 'HDTV', hdrip: 'HDRip', dvd: 'DVD'}
const VOICE_LABEL  = {dub: 'Дубляж', multi: 'Многоголосый', avo: 'Закадровый', sub: 'Субтитры', orig: 'Оригинал'}

/**
 * Плотные бейджи раздачи для строки «Раздач» — то, что различает раздачи
 * ВНУТРИ бакета качества (бакет уже = «4K HDR»): аромат HDR (HDR10+/DV/HDR10),
 * источник (Remux/WEB-DL/BDRip), озвучка (дубляж/много/закадр/саб — саб важен
 * для аниме), премиум-звук (Atmos/Lossless). Чистая функция (без Lang) →
 * переиспользуема в movie/series и тестируема.
 *
 * @param {{Title:string}} item
 * @returns {[{label:string, kind:string}]}  kind: src|hdr|voice|audio
 */
function badges(item){
    let t = (item && item.Title) || ''
    let out = []

    let s = Release.source(t)
    if(s && SOURCE_LABEL[s]) out.push({label: SOURCE_LABEL[s], kind: 'src'})
    else if(/hybrid/.test(Release.norm(t))) out.push({label: 'Hybrid', kind: 'src'})

    // Dolby Vision НЕ показываем — выводим РЕАЛЬНУЮ базу HDR (для HDR10+-ТВ важна
    // она, не DV): «HDR10, DV» → HDR10; «HDR10+, DV» → HDR10+; чистый DV → HDR10.
    let h = Release.hdrFlags(t)
    if(h.hdr10plus)  out.push({label: 'HDR10+', kind: 'hdr'})
    else if(h.hdr10) out.push({label: 'HDR10', kind: 'hdr'})
    else if(h.dv)    out.push({label: 'HDR10', kind: 'hdr'})
    else if(h.hlg)   out.push({label: 'HLG', kind: 'hdr'})

    // Озвучка: ТИП + КОЛИЧЕСТВО дорожек нужного типа («Дубляж ×2», «Многоголосый
    // ×3»). Показываем доминирующий тип (дубляж > многоголоска > закадр), ×N только
    // при >1. Нет рус. озвучки — субтитры/оригинал.
    let vc = Release.voiceCounts(t)
    let vlabel = ''
    if(vc.dub > 0)        vlabel = VOICE_LABEL.dub   + (vc.dub   > 1 ? ' ×' + vc.dub   : '')
    else if(vc.multi > 0) vlabel = VOICE_LABEL.multi + (vc.multi > 1 ? ' ×' + vc.multi : '')
    else if(vc.avo > 0)   vlabel = VOICE_LABEL.avo   + (vc.avo   > 1 ? ' ×' + vc.avo   : '')
    else {
        let v = Release.voices(t)
        if(v.indexOf('sub') >= 0)       vlabel = VOICE_LABEL.sub
        else if(v.indexOf('orig') >= 0) vlabel = VOICE_LABEL.orig
    }
    if(vlabel) out.push({label: vlabel, kind: 'voice'})

    let af = Release.audioFormat(t)
    if(af === 'atmos')         out.push({label: 'Atmos', kind: 'audio'})
    else if(af === 'lossless') out.push({label: 'Lossless', kind: 'audio'})

    return out
}

// Здоровье раздачи по числу сидеров — для цвета бейджа сидеров: 'hi' (живая,
// быстро качается) / 'mid' / 'lo' (мало сидеров, может тормозить старт).
function seedHealth(seeders){
    let n = seeders || 0
    if(n >= 20) return 'hi'
    if(n >= 5)  return 'mid'
    return 'lo'
}

export default {
    detectQuality,
    detectSeason,
    filterMovies,
    filterSeries,
    filterSeriesPacks,
    seasonPacks,
    bucketize,
    topReleases,
    autoBucket,
    badges,
    seedHealth,
    autoplayQuality,
    altTitles,
    isAnim,
    QUALITY_LABEL
}
