import Release from './release.js'   // с расширением: модуль импортируют node-инструменты (season-validate) без бандлера

/**
 * Структура «сезонов» АНИМЕ из фактической выдачи (запрос владельца 2026-07-02).
 *
 * TMDB-список сезонов не всегда совпадает с разметкой трекеров: там бывают
 * «ТВ-5» при четырёх сезонах в TMDB и многочастные сезоны («ТВ-4 Часть 1/2/3»).
 * v1 покрывает ровно эти два кейса:
 *   (а) явные сезоны СВЕРХ TMDB → дополнительные пункты списка сезонов;
 *   (б) сезон с ≥2 частями → части становятся ОТДЕЛЬНЫМИ пунктами
 *       («Сезон 4 · Часть 1» …), плюс «целиком», если есть безчастевые раздачи.
 * Сквозную нумерацию (One Piece «1-1122») уже матчит абс-механика filterSeries
 * (absStart/absEnd) — здесь сознательно не трогаем.
 *
 * Активация только для аниме-карточек (см. series.js): не-аниме и «правильные»
 * аниме получают null → интерфейс не меняется вовсе.
 */

// Минимальная релевантность названия — чужие раздачи не участвуют в анализе
// структуры (значение = Shared.REL_MIN; сюда продублировано, чтобы модуль
// остался чистым от Storage-зависимостей shared.js).
const REL_MIN = 0.6

/**
 * @param {Array} results — сырые Results поиска (весь сериал)
 * @param {Array} seasons — TMDB-сезоны series.js ({number,...})
 * @param {string[]} titles — названия шоу для релевантности
 * @returns {{extraSeasons:number[], parts:Object}|null} null = структура
 *   совпадает с TMDB (режим юнитов не нужен). parts: {N: {parts:[1,2..],
 *   whole:bool}} — только сезоны с ≥2 явными частями.
 */
function analyze(results, seasons, titles){
    if(!Array.isArray(results) || !results.length) return null

    let known = {}
    ;(seasons || []).forEach(s => { if(s && s.number != null) known[s.number] = 1 })

    // season → {parts: {p: count}, partless: count, years: [минимальные годы релизов]}
    let seen = {}
    results.forEach(it => {
        let title = it && it.Title
        if(!title) return
        if(Release.relevance(title, titles || []) < REL_MIN) return
        let pe = Release.parseSeasonEpisode(title)
        let s = pe.season
        if(!s || s.from !== s.to) return           // только явный ОДИНОЧНЫЙ сезон
        let n = s.from
        if(n < 1 || n > 60) return                 // мусорные номера — вон
        let p = Release.seasonPart(title)
        let e = seen[n] = seen[n] || {parts: {}, partless: 0, years: [], tvCount: 0}
        if(p) e.parts[p] = (e.parts[p] || 0) + 1
        else e.partless++
        // ТВ-ось — ТОЛЬКО по релизам с НАСТОЯЩЕЙ меткой «ТВ-N» (Гинтама,
        // Хвост Феи): «N сезон» пишут и чужие одноимённые шоу (Netflix
        // «Ван-Пис 2 сезон» 2026) — они не должны рождать юнит.
        if(Release.tvMark(title) === n){
            e.tvCount++
            let ys = (title.match(/\b(?:19|20)\d{2}\b/g) || []).map(Number)
            if(ys.length) e.years.push(Math.min.apply(null, ys))
        }
    })

    // Годы TMDB-сезонов — для детекта «съехавшей» ТВ-оси.
    let knownYear = {}
    ;(seasons || []).forEach(s => { if(s && s.number != null && s.year) knownYear[s.number] = s.year })

    let extraSeasons = []
    let parts = {}
    let tvUnits = []
    for(let n in seen){
        if(!seen.hasOwnProperty(n)) continue
        let num = parseInt(n, 10)
        if(!known[num]) extraSeasons.push(num)
        // «Съехавшая» ТВ-ось: трекерный «ТВ-N» существует, но его релизы вышли
        // сильно не в год TMDB-сезона N (Гинтама: ТВ-5 ≠ TMDB S5; Хвост Феи:
        // финал = «ТВ-3» 2018 при TMDB S3 2011). Такой номер — отдельный пункт
        // списка («ТВ-N · год»), матчится своей осью (opts.tvUnit).
        // ≥2 релизов с ТВ-меткой (одиночный ремастер не объявляет ось) и хотя
        // бы один год-свидетель для сравнения с годом TMDB-сезона.
        else if(knownYear[num] && seen[n].tvCount >= 2 && seen[n].years.length >= 1){
            let ymed = seen[n].years.slice().sort((a, b) => a - b)[Math.floor(seen[n].years.length / 2)]
            if(Math.abs(ymed - knownYear[num]) > 2) tvUnits.push({ n: num, year: ymed })
        }
        let ps = []
        for(let p in seen[n].parts) if(seen[n].parts.hasOwnProperty(p)) ps.push(parseInt(p, 10))
        // Части — структура только когда их ≥2: одинокая «Часть 1» без прочих
        // не делит сезон (и не должна плодить пункты).
        if(ps.length >= 2) parts[num] = { parts: ps.sort((a, b) => a - b), whole: seen[n].partless > 0 }
    }
    // Ось подтверждена хотя бы одним надёжным номером → добираем СОСЕДНИЕ
    // номера оси и по ОДНОМУ свидетелю с меткой (Гинтама: у ТВ-6/ТВ-7 по
    // одной размеченной раздаче — без добора их контент терялся).
    if(tvUnits.length){
        let have = {}
        tvUnits.forEach(u => { have[u.n] = 1 })
        for(let n in seen){
            if(!seen.hasOwnProperty(n)) continue
            let num = parseInt(n, 10)
            if(have[num] || !known[num] || !knownYear[num]) continue
            let e = seen[n]
            if(e.tvCount >= 1 && e.years.length >= 1){
                let ymed = e.years.slice().sort((a, b) => a - b)[Math.floor(e.years.length / 2)]
                if(Math.abs(ymed - knownYear[num]) > 2) tvUnits.push({ n: num, year: ymed })
            }
        }
    }

    extraSeasons.sort((a, b) => a - b)
    tvUnits.sort((a, b) => a.n - b.n)

    let hasParts = false
    for(let k in parts) if(parts.hasOwnProperty(k)){ hasParts = true; break }
    if(!extraSeasons.length && !hasParts && !tvUnits.length) return null
    return { extraSeasons: extraSeasons, parts: parts, tvUnits: tvUnits }
}

export default { analyze }
