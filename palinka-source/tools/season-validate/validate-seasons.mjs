// СЕЗОННАЯ ВАЛИДАЦИЯ: гоняет ВЕСЬ путь фильтрации сериалов/аниме на живом
// стеке — карточка TMDB (через бэк) → живой торрент-поиск → filterSeries по
// КАЖДОМУ сезону (реальный код shared.js/release.js, те же opts, что series.js)
// → бакеты/★ — и сама ловит классы промахов:
//   A  ПУСТОЙ СЕЗОН при живой выдаче (есть релевантные раздачи, в сезон — 0)
//   B  СЕЗОНЫ НЕРАЗЛИЧИМЫ (≥3 сезонов получили одинаковый непустой набор)
//   C  ВНЕ ОКНА (сквозной релиз в сезоне, чей диапазон не пересекает абс-окно)
//   D  ЧУЖАК ПО ГОДУ (явно-сезонный релиз с годами далеко от года сезона)
//   E  ★-проблемы (бакет без ★ / ★ мёртвый при живых)
// Аномалии копятся в db-seasons.jsonl (как db.jsonl у search-validate).
//
//   node tools/season-validate/validate-seasons.mjs [corpus.json] [--only "Имя"]
//   BASE=http://localhost:8095/lc DELAY_MS=3000
import Release from '../../src/interaction/torrents_modal/release.js'
import AnimeUnits from '../../src/interaction/torrents_modal/anime_units.js'
import { readFileSync, appendFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const BASE  = process.env.BASE || 'http://localhost:8095/lc'
const DELAY = parseInt(process.env.DELAY_MS || '3000', 10)
const REL_MIN = 0.6

// Реальный shared.js (Function-обёртка — он тянет Storage движка).
function loadShared(){
    let code = readFileSync(join(__dirname, '../../src/interaction/torrents_modal/shared.js'), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/export default[\s\S]*$/m, 'return { filterSeries, filterMovies, topReleases, isAnim, altTitles };')
    return new Function('Release', 'Storage', 'Lang', code)(
        Release, { field: () => '' }, { translate: k => k })
}
const Shared = loadShared()

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function jget(url){
    const r = await fetch(url, { signal: AbortSignal.timeout(90000) })
    if(!r.ok) throw new Error('HTTP ' + r.status + ' ' + url)
    return r.json()
}

async function resolveShow(q){
    const d = await jget(`${BASE}/api/v1/tmdb?path=${encodeURIComponent('search/tv')}&query=${encodeURIComponent(q)}&language=ru-RU`)
    const hit = d && d.results && d.results[0]
    if(!hit) throw new Error('TMDB не нашёл: ' + q)
    return hit.id
}

async function loadCard(id){
    const d = await jget(`${BASE}/api/v1/card?id=${id}&type=tv&lang=ru-RU`)
    return d.movie || d
}

function buildSeasons(c){
    let list = []
    const today = new Date().toISOString().slice(0, 10)
    ;(c.seasons || []).forEach(s => {
        if(!s || s.season_number == null || s.season_number === 0) return
        // Невышедший сезон (анонс): раздач нет ЗАКОННО — «ПУСТО» было бы ложной
        // тревогой (Уэнсдэй S3, Разделение S3). Сезон БЕЗ даты, но С сериями
        // (у TMDB часто нет дат у старых сезонов Ван-Писа) — проверяем.
        if(s.air_date > today) return
        if(!s.air_date && !(s.episode_count > 0)) return
        let year = parseInt(((s.air_date || '') + '').slice(0, 4)) || 0
        if(!year && s.season_number === 1) year = parseInt(((c.first_air_date || '') + '').slice(0, 4)) || 0
        list.push({ number: s.season_number, episodes: s.episode_count || 0, year, name: s.name || '' })
    })
    if(!list.length) list.push({ number: 1, episodes: 0, year: parseInt(((c.first_air_date || '') + '').slice(0, 4)) || 0 })
    list.sort((a, b) => a.number - b.number)
    // Интерполяция годов без дат — зеркало series.js.buildSeasons.
    if(list.some(x => x.year)){
        list.forEach((x, i) => {
            if(x.year) return
            let L = null, R = null
            for(let j = i - 1; j >= 0; j--) if(list[j].year){ L = list[j]; break }
            for(let j = i + 1; j < list.length; j++) if(list[j].year){ R = list[j]; break }
            let y = 0
            if(L && R) y = Math.round(L.year + (R.year - L.year) * (x.number - L.number) / (R.number - L.number))
            else if(L) y = L.year + (x.number - L.number)
            else if(R) y = R.year - (R.number - x.number)
            if(y > 0){ x.year = y; x.yearEst = true }
        })
    }
    let acc = 0
    list.forEach(s => { s.absStart = acc + 1; acc += (s.episodes || 0); s.absEnd = acc })
    return list
}

async function searchShow(name, orig, anim){
    const one = async (q) => {
        const d = await jget(`${BASE}/api/v1/search?query=${encodeURIComponent(q)}&type=tvsearch${anim ? '&anim=1' : ''}`)
        return (d.results || []).map(e => ({ Title: e.title, Tracker: e.indexer, Size: e.size_bytes,
            Seeders: parseInt(e.seeders) || 0, VideoBitrate: parseInt(e.video_bitrate_kbps) || 0 }))
    }
    let raw = await one(name)
    if(raw.length < 8 && orig && orig.toLowerCase() !== name.toLowerCase()){
        const extra = await one(orig)
        const seen = {}
        raw.forEach(x => seen[x.Title] = 1)
        extra.forEach(x => { if(!seen[x.Title]) raw.push(x) })
    }
    return raw
}

function yearsOf(t){
    const ys = ((t || '') + '').match(/\b(?:19|20)\d{2}\b/g)
    return ys ? ys.map(Number) : []
}

const anomalies = []
function anomaly(show, season, kind, detail){
    anomalies.push({ show, season, kind, detail })
    console.log(`  ✗ [S${season}] ${kind}: ${detail}`)
}

const TRASH_RE = /\b(cam|hdcam|ts|hdts|hdtc|tc|telesync|telecine|workprint|screener|dvdscr)\b/i

// Фильм: карточка → живой поиск (как buildSearch фронта: «имя год») →
// filterMovies → бакеты/★. Аномалии: ПУСТО при релевантных, НЕТ ★,
// ★ МЁРТВЫЙ, ТРЭШ-инвариант (CAM в выдаче), ГОД-ЧУЖАК.
async function checkMovie(entry){
    const d = await jget(`${BASE}/api/v1/tmdb?path=${encodeURIComponent('search/movie')}&query=${encodeURIComponent(entry.q)}&language=ru-RU`)
    const hit = d && d.results && d.results[0]
    if(!hit) throw new Error('TMDB не нашёл фильм: ' + entry.q)
    const cd = await jget(`${BASE}/api/v1/card?id=${hit.id}&type=movie&lang=ru-RU`)
    const card = cd.movie || cd
    const name = card.title || entry.q
    const year = parseInt(((card.release_date || '') + '').slice(0, 4), 10) || 0
    const anim = Shared.isAnim(card)
    const titles = [card.title, card.original_title].concat(Shared.altTitles(card)).filter(Boolean)
    const runtime = card.runtime || 0

    const dq = `${name}${year ? ' ' + year : ''}`
    const sr = await jget(`${BASE}/api/v1/search?query=${encodeURIComponent(dq)}&type=search${anim ? '&anim=1' : ''}`)
    const raw = (sr.results || []).map(e => ({ Title: e.title, Tracker: e.indexer, Size: e.size_bytes,
        Seeders: parseInt(e.seeders) || 0, VideoBitrate: parseInt(e.video_bitrate_kbps) || 0 }))
    const relevant = raw.filter(x => Release.relevance(x.Title, titles) >= REL_MIN)
    console.log(`\n=== 🎬 ${name} (${year}, tmdb ${hit.id}${anim ? ', аниме' : ''}) — сырых ${raw.length}, релевантных ${relevant.length} ===`)
    if(!relevant.length){ console.log('  (раздач нет вообще — фильм пропущен)'); return }

    const f = Shared.filterMovies(raw, { titles, year, runtime, anim: anim ? 1 : 0 })
    const bk = Shared.topReleases(f, 10)
    if(!bk.length){ anomaly(name, 0, 'ПУСТО', `релевантных ${relevant.length}, после фильтра 0`); return }
    for(const b of bk){
        const star = b.items.find(x => x._best)
        if(!star){ anomaly(name, 0, 'НЕТ ★', `бакет ${b.key}`); continue }
        if((star.Seeders || 0) < 1 && b.items.some(x => (x.Seeders || 0) >= 1))
            anomaly(name, 0, '★ МЁРТВЫЙ', `${b.key}: ★ ${star.Seeders}с при живых`)
        console.log(`  [${b.key}] ${b.items.length} шт. ★ ${star.Seeders}с ${star.Title.slice(0, 70)}`)
    }
    for(const it of f){
        if(TRASH_RE.test(it.Title)) anomaly(name, 0, 'ТРЭШ', it.Title.slice(0, 70))
        const ys = yearsOf(it.Title)
        if(year && ys.length && (Math.min(...ys) > year + 1 || Math.max(...ys) < year - 1))
            anomaly(name, 0, 'ГОД-ЧУЖАК', `годы [${Math.min(...ys)}..${Math.max(...ys)}] при ${year}: ${it.Title.slice(0, 60)}`)
    }
}

async function checkShow(entry){
    const id   = await resolveShow(entry.q)
    const card = await loadCard(id)
    const name = card.name || entry.q
    const anim = Shared.isAnim(card)
    const jp   = card.original_language === 'ja'
    const titles  = [card.name, card.original_name].concat(Shared.altTitles(card)).filter(Boolean)
    const seasons = buildSeasons(card)
    const runtime = (Array.isArray(card.episode_run_time) && card.episode_run_time[0]) || 0

    const raw = await searchShow(card.name || entry.q, card.original_name, anim)
    const relevant = raw.filter(x => Release.relevance(x.Title, titles) >= REL_MIN)
    console.log(`\n=== ${name} (tmdb ${id}, сезонов ${seasons.length}${anim ? ', аниме' : ''}) — сырых ${raw.length}, релевантных ${relevant.length} ===`)
    if(!relevant.length){ console.log('  (раздач нет вообще — шоу пропущено)'); return }

    let units = null
    if(anim){
        units = AnimeUnits.analyze(raw, seasons, titles)
        if(units) console.log('  юниты:', JSON.stringify(units))
        // ТВ-юниты обязаны быть наполнены (их же из выдачи и вывели).
        for(const u of (units && units.tvUnits) || []){
            const f = Shared.filterSeries(raw, u.n, 0, titles, { anim, jp, tvUnit: u.n })
            if(!f.length) anomaly(name, u.n, 'ТВ-ЮНИТ ПУСТ', `ТВ-${u.n} (${u.year}) выведен из выдачи, но фильтр дал 0`)
            else console.log(`  ТВ-${u.n} (${u.year}): ${f.length} раздач ✓`)
        }
    }

    const prints = {}
    for(const s of seasons){
        let arc = ((s.name || '') + '').trim()
        if(/^(сезон|season|часть|part|book|глава)\s*\d+$/i.test(arc)) arc = ''
        const opts = { anim, jp, absStart: s.absStart, absEnd: s.absEnd, runtime, seasonEpisodes: s.episodes || 0, seasonName: arc, yearEst: !!s.yearEst }
        const f  = Shared.filterSeries(raw, s.number, s.year, titles, opts)
        const bk = Shared.topReleases(f, 10)

        // A: пустой сезон при живой выдаче. При «съехавшей» ТВ-оси пустой
        // TMDB-сезон закономерен (контент живёт в ТВ-юните) — инфо, не аномалия.
        if(!bk.length){
            if(units && units.tvUnits && units.tvUnits.length) console.log(`  · [S${s.number}] пусто (ось ТВ-юнитов)`)
            else anomaly(name, s.number, 'ПУСТО', `релевантных в выдаче ${relevant.length}, в сезон 0`)
            continue
        }

        // B: отпечаток набора — только НЕ-паки (сквозные гига-паки законно
        // повторяются в каждом сезоне их диапазона; неразличимость интересна
        // по одиночным сезонам).
        const fp = f.filter(x => !x._pack).map(x => x.Title).sort().join('|')
        prints[fp] = (prints[fp] || []).concat(s.number)

        for(const b of bk){
            const star = b.items.find(x => x._best)
            if(!star) anomaly(name, s.number, 'НЕТ ★', `бакет ${b.key}`)
            else if((star.Seeders || 0) < 1 && b.items.some(x => (x.Seeders || 0) >= 1))
                anomaly(name, s.number, '★ МЁРТВЫЙ', `${b.key}: ★ ${star.Seeders}с при живых`)
        }

        for(const it of f){
            const pe = Release.parseSeasonEpisode(it.Title)
            // C: сквозной (без явного сезона) вне абс-окна
            if(!pe.season && pe.episode && s.absEnd >= s.absStart && s.episodes){
                if(pe.episode.to < s.absStart || pe.episode.from > s.absEnd)
                    anomaly(name, s.number, 'ВНЕ ОКНА', `[${pe.episode.from}-${pe.episode.to}] при окне ${s.absStart}-${s.absEnd}: ${it.Title.slice(0, 70)}`)
            }
            // D: явно-сезонный с годами далеко от сезона
            if(pe.season && pe.season.from === pe.season.to && s.year){
                const ys = yearsOf(it.Title)
                const up = s.yearEst ? 8 : 4, dn = s.yearEst ? 3 : 1
                if(ys.length && (Math.min(...ys) > s.year + up || Math.max(...ys) < s.year - dn))
                    anomaly(name, s.number, 'ГОД-ЧУЖАК', `годы [${Math.min(...ys)}..${Math.max(...ys)}] при сезоне ${s.year}${s.yearEst ? '≈' : ''}: ${it.Title.slice(0, 70)}`)
            }
        }
    }

    // B: ≥3 сезонов с одинаковым непустым набором
    for(const fp in prints){
        if(fp && prints[fp].length >= 3)
            anomaly(name, prints[fp][0], 'НЕРАЗЛИЧИМЫ', `сезоны ${prints[fp].join(',')} получили одинаковый набор (${fp.split('|').length} раздач)`)
    }
}

const corpusPath = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : join(__dirname, 'corpus.json')
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
let corpus = JSON.parse(readFileSync(corpusPath, 'utf8'))
if(only) corpus = corpus.filter(e => e.q.toLowerCase().includes(only.toLowerCase()))

let failed = 0
for(const entry of corpus){
    try { await (entry.type === 'movie' ? checkMovie(entry) : checkShow(entry)) }
    catch(e){ failed++; console.log(`\n=== ${entry.q}: ОШИБКА ПРОГОНА — ${e.message} ===`) }
    await sleep(DELAY)
}

console.log(`\n===== ИТОГ: шоу ${corpus.length}, ошибок прогона ${failed}, аномалий ${anomalies.length} =====`)
const byKind = {}
anomalies.forEach(a => byKind[a.kind] = (byKind[a.kind] || 0) + 1)
Object.keys(byKind).forEach(k => console.log(`  ${k}: ${byKind[k]}`))
if(anomalies.length){
    const stamp = new Date().toISOString().slice(0, 16)
    anomalies.forEach(a => appendFileSync(join(__dirname, 'db-seasons.jsonl'), JSON.stringify({ ts: stamp, ...a }) + '\n'))
    console.log('аномалии дописаны в db-seasons.jsonl')
}
