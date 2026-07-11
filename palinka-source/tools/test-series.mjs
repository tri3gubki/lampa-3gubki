// Тест всей цепочки поиска СЕРИАЛОВ: для ~30 сериалов берём из TMDB список
// сезонов (номер + год), ищем на Kinozal (tvsearch) по локализованному названию
// и для КАЖДОГО сезона прогоняем ту же фильтрацию, что и фронт (release.js +
// логика shared.filterSeries/Packs, повторённая здесь, т.к. shared.js тянет
// Storage и в node не грузится). Печатает, какие сезоны находятся, а какие нет,
// и аномалии (спецматериалы/чужие сезоны).
//
// Запуск:  TMDB_KEY=<key> node tools/test-series.mjs
//          (ключ также читается из ../.env: PALINKACORE_TMDB_API_KEY=...)

import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

function loadRelease(){
    let src = readFileSync(join(__dirname, '../src/interaction/torrents_modal/release.js'), 'utf8')
    src = src.replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    return new Function(src)()
}
const R = loadRelease()

function tmdbKey(){
    if(process.env.TMDB_KEY) return process.env.TMDB_KEY
    try{
        let env = readFileSync(join(__dirname, '../../.env'), 'utf8')
        let m = env.match(/(?:PALINKACORE_)?TMDB_API_KEY\s*=\s*["']?([0-9a-f]{32})/i)
        if(m) return m[1]
    }catch(e){}
    return ''
}
const KEY = tmdbKey()
const BASE = (process.env.BASE || 'http://localhost:8095/lc').replace(/\/+$/, '')
const PROFILE = { hdr: 'hdr10plus', voice: 'dub', priority: 'balance' }
const REL_MIN = 0.6
// Пейсинг против rate-limit Kinozal: пауза между сериалами + батч-резюм.
const DELAY_MS = parseInt(process.env.DELAY_MS || '3000', 10)
const START = parseInt(process.env.START || '0', 10)
const LIMIT = parseInt(process.env.LIMIT || '0', 10)
const sleep = ms => new Promise(r => setTimeout(r, ms))

const SERIES = [
    'Доктор Кто', 'Игра престолов', 'Пацаны', 'Во все тяжкие', 'Чёрное зеркало',
    'Шерлок', 'Очень странные дела', 'Корона', 'Ведьмак', 'Мандалорец',
    'Локи', 'Уэнсдей', 'Последний из нас', 'Друзья', 'Теория большого взрыва',
    'Декстер', 'Острые козырьки', 'Викинги', 'Настоящий детектив', 'Фарго',
    'Рик и Морти', 'Атака титанов', 'Клиника', 'Доктор Хаус', 'Сверхъестественное',
    'Офис', 'Лучше звоните Солу', 'Карточный домик', 'Чернобыль', 'Пространство',
    // [30+] Мультсериалы и аниме — проблемные (отдельные категории Kinozal,
    // абсолютная нумерация, сотни серий, билингв/транслит названия).
    'Симпсоны', 'Футурама', 'Гриффины', 'Южный парк', 'Гравити Фолз',
    'Время приключений', 'Аватар: Легенда об Аанге', 'Утиные истории',
    'Наруто', 'Ван-Пис', 'Тетрадь смерти', 'Стальной алхимик: Братство',
    'Клинок, рассекающий демонов', 'Магическая битва'
]

async function tmdb(path, params){
    let qs = new URLSearchParams(Object.assign({ api_key: KEY, language: 'ru-RU' }, params)).toString()
    let r = await fetch('https://api.themoviedb.org/3/' + path + '?' + qs)
    if(!r.ok) return null
    return r.json()
}

async function kinozal(query, anim){
    let ctrl = new AbortController(); let timer = setTimeout(() => ctrl.abort(), 50000)
    try{
        let url = BASE + '/api/v1/search?query=' + encodeURIComponent(query) + '&type=tvsearch' + (anim ? '&anim=1' : '')
        let r = await fetch(url, { signal: ctrl.signal })
        if(!r.ok) return []
        let d = await r.json()
        return (d.results || []).map(e => ({ Title: e.title, Size: e.size_bytes || 0, Seeders: e.seeders || 0, VideoBitrate: e.video_bitrate_kbps || 0 }))
    }catch(e){ return [] }
    finally{ clearTimeout(timer) }
}

// Зеркалит shared.detectQuality (включая SD-тир) — иначе старые сериалы
// (Scrubs/Friends, только DVDRip/SATRip) ложно отсеиваются как «нет качества».
function quality(t){
    let res = R.resolution(t)
    if(res === '2160') return R.isHDR(t) ? '4khdr' : '4k'
    if(res === '1080') return '1080'
    if(res === '720') return '720'
    if(res === '480') return 'sd'
    if(R.isSD(t)) return 'sd'
    return null
}
function yearsIn(t){ return (t.match(/\b(?:19|20)\d{2}\b/g) || []).map(y => parseInt(y, 10)) }

// Повтор логики shared.filterSeries (точный сезон) + filterSeriesPacks (сборники).
function findSeason(items, season, year, titles, opts){
    let base = items.filter(it => {
        if((it.Seeders || 0) < 1) return false
        if(!quality(it.Title)) return false
        if(R.isUpscale(it.Title)) return false
        if(R.isSpecial(it.Title)) return false
        if(R.isSingleEpisode(it.Title)) return false
        if(R.relevance(it.Title, titles) < REL_MIN) return false
        return true
    })
    let exact = base.filter(it => {
        let pe = R.parseSeasonEpisode(it.Title), s = pe.season
        if(opts && opts.anim){   // аниме: матчим по АБС. диапазону серий, игнор номера сезона Kinozal
            if(pe.episode && opts.absStart && opts.absEnd >= opts.absStart){
                if(pe.episode.to < opts.absStart || pe.episode.from > opts.absEnd) return false
                let ys = yearsIn(it.Title); if(year && ys.length && (year < Math.min(...ys) - 1 || year > Math.max(...ys) + 1)) return false
                return true
            }
            if(s && s.from === s.to && s.from === season) return R.yearOk(it.Title, year)
            if(season === 1 && (!s || s.from === s.to)) return R.yearOk(it.Title, year)
            return false
        }
        if(s){ if(s.from !== s.to || s.from !== season) return false; return R.yearOk(it.Title, year) }
        if(season !== 1) return false   // season-less = неявный сезон 1 (односезонные)
        return R.yearOk(it.Title, year)
    })
    if(exact.length) return { kind: 'season', items: exact }
    let packs = base.filter(it => {
        let s = R.parseSeasonEpisode(it.Title).season
        if(!s || s.from === s.to) return false
        if(season < s.from || season > s.to) return false
        if(year){ let ys = yearsIn(it.Title); if(ys.length){ if(year < Math.min(...ys) - 1 || year > Math.max(...ys) + 1) return false } }
        return true
    })
    return { kind: packs.length ? 'pack' : 'none', items: packs }
}

async function main(){
    if(!KEY){ console.error('Нет TMDB ключа (TMDB_KEY или ../.env)'); process.exit(1) }
    let queue = SERIES.slice(START, LIMIT ? START + LIMIT : undefined)
    console.log(`Тест сериалов: ${queue.length}/${SERIES.length} (start=${START}), base=${BASE}, пауза=${DELAY_MS}мс\n`)
    let totalSeasons = 0, foundSeasons = 0, zeroSeasons = []

    for(let qi = 0; qi < queue.length; qi++){
        let name = queue[qi]
        let s = await tmdb('search/tv', { query: name })
        let hit = s && s.results && s.results[0]
        if(!hit){ console.log(`${name}: НЕ найден в TMDB`); continue }
        let det = await tmdb('tv/' + hit.id, {})
        let ruName = (det && det.name) || hit.name || name
        let titles = [ruName, det && det.original_name, hit.name].filter(Boolean)
        let seasons = ((det && det.seasons) || []).filter(x => x && x.season_number > 0)

        let anim = (det && det.original_language === 'ja') || ((det && det.genres || []).some(g => g && g.id === 16))
        seasons.sort((a, b) => a.season_number - b.season_number)
        let acc = 0
        for(let se of seasons){ se._absStart = acc + 1; acc += (se.episode_count || 0); se._absEnd = acc }
        let items = await kinozal(ruName, anim)
        let line = [], zero = []
        for(let se of seasons){
            totalSeasons++
            let yr = parseInt(((se.air_date || '') + '').slice(0, 4)) || 0
            let res = findSeason(items, se.season_number, yr, titles, { anim: anim, absStart: se._absStart, absEnd: se._absEnd })
            if(res.kind === 'none'){ zero.push(se.season_number); line.push(`S${se.season_number}:0`) }
            else { foundSeasons++; line.push(`S${se.season_number}:${res.items.length}${res.kind === 'pack' ? 'p' : ''}`) }
        }
        if(zero.length) zeroSeasons.push({ name: ruName, seasons: zero, raw: items.length })
        console.log(`${(ruName + ' ').slice(0, 26).padEnd(26, '.')} рез=${String(items.length).padStart(2)}  ${line.join(' ')}`)
        if(qi < queue.length - 1 && DELAY_MS) await sleep(DELAY_MS)
    }

    console.log(`\nСезонов найдено: ${foundSeasons}/${totalSeasons}`)
    if(zeroSeasons.length){
        console.log(`\nСериалы с НЕнайденными сезонами:`)
        zeroSeasons.forEach(z => console.log(`  ${z.name} (выдача ${z.raw}): нет сезонов ${z.seasons.join(',')}`))
    }
}
main().catch(e => { console.error(e); process.exit(1) })
