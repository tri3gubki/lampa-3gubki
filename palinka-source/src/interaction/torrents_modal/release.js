// Структурный разбор названия раздачи и матчинг релевантности.
//
// Чистые функции без Palinka-зависимостей (тестируемо, переносимо). Все
// регэкспы и алгоритмы — ES5-safe: НЕ используем \p{...}/флаг u, итерацию
// Set/Map и Array.from(set.values()) (на старом WebKit Apple TV / webOS это
// ломается). Токены/множества — через split + обычные объекты.

// ---------------------------------------------------------------------------
// Нормализация и токены
// ---------------------------------------------------------------------------

function norm(s){
    return String(s || '').toLowerCase().replace(/ё/g, 'е')
}

// Токены названия для матчинга. Режем по РАЗДЕЛИТЕЛЯМ (пробелы/пунктуация), а
// НЕ по «всё кроме латиницы/кириллицы» — иначе названия на других письменностях
// (китайский/японский/корейский и т.п.) теряются целиком. Так релиз,
// опубликованный с оригинальным названием на любом языке, всё равно матчится.
// Год выкидываем (матчится отдельно). Латиница/кириллица — токены ≥2 символов;
// иные письменности (CJK) — оставляем и одиночные (там символ = слово).
const SEP_RE = /[\s.,_/\\|()\[\]{}:;!?'"«»~`+@#%^&*=<>·•–—‐-]+/
function tokens(s){
    let parts = norm(s).split(SEP_RE)
    let out = []
    for(let i = 0; i < parts.length; i++){
        let p = parts[i]
        if(!p) continue
        if(/^(19|20)\d{2}$/.test(p)) continue
        if(p.length >= 2){ out.push(p); continue }
        // Одиночный символ: оставляем только не-ASCII (иероглиф и т.п.).
        if(p.charCodeAt(0) > 127) out.push(p)
    }
    return out
}

// Множество токенов как обычный объект {token:1} — без Set.
function tokenSet(s){
    let o = {}, t = tokens(s)
    for(let i = 0; i < t.length; i++) o[t[i]] = 1
    return o
}

// Уникальные токены строки: {set:{token:1}, len:N}. Для симметричной метрики.
function uniqTokens(s){
    let set = {}, len = 0, t = tokens(s)
    for(let i = 0; i < t.length; i++){ if(!set[t[i]]){ set[t[i]] = 1; len++ } }
    return {set: set, len: len}
}

// Парная релевантность запрос↔имя-сегмент. База — симметричный Дайс
// 2·|A∩B|/(|A|+|B|): штрафует лишние токены с обеих сторон, поэтому «Друзья» ≠
// «Друзья и соседи» (1.0 vs ~0.5).
// + БОНУС ВХОЖДЕНИЯ: если запрос (≥2 токена) ПОЛНОСТЬЮ входит в имя раздачи
// (recall=1) — это то же шоу с более полным/субтитульным именем («Время
// приключений с Финном и Джейком», «Adventure Time with Finn & Jake»). Дайс
// штрафовал бы лишние слова кандидата → поднимаем до 0.9 (год/сезон дают
// точность). Одиночный токен НЕ трогаем — иначе «Друзья»⊆«Друзья и соседи»
// снова пройдёт (все прошлые коллизии были одно-токеновыми).
function pairRel(a, b){
    if(!a.len || !b.len) return 0
    let inter = 0
    for(let k in a.set) if(a.set.hasOwnProperty(k) && b.set[k]) inter++
    let d = (2 * inter) / (a.len + b.len)
    if(a.len >= 2 && inter === a.len && d < 0.9) return 0.9
    return d
}

// Маркеры года и качества/источника/кодека — граница «имя | метаданные».
const YEAR_MARK_RE = /(?:19|20)\d{2}/
const QUAL_MARK_RE = /(2160p?|1080[pi]?|720[pi]?|480[pi]?|4k|uhd|web-?dl|web-?rip|bd-?rip|hd-?rip|dvd-?rip|dvd-?remux|hdtv|sat-?rip|tv-?rip|remux|blu-?ray|bdremux|hdrezka|hevc|x-?26[45]|h\.?26[45])/i

// Индекс самого раннего маркера года/качества в строке, или -1. Маркеры ASCII —
// индекс всегда на границе символа (рез безопасен).
function earliestBoundary(s){
    let idx = -1
    let ym = s.search(YEAR_MARK_RE); if(ym >= 0) idx = ym
    let qm = s.search(QUAL_MARK_RE); if(qm >= 0 && (idx < 0 || qm < idx)) idx = qm
    return idx
}

// «Ядро названия» → массив имён-кандидатов (рус./ориг.). Русские трекеры пишут
// «Имя / OrigName / Год / озвучки / качество» через « / »: берём ведущие
// сегменты ДО года/качества (усекая сегмент, где они склеены с именем), чистим
// скобки с сезоном/сериями. По этим именам релевантность считается СИММЕТРИЧНО —
// иначе чужие надмножества («Друзья и соседи», «Молодой Шерлок») неотличимы от
// нужного шоу.
function nameSegments(title){
    let raw = String(title || '')
    let segs = raw.split('/')
    let names = []
    for(let i = 0; i < segs.length; i++){
        // Вырезаем скобки с метаданными: сезон/серии И edition-квалификаторы
        // (IMAX / Director's Cut / Extended / Театральная…) — они не часть имени
        // и иначе разбавляют симметричную релевантность.
        let s = segs[i].replace(/\([^()]*(?:сезон|season|сери[ийяю]|episode|эпизод|выпуск|imax|director|extended|theatrical|unrated|remaster|ultimate|special\s*edition|режисс|расширен|театральн)[^()]*\)/gi, ' ').trim()
        if(!s) continue
        let cut = earliestBoundary(s)
        if(cut === 0) break                             // сегмент начинается с метаданных → имена кончились
        if(cut > 0){                                    // имя и метаданные склеены в одном сегменте
            let nm = s.slice(0, cut).trim()
            if(nm) names.push(nm)
            break
        }
        names.push(s)                                   // весь сегмент — имя
    }
    if(!names.length) names.push(segs.length ? segs[0] : raw)
    return names
}

// ---------------------------------------------------------------------------
// Атрибуты релиза
//
// ⚠️ ЗЕРКАЛО БЭКЕНДА: resolution/source/isHDR/isSD/isDiscImage продублированы в
// palinkacore internal/indexers/cardigann/quality.go (бэк гейтит резолв по ним).
// Правка ОДНОЙ стороны без другой = тихая потеря recall / мусор. После изменения
// здесь — поменяй quality.go и прогони ОБА:
//   node tools/detector-parity.mjs
//   (cd ~/dev/palinkacore && go test ./internal/indexers/cardigann)
// ---------------------------------------------------------------------------

/** Разрешение: '2160' | '1080' | '720' | '480' | null. */
function resolution(title){
    let t = norm(title)
    if(/(^|[^a-z0-9])(2160p?|4k|uhd)([^a-z0-9]|$)/.test(t)) return '2160'
    if(/(^|[^a-z0-9])1080[pi]?([^a-z0-9]|$)/.test(t))       return '1080'
    if(/(^|[^a-z0-9])720[pi]?([^a-z0-9]|$)/.test(t))        return '720'
    if(/(^|[^a-z0-9])480[pi]?([^a-z0-9]|$)/.test(t))        return '480'
    return null
}

function isDV(title){  return /(dolby[\s.]?vision|\bdovi\b|\bdv\b)/.test(norm(title)) }
// Снимаем явное «no/без HDR», чтобы релиз, помеченный КАК БЕЗ HDR, не получал
// HDR-балл (иначе под HDR-профиль ТВ он ложно лезет в ★). Зеркало quality.go.
// Граница ([^…] вкл. кириллицу) вместо \b: \b в JS не работает с кириллицей,
// «\bбез» не сматчится. $1 сохраняет граничный символ.
function stripNegHDR(t){ return t.replace(/(^|[^0-9a-zа-яё])(no|non|без|нет)[\s-]+hdr(10\+?|plus)?\b/g, '$1') }
function isHDR(title){ let t = stripNegHDR(norm(title)); return /(hdr10\+?|\bhdr\b|\bhlg\b)/.test(t) || isDV(title) }

function codec(title){
    let t = norm(title)
    if(/(x265|h\.?265|hevc)/.test(t)) return 'x265'
    if(/(x264|h\.?264|\bavc\b)/.test(t)) return 'x264'
    if(/\bav1\b/.test(t)) return 'av1'
    return null
}

// Эффективность кодека: во сколько раз меньше битрейта нужно для ТОГО ЖЕ качества
// картинки относительно H.264 (x264 = базлайн 1.0). AV1 ~×1.8, HEVC/x265 ~×1.5.
// Применяется делением reference-битрейта (см. score п.3): эффективному кодеку
// нужно меньше Мбит до «полного качества» → лёгкий HEVC при хороших сидерах честно
// бьёт раздутый x264 того же качества. Кодек не указан: 4K почти всегда HEVC →
// частичный кредит ×1.25; 1080/720 — базлайн x264 (не кредитуем неизвестное).
function codecEff(title){
    let c = codec(title)
    if(c === 'av1')  return 1.5
    if(c === 'x265') return 1.3
    if(c === 'x264') return 1.0
    return resolution(title) === '2160' ? 1.25 : 1.0
}

function source(title){
    let t = norm(title)
    if(/remux/.test(t)) return 'remux'
    if(/(blu-?ray|bdremux|bdrip|\bbd\b)/.test(t)) return 'bluray'
    if(/web-?dl/.test(t)) return 'webdl'
    if(/web-?rip/.test(t)) return 'webrip'
    if(/hdtv/.test(t)) return 'hdtv'
    if(/(dvdrip|\bdvd\b)/.test(t)) return 'dvd'
    if(/hdrip/.test(t)) return 'hdrip'
    return null
}

// Образ ДИСКА (полный Blu-Ray/BDMV, UHD BD, ISO, DVD-Video) — это НЕ одиночный
// играбельный файл: при стриминге раздаётся структура диска (папка с
// сегментами STREAM/*.m2ts, VIDEO_TS), которую многие плееры открыть не могут.
// Одиночные файлы — Remux (один .mkv), *Rip, WEB-DL/WEBRip — играбельны.
//
// Различение по формат-тегу (Kinozal пишет источник явно: «… / Blu-Ray (2160p)»
// = диск; «… / Blu-Ray Remux (2160p)» = ремукс; «BDRip» = рип). Поэтому сначала
// исключаем remux/rip/web (одиночные), затем ловим маркеры диска и голый
// «Blu-Ray» (на Kinozal это всегда полный диск).
function isDiscImage(title){
    let t = norm(title)
    if(/remux/.test(t)) return false                          // BD-Remux = один mkv
    if(/(blu-?ray|bd|dvd|hd)[\s-]*rip/.test(t)) return false   // *Rip = один файл (вкл. «Blu-Ray Rip», «BD Rip»)
    if(/web[\s-]*(dl|rip)/.test(t)) return false               // WEB-DL/WEBRip (вкл. «WEB DL»)
    if(/\biso\b|bdmv|video_?ts/.test(t)) return true           // явный образ диска
    if(/blu-?ray\s*disc|full\s*blu-?ray|complete\s*blu-?ray|bd[\s-]?(25|50|66|100)|uhd\s*bd|dvd-?(5|9|video)/.test(t)) return true
    // Сцен-имя «1080p BluRay x264-GROUP»: программный энкодер (x264/x265/AV1)
    // = пере-кодированный РИП одним файлом, не диск (AUDIT-2026-07-09 R7).
    // HEVC/AVC без «x» не считаем: так подписывают кодек и у полного диска
    // («4K HEVC HDR / Blu-Ray»). Зеркало: quality.go reBlurayEncoder.
    if(/blu-?ray/.test(t) && /\bx26[45]\b|\bav1\b/.test(t)) return false
    if(/blu-?ray/.test(t)) return true                         // голый «Blu-Ray» формат = диск
    return false
}

// SD-источник (стандартное разрешение, без HD). Нужен, чтобы старые сериалы/
// фильмы (Scrubs, Friends — только DVDRip/DVD Remux/SATRip) не терялись:
// у них нет тега 1080p/720p, и без SD-тира detectQuality давал null → отсев.
function isSD(title){
    let t = norm(title)
    // NB: WEB-DLRip здесь БЫЛ и давал sd — неверно: современный WEB-DLRip
    // (LostFilm/WinMedia и т.п.) — сжатый HD-рип, его тир решает detectQuality
    // по источнику (bare web-источник → 720-тир). Убран 2026-07-02 (репорт:
    // 184-сидерный сезон-пак WEB-DLRip падал в скрытый sd-бакет и исчезал).
    return /(dvd-?rip|dvd-?remux|\bdvd\b|sat-?rip|tv-?rip|vhs|dvb-?rip|hdtv-?rip|sd-?rip)/.test(t)
}

// Полнометражный ФИЛЬМ, а не серия сезона. Аниме-франшизы выкладывают фильмы
// рядом с сезонами («(фильм)», «Gekijouban», «Movie») — при поиске СЕЗОНА не нужны
// (иначе фильм без инфо о сериях трактуется как S1 и лезет в выдачу/★).
function isFilm(title){
    let t = norm(title)
    return /(^|[^a-zа-я])фильм([^a-zа-я]|$)|\bmovie\b|gekijou?ban|劇場/.test(t)
}

// OVA/OAD/ONA — бонусные спецэпизоды аниме, НЕ часть обычного сезона. Цепляем
// латинский токен (граница [^a-z], чтобы Casanova/Nova/ovary не ловить). Решение
// «отсеять» принимает вызывающий: OVA БЕЗ номера сезона = спец-релиз (вон); OVA в
// составе сезон-пака («ТВ-1 + OVA») имеет номер сезона → остаётся.
function isOVA(title){
    return /(?:^|[^a-z])(ova|oad|ona)(?:[^a-z]|$)/.test(norm(title))
}

// ВНЕШНЯЯ аудиодорожка: русская озвучка идёт ОТДЕЛЬНЫМИ файлами, не вшита в видео
// («RUS(ext)», «внешний звук/дорожка»). Плеер часто не подхватывает её
// автоматически → пользователю неудобно, такие раздачи исключаем.
function isExternalAudio(title){
    let t = norm(title)
    // ТОЛЬКО русская/украинская внешняя дорожка: релиз «RUS(int) + ENG(ext)»
    // (вшитая русская + внешние англ. комментарии) прекрасно играется —
    // «eng ext» его ложно выкидывал (AUDIT-2026-07-09 R12).
    return /(?:rus|рус|ukr|укр)[\s.\(\[]*ext\b/.test(t)            // RUS(ext), Rus.Ext
        || /внешн[а-я]*\s*(?:звук|дорожк|аудио|озвуч)/.test(t)     // внешний звук/дорожка
        || /(?:звук|дорожк|аудио|озвучк)[а-я]*\s*внешн/.test(t)
}

// Есть ли РУССКАЯ дорожка (дубляж/многоголоска/авторская). Общий критерий
// score п.4 (+12/−10) и АБСОЛЮТНОЙ ступени сортировки bucketize («с русской
// всегда выше», решение владельца 2026-07-10).
function hasRusAudio(title){
    let vc = voiceCounts(title)
    return (vc.dub + vc.multi + vc.avo) > 0
}

// Номер «ТВ-N»/«TV-N» метки (аниме-ось трекеров: «Гинтама (ТВ-2)») — 0, если
// метки нет. Отличает НАСТОЯЩУЮ ТВ-ось от «N сезон» (так размечают и чужие
// одноимённые шоу — Netflix «Ван-Пис 2 сезон»): tvUnits строятся только по ней.
function tvMark(title){
    let m = norm(title).match(/(?:^|[^a-zа-я])(?:тв|tv)\s*[-–]\s*(\d{1,2})(?:[^0-9]|$)/)
    return m ? parseInt(m[1], 10) : 0
}

// Номер ЧАСТИ сезона (для многочастных аниме-сезонов: «Атака титанов ТВ-4 Часть
// 1/2/3»). Части = РАЗНЫЕ серии (не альтернативы!), поэтому в бакете их группируем
// по возрастанию (Часть 1 → 2 → 3 — порядок просмотра), а полную раздачу сезона
// (без «часть») ставим выше всех (part 0). → 0, если части нет.
function seasonPart(title){
    let m = norm(title).match(/(?:часть|part|cour)\s*(\d{1,2})/)
    return m ? parseInt(m[1], 10) : 0
}

// Версия-вариант релиза для шоу, выпущенных в ДВУХ версиях (напр. Spider-Noir:
// ч/б «Нуар версия» и колоризованная «Цветная версия»). → 'noir'|'color'|null.
// Матчим именно ТЕГ версии (рядом со словом «версия» / маркеры ч/б), а НЕ слово в
// названии шоу: «Паук-Нуар» содержит «Нуар», но это не версия-тег.
function seriesVersion(title){
    let t = norm(title)   // lowercase, ё→е
    if(/цветн[а-я]*\s*верси|coloriz|colou?red\s*vers/.test(t)) return 'color'
    if(/нуар\s*верси|noir\s*vers|черно[\s-]*бел|black[\s-]*(?:and[\s-]*)?white|ч[\s.\/-]*б\b/.test(t)) return 'noir'
    return null
}

// ВАЖНО: в JS-регэкспах \b НЕ работает с кириллицей (\b определён только для
// [A-Za-z0-9_]). Русские релиз-метки (ДБ, ПМ, СТ, АП…) ищем как отдельный токен
// через разделители — любой не-(буква|цифра) до и после.
function hasTag(t, tag){
    return new RegExp('(^|[^a-zа-я0-9])' + tag + '([^a-zа-я0-9]|$)').test(t)
}

// Компактные коды озвучки rutor/megapeer/rutor-подобных — ВСЕГДА заглавные и за
// разделителем «|»/«,»/«(» («WEB-DL 1080p | P | Red Head Sound», «| P, D |»):
// P=многоголосый (проф.), D=дубляж, A=авторский, L=любительский (многоголоска).
// Заглавная + разделитель → НЕ путается с англ. артиклем «a», буквой в названии
// или «p» в «1080p». Работает по СЫРОМУ title (до norm — norm понижает регистр).
function shortVoiceCodes(raw){
    let map = { P: 'multi', D: 'dub', A: 'avo', L: 'multi' }
    let out = [], re = /[|,([]\s*([PDAL])\b/g, m
    while((m = re.exec(raw || ''))){ let l = map[m[1]]; if(l && out.indexOf(l) < 0) out.push(l) }
    return out
}

// Известные студии/авторы озвучки (русские трекеры). Их присутствие = есть русская
// дорожка — даже когда нет кода/метки типа («| Red Head Sound», «от Jaskier»,
// «| LostFilm»). Только ОДНОЗНАЧНЫЕ имена (не путаются с названием фильма); список
// собран аудитом корпуса rutor/megapeer/bitru/nnmclub/kinozal (jac-red).
const VOICE_STUDIOS = /(lostfilm|hdrezka|exkinoray|kerob|jaskier|scarabey|viruseproject|new[\s-]?team|newcomers|generalfilm|linefilm|alexfilm|flarrow|ollandgroup|newstudio|tvshows|red[\s.-]?head[\s.-]?sound|baibako|coldfilm|колдфилм|кравец|кубик\s*в\s*кубе|кураж[\s-]?бамбей|невафильм|jetvis|hqclub|omskbird|sunshine\s*studio)/

// Озвучка. Метки: 'dub' (дубляж/ДБ), 'multi' (многоголосый/ПМ/МВО, двухголосый/ДВО),
// 'avo' (авторский/одноголосый/АП/АВ), 'sub' (субтитры/СТ), 'orig' (оригинал).
function voices(title){
    let t = norm(title)
    let v = [], o = {}
    let add = x => { if(!o[x]){ o[x] = 1; v.push(x) } }

    if(/(дубляж|дублирован|dubbed)/.test(t) || hasTag(t, 'дуб') || hasTag(t, 'дб') || hasTag(t, 'dub')) add('dub')
    if(/многоголос/.test(t) || hasTag(t, 'мво') || hasTag(t, 'пм') || hasTag(t, 'пд') || hasTag(t, 'лм') || hasTag(t, 'mvo')) add('multi')
    if(/(двухголос|двуголос)/.test(t) || hasTag(t, 'дво') || hasTag(t, 'dvo')) add('multi')
    // «по» из голых АВО-токенов убран: это предлог, он встречается в самих
    // названиях («Идущий по грани», «По щучьему велению») — релиз БЕЗ русской
    // дорожки получал +12 вместо −10 и бейдж «Закадровый» (AUDIT-2026-07-09 R2).
    if(/(одноголос|авторск)/.test(t) || hasTag(t, 'аво') || hasTag(t, 'ап') || hasTag(t, 'ав') || hasTag(t, 'ло') || hasTag(t, 'avo')) add('avo')
    // Generic «RUS»/«RUS(int)» (рутрекер-аниме, тип НЕ указан) — есть русская
    // озвучка (вшитая, int=internal; ext-варианты отсекает isExternalAudio).
    // Считаем многоголоской (самый частый случай) → раздача не помечается ложно
    // «только субтитры». \brus\b латиница (Belarus не цепляет); кириллические
    // «РУ»/«РУС»/«Рус» — стандартное сокращение kinozal русской дорожки, целым
    // токеном (hasTag), чтобы не цеплять «белорус» и т.п. (репорт: рус. фильмы
    // «/ РУ /» получали −10 «нет русской», проигрывая рутрекеру с «Дубляж»).
    if(/\brus\b/.test(t) || hasTag(t, 'ру') || hasTag(t, 'рус')) add('multi')
    if(/(субтитр|hardsub|softsub)/.test(t) || hasTag(t, 'ст') || hasTag(t, 'sub') || hasTag(t, 'subs')) add('sub')
    if(/(оригинал|original)/.test(t)) add('orig')
    // Компактные коды rutor/megapeer (P/D/A/L) — по СЫРОМУ title (заглавные).
    shortVoiceCodes(title).forEach(add)
    // Названная студия/автор озвучки = есть русская дорожка (без кода/метки типа).
    if(VOICE_STUDIOS.test(t)) add('multi')
    // Рип РУССКОГО стриминга («@ OKKO», «WEB-DL от Кинопоиска») = дубляж по
    // факту, даже без меток озвучки в названии. Без этого ступень «с русской
    // всегда выше» топила OKKO/Кинопоиск-рипы (кейс «Незнакомец @ OKKO»).
    // Только однозначные маркеры: короткие (иви) — целым токеном; start/premier
    // НЕ включаем (обычные англ. слова в названиях).
    if(/(окко|кинопоиск|kinopoisk|амедиатека|amediateka|megogo|мегого)/.test(t) || hasTag(t, 'okko') || hasTag(t, 'иви') || hasTag(t, 'ivi') || hasTag(t, 'wink')) add('multi')
    return v
}

// Детальные HDR-флаги (для подбора под возможности ТВ).
function hdrFlags(title){
    let t = stripNegHDR(norm(title))
    return {
        dv:        /(dolby[\s.]?vision|\bdovi\b)/.test(t) || hasTag(t, 'dv'),
        hdr10plus: /hdr10\+/.test(t) || /hdr10plus/.test(t),
        hlg:       /\bhlg\b/.test(t),
        hdr10:     /\bhdr\b/.test(t) || /hdr10/.test(t)
    }
}

// Класс аудио: 'lossless' | 'atmos' | 'lossy' | null.
function audioFormat(title){
    let t = norm(title)
    if(/(truehd|dts-?hd|dts-?ma|\bflac\b|\blpcm\b)/.test(t)) return 'lossless'
    if(/atmos/.test(t)) return 'atmos'
    if(/(\baac\b|\bac3\b|\beac3\b|\bdd\b|\bddp\b|\bdts\b|\bmp3\b|\bopus\b)/.test(t)) return 'lossy'
    return null
}

// Оценка числа ЗВУКОВЫХ дорожек (озвучек): сумма «N x МЕТКА» + одиночные
// озвучки, которых не было в «N x», + оригинал. «3 x ПМ» = 3, «ДБ» = 1 и т.д.
// Субтитры (СТ) дорожкой не считаются. Используется и для веса аудио при оценке
// битрейта, и для штрафа за избыток озвучек.
function audioTrackCount(title){
    let t = norm(title)
    let count = 0
    let seen = {}   // метки-озвучки, уже учтённые через «N x»
    let labelOf = {дб: 'dub', дуб: 'dub', пм: 'multi', мво: 'multi', дво: 'multi', многоголос: 'multi', ап: 'avo', ав: 'avo'}
    let re = /(\d+)\s*[x×]\s*(дб|пм|мво|дво|ап|ав|дуб|многоголос)/g
    let m
    while((m = re.exec(t))){
        count += parseInt(m[1], 10)
        let l = labelOf[m[2]]
        if(l) seen[l] = 1
    }
    // Одиночные озвучки (метка есть, но без «N x» — значит одна дорожка).
    let vs = voices(title)
    for(let i = 0; i < vs.length; i++){
        let v = vs[i]
        if(v !== 'sub' && v !== 'orig' && !seen[v]) count += 1
    }
    if(count < 1) count = 1
    return count + 1   // +оригинальная дорожка почти всегда есть
}

// Кол-во дорожек ПО ТИПАМ озвучки: {dub, multi, avo}. «2 x ДБ»=2 dub,
// «4 x ПМ»=4 multi, одиночная «ДБ»=1 dub. Нужно для бонуса за дубляжи (выбор
// студии) и штрафа за лишние НЕ-дубляжные озвучки (клаттер).
function voiceCounts(title){
    let t = norm(title)
    let c = {dub: 0, multi: 0, avo: 0}
    let labelOf = {дб: 'dub', дуб: 'dub', dub: 'dub', пм: 'multi', мво: 'multi', mvo: 'multi', дво: 'multi', пд: 'multi', лм: 'multi', многоголос: 'multi', ап: 'avo', ав: 'avo', ло: 'avo'}
    let seen = {}
    let re = /(\d+)\s*[x×]\s*(дб|дуб|dub|пм|мво|mvo|дво|пд|лм|ап|ав|ло|многоголос)/g
    let m
    while((m = re.exec(t))){
        let l = labelOf[m[2]]
        if(l){ c[l] += parseInt(m[1], 10); seen[l] = 1 }
    }
    let vs = voices(title)
    for(let i = 0; i < vs.length; i++){
        let v = vs[i]
        if((v === 'dub' || v === 'multi' || v === 'avo') && !seen[v]) c[v] += 1
    }
    return c
}

// Тир источника (выше = качественнее мастер). Hybrid — премиальная сборка.
function sourceTier(title){
    let s = source(title)
    let tier = {remux: 25, bluray: 22, webdl: 18, hdrip: 10, webrip: 8, hdtv: 5, dvd: 2}
    let pts = tier[s] || 12
    if(/hybrid/.test(norm(title))) pts += 4
    return pts
}

// Минимум сидеров для стабильного ОНЛАЙНА тяжёлых источников: remux 30, bluray 20,
// остальные 0 (не тяжёлый). Тяжёлый при том же числе сидеров качается в разы дольше
// лёгкого WEB-DL (десятки ГБ на ту же длину видео). ЕДИНЫЙ источник правды для двух
// потребителей: мягкого штрафа score (п.5в, ранжирует внутри списка) и ЖЁСТКОГО
// ★-гейта bucketize (shared.js — не даёт тяжёлому быть авто-выбором при живой
// альтернативе).
function heavyFloor(title){
    let s = source(title)
    return s === 'remux' ? 30 : (s === 'bluray' ? 20 : 0)
}

// ---------------------------------------------------------------------------
// Сезон / эпизод
// ---------------------------------------------------------------------------

/**
 * Разобрать сезон(ы) и эпизод(ы) из названия.
 * @returns {{season:{from,to}|null, episode:{from,to}|null}}
 * Форматы: S05, S05E03, S05E01-08, S01-05, S01-S05, 5x05, «Сезон 5»,
 * «Сезоны 1-5», «5 сезон», «5-й сезон», «1-5 сезоны».
 */
function parseSeasonEpisode(title){
    let t = norm(title)
    let season = null, episode = null

    // SxxEyy[-zz] / Sxx-Syy / Sxx
    let m = t.match(/(?:^|[^a-z0-9])s(\d{1,2})(?:\s*-\s*s?(\d{1,2}))?(?:\s*\.?\s*e(\d{1,3})(?:\s*-\s*e?(\d{1,3}))?)?/)
    if(m){
        let sf = parseInt(m[1], 10), st = m[2] ? parseInt(m[2], 10) : sf
        season = {from: Math.min(sf, st), to: Math.max(sf, st)}
        if(m[3]){
            let ef = parseInt(m[3], 10), et = m[4] ? parseInt(m[4], 10) : ef
            episode = {from: Math.min(ef, et), to: Math.max(ef, et)}
        }
    }

    // NxMM эпизод-формат (1x05, 01x05-08). (?!26[456]\b) — «DTS 5.1 x264» /
    // «AAC2.0 x265» НЕ сезон-эпизод: цифра из аудио-каналов + номер кодека
    // давали season=1/episode=264 → isSingleEpisode → раздача исчезала из
    // всех сезонов (AUDIT-2026-07-09 R1).
    if(!season){
        let x = t.match(/(?:^|[^a-z0-9])(\d{1,2})\s*x\s*(?!26[456]\b)(\d{1,3})(?:\s*-\s*(\d{1,3}))?/)
        if(x){
            let s = parseInt(x[1], 10)
            season = {from: s, to: s}
            let ef = parseInt(x[2], 10), et = x[3] ? parseInt(x[3], 10) : ef
            episode = {from: Math.min(ef, et), to: Math.max(ef, et)}
        }
    }

    // Русское «N[-M] сезон» / «Сезон N[-M]».
    // ВАЖНО: «N сезон» (число ПЕРЕД словом) проверяем ПЕРВЫМ — это основной
    // формат русских релизов: «Пацаны (5 сезон: 1-8 серии из 8)». Иначе паттерн
    // «сезон: 1-8» хватает номера СЕРИЙ (1-8) и выдаёт их за сезоны.
    if(!season){
        let r = t.match(/(\d{1,2})(?:\s*-\s*(\d{1,2}))?\s*-?\s*[йяе]?\s*сезон/)
        if(r){
            let sf = parseInt(r[1], 10), st = r[2] ? parseInt(r[2], 10) : sf
            if(!isNaN(sf)) season = {from: Math.min(sf, st || sf), to: Math.max(sf, st || sf)}
        }
        // «Сезон N» (число ПОСЛЕ слова) — включая СПИСКИ «Сезон: 1, 2», «Сезоны 1 и
        // 2», диапазон «Сезон: 1-3». Берём ВСЕ номера из группы → from=min, to=max
        // (иначе «Сезон: 1, 2» парсился как одиночный S1 и многосезонный пак лез в
        // выдачу одиночного сезона). НЕ матчим, если сразу «серии» (это номера серий).
        if(!season){
            let r2 = t.match(/сезон[ыа]?\s*[:№]?\s*(\d{1,2}(?:\s*[-,и]\s*\d{1,2})*)(?!\s*сери)/)
            if(r2){
                let nums = (r2[1].match(/\d{1,2}/g) || []).map(n => parseInt(n, 10)).filter(n => !isNaN(n))
                if(nums.length) season = {from: Math.min.apply(null, nums), to: Math.max.apply(null, nums)}
            }
        }
    }

    // Диапазон/номер серий «X-Y серии» — даже при наличии номера сезона
    // («5 сезон: 1-8 серии», «1 сезон: 1-220 серии»). Нужно: (а) односезонным
    // шоу Kinozal пишет только серии без «сезон» → потом трактуем как сезон 1;
    // (б) АНИМЕ матчится по абсолютному диапазону серий, т.к. номера сезонов
    // Kinozal ненадёжны (Наруто «1 сезон: 1-220» = TMDB S1-4; Brotherhood «2 сезон»).
    // «ТВ-N» / «TV-N» — аниме-формат сезона («Магическая битва (ТВ-2)» = сезон 2).
    // Без этого ТВ-релизы не имели ни сезона, ни (часто) серий → теряли битрейт-
    // сигнал и проигрывали худшим раздачам с парсящимся «1 сезон: 1-24» (репорт).
    if(!season){
        let r = t.match(/(?:^|[^a-zа-я])(?:тв|tv)\s*[-–]\s*(\d{1,2})(?:[^0-9]|$)/)
        if(r){ let n = parseInt(r[1], 10); if(!isNaN(n)) season = {from: n, to: n} }
    }

    if(!episode){
        // «N-M серии» (число ПЕРЕД меткой) — формат Kinozal: «5 сезон: 1-8 серии».
        let e = t.match(/(?:^|[^a-z0-9])(\d{1,3})(?:\s*-\s*(\d{1,3}))?\s*(?:сери[ийяю]|серия|эпизод)/)
        // «Серии: N-M» (метка ПЕРЕД числом) — формат RuTracker: «Серии: 1-8 из 8».
        // Без этого rutracker-раздачи давали episodes=0 → терялся битрейт-прокси
        // паков → большие/сидовые раздачи проигрывали маленьким (репорт Пацаны S5).
        if(!e) e = t.match(/(?:сери[ийяю]|серия|эпизод[ыао]?)\s*[:№]?\s*(\d{1,3})(?:\s*-\s*(\d{1,3}))?/)
        if(e){
            let ef = parseInt(e[1], 10), et = e[2] ? parseInt(e[2], 10) : ef
            if(!isNaN(ef)) episode = {from: Math.min(ef, et), to: Math.max(ef, et)}
        }
    }

    if(!episode){
        // Скобочный ДИАПАЗОН серий — сквозная нумерация долгих аниме (Ван-Пис):
        // «[1061-1112 из ХХХ]», «[680-750 из ?]», «[911-970]», СОСТАВНЫЕ
        // «[207-256, 258-272 из ?]» (min..max всех чисел до «из»). НЕ годы:
        // пары 19xx/20xx ([2013-2019] — диапазон ЛЕТ сборника) пропускаем.
        let bracks = t.match(/[\[\(][^\]\)]*[\]\)]/g) || []
        for(let bi = 0; bi < bracks.length && !episode; bi++){
            let inner = bracks[bi].slice(1, -1).split(/из|of/)[0]
            // «+N» — добавка спецвыпусков («[1021-1060+3]»): не число диапазона,
            // иначе min ломался в 3 и релиз лез во все сезоны.
            inner = inner.replace(/\+\s*\d+/g, ' ')
            if(!/^\s*\d{1,4}\s*[-–]/.test(inner)) continue   // диапазон, не «2 сезон»/год-одиночка
            let nums = (inner.match(/\d{1,4}/g) || []).map(n => parseInt(n, 10))
            if(nums.length < 2) continue
            let ef = Math.min.apply(null, nums), et = Math.max.apply(null, nums)
            let looksYears = ef >= 1900 && ef <= 2099 && et >= 1900 && et <= 2099
            if(et >= ef && !looksYears) episode = {from: ef, to: et}
        }
    }

    if(!episode){
        // «[N из M]» / «[N+X из M]» / «[N of M]» — кол-во серий (аниме: «ТВ-1 [25 из 25]»).
        let e = t.match(/[\[\(]\s*(\d{1,4})(?:\s*\+\s*\d+)?\s*(?:из|of)\s+(\d{1,4})/)
        if(e){ let n = parseInt(e[1], 10); if(!isNaN(n) && n > 0) episode = {from: 1, to: n} }
    }

    return {season: season, episode: episode}
}

/**
 * Одиночный эпизод — НЕ сезон. Ловим S05E03 (эпизод сезона) И голый «3 серия»
 * без сезона. Диапазон E01-08 / «1-8 серии» считается сезоном (не одиночным).
 */
function isSingleEpisode(title){
    let pe = parseSeasonEpisode(title)
    let singleEp = !!(pe.episode && pe.episode.from === pe.episode.to)
    return singleEp && (!pe.season || pe.season.from === pe.season.to)
}


/**
 * Релиз САМ является спецконтентом (а не сезоном) — убираем из выдачи.
 * ВАЖНО: НЕ ловим «спецвыпуск/спецматериал/рождественская/бонус/доп.» — они
 * часто идут БОНУСОМ внутри сезонного пака («(1 сезон: 1-13 серии + Спецвыпуск)»),
 * и из-за них раньше отсеивались ВСЕ сезоны (напр. Доктор Кто). Чистые
 * спецматериалы и так отсекаются проверкой «нет сезона» (detectSeason→null).
 * Ловим только «релиз = это» (трейлер/промо/саундтрек/за кулисами/интервью).
 */
function isSpecial(title){
    let t = norm(title)
    // «спецвыпуск» — специальный эпизод шоу («Медведь (Спецвыпуск: Гэри)»):
    // это не сезон, в сезонной выдаче ему не место. Только кириллица —
    // английское «special» цепляло бы «Special Victims Unit» и «Special Edition».
    return /(трейлер|trailer|teaser|тизер|саундтрек|soundtrack|\bost\b|making[\s.]?of|за\s*кадром|за\s*кулис|behind[\s.]?the[\s.]?scenes|\bbts\b|о\s*съ[её]мк|съ[её]мк[аи]\s*фильма|featurette|презентац|о\s*сериале|интервью|interview|промо\b|promo\b|\bsample\b|реклам|видеоблог|видеообзор|спецвыпуск)/.test(t)
}

/**
 * Нейросетевой апскейл («фейковое» 4K из 1080p) — убираем из выдачи. Метки:
 * Upscale/Апскейл, нейросеть/нейро-апскейл, Topaz (Topaz Video AI),
 * «AI Upscale». «ai» отдельно не ловим (слишком широко).
 */
function isUpscale(title){
    let t = norm(title)
    return /(upscal|апскейл|апскэйл|нейросет|нейронн|нейро[\s.-]?апскейл|topaz|ai[\s.-]?upscal)/.test(t)
}

// Сборник/франшиза-пак (а не конкретный фильм): «Дилогия/Трилогия/Коллекция/
// Антология/Все части/Complete Collection». При поиске ОДНОГО фильма это бандл
// нескольких — отсекаем (год-фильтр их пропускает, т.к. диапазон годов покрывает
// нужный). Только для фильмов: у сериалов сборники сезонов, наоборот, нужны.
function isCollection(title){
    let t = norm(title)
    if(/(дилог|трилог|тетралог|пенталог|гексалог|квадр[ои]лог|антолог|коллекци|collection|anthology|trilogy|tetralogy|duology|все\s*части|all\s*parts|полное\s*собрание|complete\s*collection|кинофраншиз)/.test(t)) return true

    // Мульти-тайтл пак БЕЗ ключевого слова: трекеры часто перечисляют ВСЕ части в
    // названии — «Шрек / Шрек 2 / Шрек Третий / Шрек навсегда / Shrek / Shrek 2 /
    // Shrek 3 / Shrek 4». Базовое имя повторяется в нескольких сегментах. Если
    // какой-то токен имени встречается в ≥3 сегментах — это сборник, а не один
    // фильм (одиночный билингв = имя в ≤2 сегментах; рус+ориг — РАЗНЫЕ скрипты,
    // разные токены → ложно не сработает). Токены дедупим ВНУТРИ сегмента, чтобы
    // повтор слова в одном имени («Нью-Йорк, Нью-Йорк») не считался.
    let names = nameSegments(title)
    let freq = {}, max = 0
    for(let i = 0; i < names.length; i++){
        let seen = {}
        let tk = tokens(names[i])
        for(let j = 0; j < tk.length; j++){
            let w = tk[j]
            if(w.length < 3 || seen[w]) continue
            seen[w] = 1
            freq[w] = (freq[w] || 0) + 1
            if(freq[w] > max) max = freq[w]
        }
    }
    return max >= 3
}

// ---------------------------------------------------------------------------
// Релевантность названию
// ---------------------------------------------------------------------------

/**
 * Релевантность раздачи запросу: СИММЕТРИЧНЫЙ коэффициент Дайса между токенами
 * запрошенного названия (оригинальное + локализованное) и токенами «ядра имени»
 * раздачи (сегменты до года/качества). Максимум по всем парам (запрос × имя-
 * сегмент). [0..1].
 *
 * Русские трекеры пишут название билингвально («Дюна / Dune / 2024 / …»): сплитим
 * по « / », поэтому русское ИЛИ оригинальное имя совпадает с нужной раздачей
 * (1.0), а чужое надмножество того же слова («Друзья и соседи» для «Друзья»,
 * «Молодой Шерлок» для «Шерлок») получает ~0.5 и отсекается — recall этого НЕ
 * умел (там любое название со словом запроса = 1.0).
 */
function relevance(title, queryTitles){
    let names = nameSegments(title)
    let nameSets = []
    for(let i = 0; i < names.length; i++){
        let u = uniqTokens(names[i])
        if(u.len) nameSets.push(u)
    }
    if(!nameSets.length) return 0
    let best = 0, any = false
    for(let i = 0; i < queryTitles.length; i++){
        let qu = uniqTokens(queryTitles[i] || '')
        if(!qu.len) continue
        any = true
        for(let n = 0; n < nameSets.length; n++){
            let d = pairRel(qu, nameSets[n])
            if(d > best) best = d
        }
    }
    return any ? best : 1
}

/**
 * Совпадение года: true если год не задан, либо в названии нет года, либо
 * хоть один год в названии в пределах ±1 от запрошенного. Дисамбигуация
 * сиквелов/одноимённых (по одному названию «The Matrix» и «The Matrix
 * Reloaded» неразличимы — спасает год).
 */
function yearOk(title, year){
    if(!year) return true
    let years = norm(title).match(/\b(?:19|20)\d{2}\b/g)
    if(!years || !years.length) return true
    for(let i = 0; i < years.length; i++){
        if(Math.abs(parseInt(years[i], 10) - year) <= 1) return true
    }
    return false
}

// ---------------------------------------------------------------------------
// Оценка предпочтительности раздачи (авто-выбор «★ рекомендуем»)
// ---------------------------------------------------------------------------

// Профиль по умолчанию. Подбирается под устройство/вкус пользователя; может
// переопределяться из настроек (Storage) — см. shared.getProfile().
//   hdr:      'dv' | 'hdr10plus' | 'hdr10' | 'any'  — что реально умеет ТВ
//   voice:    'dub' | 'multi' | 'orig' | 'any'      — желаемая озвучка
//   priority: 'quality' | 'balance' | 'speed'
const DEFAULT_PROFILE = {hdr: 'hdr', priority: 'balance'}

/**
 * Балл предпочтительности раздачи в рамках уже выбранного тира качества.
 * Прозрачная сумма по понятным признакам (как ручная логика выбора):
 *   + соответствие HDR возможностям ТВ
 *   + тир источника (REMUX/Hybrid/BluRay/WEB-DL…)
 *   + битрейт видео (размер ÷ длительность − оценка аудио) — главный показатель
 *     чёткости; «больше файл» ≠ «лучше», т.к. размер раздувают аудиодорожки
 *   + наличие желаемой озвучки
 *   + здоровье (сидеры, лог-шкала)
 * Веса зависят от priority. Чем больше — тем предпочтительнее.
 *
 * @param {string} title
 * @param {{sizeBytes?:number, runtimeMin?:number, seeders?:number,
 *          videoBitrateKbps?:number, noSizeProxy?:boolean, profile?:object}} [opts]
 *   noSizeProxy — для СЕРИАЛОВ: размер сезона = число серий, а НЕ качество
 *   картинки, поэтому прокси по размеру отключаем (битрейт только точный).
 */
function score(title, opts){
    opts = opts || {}
    let profile = opts.profile || DEFAULT_PROFILE
    let size    = opts.sizeBytes || 0
    let runtime = opts.runtimeMin || 0
    let seeders = opts.seeders || 0
    let exact   = opts.videoBitrateKbps || 0   // точный битрейт с MediaInfo (бэк)
    let s = 0

    // 1) HDR под возможности ТВ — БИНАРНО (упор на Dolby Vision и гранулярность
    //    флавора убраны: на 4K HDR-ТВ HDR10/HDR10+/HLG/DV играются одинаково).
    //    'hdr' (ТВ с HDR) → любой HDR, который ТВ покажет, +22 (плоско).
    //    'sdr' (ТВ без HDR) → HDR-раздачи ОТБРОШЕНЫ до ранжирования (shared-фильтры),
    //    сюда не доходят → бонуса нет (и не нужен).
    if(profile.hdr !== 'sdr' && isHDR(title)) s += 22

    // 1b) Полнота сезона — ОТНОСИТЕЛЬНО лучшего доступного В ЭТОЙ выдаче
    //     (ongoing-aware). Раньше штраф был абсолютным (по «из Z»/TMDB): «1-8 из
    //     10» наказывался даже когда 9-10 ещё НЕ ВЫШЛИ и полнее в природе нет —
    //     из-за чего размытый «Сезон 4» (без «из Z», cov=1) бил честный «1-8 из
    //     10». Теперь штрафуем релиз ТОЛЬКО если в наборе есть БОЛЕЕ полный (с
    //     бóльшим числом серий): «1-5» проигрывает «1-8», но «1-8» при отсутствии
    //     9-10 — нет. Сезон-пак без диапазона серий (episodes=0) не штрафуется
    //     (считаем актуальным). opts.maxEpisodes = макс серий по выдаче (его
    //     считает shared.filterSeries; standalone-вызов без него → штрафа нет).
    let myEps  = opts.episodes || 0
    let maxEps = opts.maxEpisodes || 0
    if(myEps > 0 && maxEps > myEps) s -= 6 + ((maxEps - myEps) / maxEps) * 24

    // 2) Источник.
    s += sourceTier(title)

    // 2b) Премиальный звук: без потерь (TrueHD/DTS-HD/FLAC) +3, объёмный Atmos +2.
    //     Лёгкий тай-брейк при равном видео — на хорошем ТВ слышимо лучше.
    let af = audioFormat(title)
    if(af === 'lossless') s += 3
    else if(af === 'atmos') s += 2

    // 3) Битрейт видео. Приоритет — ТОЧНЫЙ битрейт с детальной страницы
    //    (MediaInfo, бэк). Нет точного — оцениваем, НО по-разному в зависимости
    //    от источника (см. ниже): у WEB-DL размер ≠ качество видео.
    let qW  = profile.priority === 'quality' ? 42 : (profile.priority === 'speed' ? 16 : 30)
    let ref = resolution(title) === '2160' ? 45 : (resolution(title) === '1080' ? 15 : 6)
    // Кредит за кодек: эффективному кодеку нужно МЕНЬШЕ битрейта до полного
    // качества → опускаем планку ref (HEVC/AV1 достигают её на меньшем размере;
    // лёгкий хорошо-сидируемый HEVC честно бьёт раздутый x264 того же качества).
    ref = ref / codecEff(title)
    // ПОРЯДОК ВЕТОК ВАЖЕН. Источник-зависимая оценка качества видео:
    //  • Точный MediaInfo (бэк) — лучший сигнал. WEBRip из него ИСКЛЮЧЁН: лосси-
    //    перекодировка, высокий измеренный битрейт = раздутость/артефакты, не
    //    качество (баг ★ Project Hail Mary).
    //  • WEB-DL/WEBRip — видео ОГРАНИЧЕНО стримингом, размер раздут аудиодорожками
    //    (мульти-дубляжи) → оцениваем по ТИПИЧНОМУ битрейту источника (по
    //    разрешению), НЕ по размеру. Касается и фильмов, и СЕРИАЛ-ПАКОВ — стоит
    //    ВЫШЕ сериал-прокси (был баг ★ Пацаны S5: три одинаковых 4K HDR10+ WEB-DL,
    //    но size-прокси возносил самый АУДИО-жирный 76ГБ над 50-сидерным 65ГБ).
    //  • Remux/BluRay/рип — размер РЕАЛЬНО трекает видео (не ограничен источником),
    //    для НИХ size-прокси валиден (сериал-пак и фильм-ветки ниже).
    if(exact > 0 && source(title) !== 'webrip'){
        s += Math.max(0, Math.min(1, (exact / 1000) / ref)) * qW
    }
    else if(source(title) === 'webdl' || source(title) === 'webrip'){
        let typ = resolution(title) === '2160' ? 16 : (resolution(title) === '1080' ? 8 : 4)
        let est = typ
        // Оценка видео-битрейта по (РАЗМЕР − АУДИО) при отсутствии MediaInfo, НО НЕ
        // ВЫШЕ типичного источника: мелкий низкобитрейтный релиз получает честно
        // низкий балл, аудио-жирный НЕ раздувается (потолок typ → защита Пацаны S5).
        if(opts.episodes > 0 && opts.epRuntime > 0){
            // WEB-DL СЕРИАЛ (W29): битрейт НА СЕРИЮ = size÷(серии)−аудио.
            let total     = opts.epRuntime * opts.episodes
            let audioBits = audioTrackCount(title) * 320000 * total * 60
            let vMbps     = Math.max(size * 8 - audioBits, size * 8 * 0.5) / (total * 60) / 1e6
            est = Math.min(typ, vMbps)
        } else if(runtime > 0 && !opts.episodes && !opts.seasonEpisodes){
            // ФИЛЬМ (W27): (size − аудио) / длительность.
            let audioBits = audioTrackCount(title) * 320000 * runtime * 60
            let vMbps     = Math.max(size * 8 - audioBits, size * 8 * 0.5) / (runtime * 60) / 1e6
            est = Math.min(typ, vMbps)
        }
        // Кодек-кредит идёт через ref (выше): эффективному кодеку нужно меньше Мбит.
        s += Math.min(1, est / ref) * qW
    }
    else if(opts.episodes > 0 && size > 0){
        // СЕРИАЛ-пак НЕ-WEB-DL (Remux/BluRay): сезон ОДИН → больший размер = выше
        // битрейт (size÷(эп×серии)−аудио). Иначе при равных source/health/voice в
        // ★ попадал самый МАЛЕНЬКИЙ пак (репорты: R&M S8, Пацаны S4/S5). Для
        // WEB-DL-паков НЕ применяется — они уже учтены типичным битрейтом выше.
        let tracks = audioTrackCount(title)
        if(opts.epRuntime > 0){
            // Есть длительность эпизода → РЕАЛЬНЫЙ битрейт size÷(эп×серии)−аудио
            // (нормализует короткие/длинные шоу: R&M 22мин vs Пацаны 60мин).
            let total     = opts.epRuntime * opts.episodes                 // мин на весь пак
            let audioBits = tracks * 700000 * total * 60
            let videoBits = Math.max(size * 8 - audioBits, size * 8 * 0.5)
            let mbps      = videoBits / (total * 60) / 1e6
            s += Math.max(0, Math.min(1, mbps / ref)) * qW
        } else {
            // Без длительности — грубый прокси по размеру НА СЕРИЮ за вычетом аудио.
            let perEp   = size / opts.episodes
            let audioEp = tracks * 150 * 1024 * 1024
            let videoEp = Math.max(perEp - audioEp, perEp * 0.5)
            let refEp   = (resolution(title) === '2160' ? 14 : (resolution(title) === '1080' ? 6 : 2.5)) * 1024 * 1024 * 1024 / codecEff(title)
            s += Math.max(0, Math.min(1, videoEp / refEp)) * qW
        }
    }
    else if(runtime > 0 && size > 0){
        // Remux/BluRay/рип: размер РЕАЛЬНО трекает видео-битрейт (не ограничен
        // источником) — оценка размер÷длительность за вычетом аудио (~700 кбит/с
        // на дорожку).
        let tracks    = audioTrackCount(title)
        let audioBits = tracks * 700000 * runtime * 60
        let videoBits = Math.max(size * 8 - audioBits, size * 8 * 0.5)
        let mbps      = videoBits / (runtime * 60) / 1e6
        s += Math.max(0, Math.min(1, mbps / ref)) * qW
    }
    else if(size > 0 && !opts.noSizeProxy){
        // Без длительности — слабый прокси по размеру (в рамках тира).
        // Для сериалов отключён (noSizeProxy): размер = число серий, не качество.
        s += Math.max(0, Math.min(1, size / (20 * 1024 * 1024 * 1024))) * (qW * 0.5)
    }

    // 4) Озвучка — зашита на «русская» (настройка скрыта из UI, менять не нужно).
    //    Дубляж и многоголоска РАВНЫ — важно НАЛИЧИЕ русской дорожки (дубляж/MVO/
    //    AVO), а не её тип/число (иначе «3 дубляжа» ложно перебивали сидеров).
    //    Аниме слабее (решают раздача/битрейт; саб там норма).
    let hasRus = hasRusAudio(title)
    if(opts.anim){
        if(hasRus) s += 6
    }
    else{
        s += hasRus ? 12 : -10
    }

    // 5) Здоровье (сидеры) — лог-шкала с ПЛАТО. Откалибровано так, чтобы перебивать
    //    МЕЛКИЕ разрывы качества (живой BDRip 20-сид. лучше 1-сид. Remux при разнице
    //    в ~3 балла — стрим важнее), но ПРОИГРЫВАТЬ крупным (апгрейд тира/разрешения
    //    дороже популярности). Плато (hCap) гасит «слишком популярную» раздачу: после
    //    ~50 сидеров (balance) лишние сидеры баллов не добавляют → 227-сид. BDRip и
    //    67-сид. Remux упираются в потолок → решает качество (Remux). Ниже потолка
    //    (126 vs 10) популярная получает заслуженный перевес. Раньше эту калибровку
    //    ЛОЖНО ломал бонус за число дубляжей (+8…+16) и клаттер-штраф — теперь озвучка
    //    плоская (п.4), и health отвечает за здоровье «начисто». quality — меньший вес
    //    (качество важнее), speed — максимум. Мёртвая (0 сидеров) — хард-минус.
    // balance: hMul 4→5, hCap 22→32 (2026-06-15) — высокосидовая раздача получает
    // бóльший балл здоровья → попадает в QUALITY_TIE-полосу к лидеру качества → их
    // порядок решают СИДЕРЫ (правило юзера). Раньше плато (22) сжимало 40↔270 ≈0.
    let hMul = profile.priority === 'speed' ? 5 : (profile.priority === 'quality' ? 2 : 5)
    let hCap = profile.priority === 'speed' ? 44 : (profile.priority === 'quality' ? 14 : 32)
    if(seeders > 0) s += Math.min(Math.log(seeders + 1) / Math.LN2 * hMul, hCap)
    else s -= 25

    // 5а) Доля сидеров в РОЕ (конкуренция за полосу): 30 сидов при 300 личерах —
    //     очередь, скорость на всех делится; 30/5 — раздача свободна. Малый вес
    //     (±3, много меньше TIE=16) — сидеры остаются главным сигналом, доля лишь
    //     уточняет. leechers 0/неизвестно (mytracker-discovery личеров не знает,
    //     дамп — месячной давности) → нейтрально, ложного бонуса «пустого роя» нет.
    let leechers = opts.leechers || 0
    if(seeders > 0 && leechers > 0){
        s += (seeders / (seeders + leechers) - 0.5) * 6
    }

    // 5г) Статус модерации RuTracker (mytracker: tor_status из API). Проверенная
    //     модератором раздача (2/10) — нейтрально; ЯВНО не-проверенная/сомнительная
    //     (ненулевой прочий код) — мягкий штраф: выше шанс битых файлов/обмана.
    //     0 = неизвестно (Кинозал и раздачи без статуса) — нейтрально. Карта кодов
    //     консервативная: точно знаем только «2/10 = проверено» (см. mytracker).
    let torStatus = opts.torStatus || 0
    if(torStatus > 0 && torStatus !== 2 && torStatus !== 10) s -= 6

    // 5b) Жизнеспособность стрима: раздача с ОЧЕНЬ малым числом сидеров (< LOW_SEED)
    //     непрактична для авто-старта (медленный/срывающийся старт) даже на топ-
    //     качестве — линейный штраф, чтобы ★ ушёл на ЖИВУЮ альтернативу того же
    //     бакета (вердикт юзера: GoT S1 — 88ГБ/74с WEB-DL лучше 290ГБ/3с Remux).
    //     Плато (п.5) гасит только ВЕРХ (избыток сидеров); это гасит НИЗ. Мёртвую
    //     (0) уже штрафует п.5 (−25). Огромный remux на 3 сидах теряет ~12 → уступает
    //     живому WEB-DL; в «Раздачах» он остаётся, просто не топ-1.
    // 5б+5в СШИТЫ в max(мёртвость, тяжесть) по ВСЕМУ диапазону сидеров:
    // раньше штраф-мёртвости действовал при s<5, а heavy-штраф — при s≥5, и на
    // стыке возникала НЕМОНОТОННОСТЬ (BDRemux s=4: −6, s=5: −40 → 4-сидовый
    // обходил 10-сидового и забирал ★, AUDIT-2026-07-09 R3). Теперь у тяжёлого
    // штраф непрерывно растёт с падением сидеров, у лёгкого — как раньше.
    if(seeders > 0){
        let low = seeders < 5 ? (5 - seeders) * 6 : 0
        let heavy = 0
        if(profile.priority !== 'quality'){
            let floorH = heavyFloor(title)
            if(floorH && seeders < floorH) heavy = (floorH - seeders) * 1.6
        }
        s -= Math.max(low, heavy)
    }

    return s
}

export default {
    norm: norm,
    tokens: tokens,
    resolution: resolution,
    isHDR: isHDR,
    isDV: isDV,
    hdrFlags: hdrFlags,
    codec: codec,
    source: source,
    isDiscImage: isDiscImage,
    isSD: isSD,
    isFilm: isFilm,
    isOVA: isOVA,
    isExternalAudio: isExternalAudio,
    seriesVersion: seriesVersion,
    seasonPart: seasonPart,
    tvMark: tvMark,
    sourceTier: sourceTier,
    heavyFloor: heavyFloor,
    audioFormat: audioFormat,
    voices: voices,
    voiceCounts: voiceCounts,
    hasRusAudio: hasRusAudio,
    parseSeasonEpisode: parseSeasonEpisode,
    isSingleEpisode: isSingleEpisode,
    isSpecial: isSpecial,
    isUpscale: isUpscale,
    isCollection: isCollection,
    relevance: relevance,
    nameSegments: nameSegments,
    yearOk: yearOk,
    score: score,
    DEFAULT_PROFILE: DEFAULT_PROFILE
}
