// Калибровочный скрипт поиска торрентов.
//
// Гоняет реальные запросы к PalinkaCore (/api/v1/search) по списку фильмов,
// разбирает каждую раздачу теми же функциями, что и фронт (release.js), и
// выгружает все атрибуты + текущий балл (score) в JSON + сводку в консоль.
// По этим данным подгоняем веса score и ловим дыры парсера — БЕЗ влияния на
// продакшен (скрипт ничего не меняет, только читает).
//
// Запуск (node 18+):
//   node tools/calibrate-search.mjs                     # дефолтный список
//   node tools/calibrate-search.mjs --limit 10          # первые 10 тайтлов
//   node tools/calibrate-search.mjs --titles my.txt     # свой список (по строке)
//   BASE=http://host/lc node tools/calibrate-search.mjs # другой бэкенд
//
// Профиль для score берём из переменных окружения PROFILE_HDR/VOICE/PRIORITY
// (по умолчанию hdr10plus / dub / balance).

import { readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

// --- грузим release.js как есть (pure, без импортов) ---
// Заменяем `export default` на `return` и исполняем — получаем тот же объект,
// что использует фронт, без дублирования логики.
function loadRelease(){
    let src = readFileSync(join(__dirname, '../src/interaction/torrents_modal/release.js'), 'utf8')
    src = src.replace(/export\s+default/, 'return')
    // на случай будущих import'ов в release.js — обрезаем их (сейчас их нет)
    src = src.replace(/^\s*import\s.*$/gm, '')
    return new Function(src)()
}

const Release = loadRelease()

const BASE = (process.env.BASE || 'http://localhost:8095/lc').replace(/\/+$/, '')
const PROFILE = {
    hdr:      process.env.PROFILE_HDR      || 'hdr10plus',
    voice:    process.env.PROFILE_VOICE    || 'dub',
    priority: process.env.PROFILE_PRIORITY || 'balance'
}
// Пауза между запросами против rate-limit Kinozal.
const DELAY_MS = parseInt(process.env.DELAY_MS || '3000', 10)
const sleep = ms => new Promise(r => setTimeout(r, ms))

// Дефолтный список — разные годы/HDR/жанры; легко расширить до 50+.
const DEFAULT_TITLES = [
    'Dune Part Two 2024', 'Oppenheimer 2023', 'The Batman 2022', 'Barbie 2023',
    'Avatar The Way of Water 2022', 'Top Gun Maverick 2022', 'Joker 2019',
    'Interstellar 2014', 'Inception 2010', 'The Matrix 1999', 'Blade Runner 2049 2017',
    'Dune 2021', 'Tenet 2020', 'Gladiator 2000', 'Mad Max Fury Road 2015',
    'Spider-Man No Way Home 2021', 'John Wick 4 2023', 'Furiosa 2024',
    'Poor Things 2023', 'The Whale 2022', 'Everything Everywhere All at Once 2022',
    'Sicario 2015', 'Arrival 2016', 'Parasite 2019', '1917 2019',
    'No Time to Die 2021', 'The Northman 2022', 'Nope 2022', 'Babylon 2022',
    'Killers of the Flower Moon 2023',
    // ещё ~20 до полусотни — разные годы/студии/жанры
    'Dune Part One 2021', 'The Green Knight 2021', 'Last Night in Soho 2021',
    'The French Dispatch 2021', 'Spencer 2021', 'House of Gucci 2021',
    'The Power of the Dog 2021', 'Belfast 2021', 'CODA 2021',
    'The Banshees of Inisherin 2022', 'Tar 2022', 'The Fabelmans 2022',
    'Elvis 2022', 'Bullet Train 2022', 'Black Panther Wakanda Forever 2022',
    'Avatar 2009', 'The Dark Knight 2008', 'Fight Club 1999',
    'Pulp Fiction 1994', 'The Shawshank Redemption 1994'
]

function parseArgs(){
    let a = process.argv.slice(2), out = { limit: 0, start: 0, titlesFile: '' }
    for(let i = 0; i < a.length; i++){
        if(a[i] === '--limit') out.limit = parseInt(a[++i], 10) || 0
        else if(a[i] === '--start') out.start = parseInt(a[++i], 10) || 0
        else if(a[i] === '--titles') out.titlesFile = a[++i]
    }
    return out
}

function getTitles(args){
    let list = DEFAULT_TITLES
    if(args.titlesFile){
        list = readFileSync(args.titlesFile, 'utf8').split('\n').map(s => s.trim()).filter(Boolean)
    }
    if(args.start) list = list.slice(args.start)
    return args.limit ? list.slice(0, args.limit) : list
}

async function search(query){
    let url = BASE + '/api/v1/search?query=' + encodeURIComponent(query) + '&type=search'
    let ctrl = new AbortController()
    let timer = setTimeout(() => ctrl.abort(), 45000)
    try{
        let r = await fetch(url, { signal: ctrl.signal })
        if(!r.ok) return { results: [], error: 'http_' + r.status }
        return await r.json()
    }catch(e){
        return { results: [], error: String(e && e.message || e) }
    }finally{
        clearTimeout(timer)
    }
}

// Год из запроса — для score-битрейта длительности нет, оставляем 0 (как у
// сериалов): сравниваем HDR/источник/озвучку/здоровье. Битрейт калибруем
// отдельно, когда подключим MediaInfo.
function attrsOf(r){
    let t = r.title || ''
    let pe = Release.parseSeasonEpisode(t)
    return {
        title:      t,
        seeders:    r.seeders || 0,
        size_gb:    +((r.size_bytes || 0) / (1024 ** 3)).toFixed(2),
        resolution: Release.resolution(t),
        hdr:        Release.hdrFlags(t),
        codec:      Release.codec(t),
        source:     Release.source(t),
        voices:     Release.voices(t),
        season:     pe.season,
        special:    Release.isSpecial(t),
        bitrate:    r.video_bitrate_kbps || 0,
        score:      +Release.score(t, {
            sizeBytes: r.size_bytes || 0, seeders: r.seeders || 0,
            videoBitrateKbps: r.video_bitrate_kbps || 0, profile: PROFILE
        }).toFixed(1)
    }
}

function pct(n, d){ return d ? Math.round(n / d * 100) + '%' : '—' }

async function main(){
    let args = parseArgs()
    let titles = getTitles(args)
    console.log(`Калибровка: ${titles.length} тайтлов (start=${args.start}), base=${BASE}, профиль=${JSON.stringify(PROFILE)}, пауза=${DELAY_MS}мс\n`)

    let report = [], totals = { results: 0, res: 0, hdr10p: 0, dv: 0, codec: 0, source: 0, voice: 0, dub: 0 }

    for(let i = 0; i < titles.length; i++){
        let q = titles[i]
        let resp = await search(q)
        let items = (resp.results || []).map(attrsOf)
        items.sort((a, b) => b.score - a.score)

        report.push({ query: q, error: resp.error || null, count: items.length, results: items })

        items.forEach(it => {
            totals.results++
            if(it.resolution) totals.res++
            if(it.hdr && it.hdr.hdr10plus) totals.hdr10p++
            if(it.hdr && it.hdr.dv) totals.dv++
            if(it.codec) totals.codec++
            if(it.source) totals.source++
            if(it.voices.length) totals.voice++
            if(it.voices.indexOf('dub') >= 0) totals.dub++
        })

        let top = items[0]
        console.log(`${(q + ' ').padEnd(42, '.')} ${String(items.length).padStart(3)} рез.` +
            (top ? `  ★ ${top.score}  ${top.resolution || '?'}${top.hdr && top.hdr.hdr10plus ? '/HDR10+' : ''}  ${top.size_gb}ГБ  ${top.seeders}S` : `  (${resp.error || 'пусто'})`))
        if(i < titles.length - 1 && DELAY_MS) await sleep(DELAY_MS)
    }

    let n = totals.results
    console.log(`\nИтого раздач: ${n}`)
    console.log(`Покрытие парсера: разрешение ${pct(totals.res, n)}, HDR10+ ${pct(totals.hdr10p, n)}, ` +
        `DV ${pct(totals.dv, n)}, кодек ${pct(totals.codec, n)}, источник ${pct(totals.source, n)}, ` +
        `озвучка ${pct(totals.voice, n)} (дубляж ${pct(totals.dub, n)})`)

    let outPath = join(__dirname, 'calibration-output.json')
    writeFileSync(outPath, JSON.stringify(report, null, 2))
    console.log(`\nПолный дамп: ${outPath}`)
}

main().catch(e => { console.error(e); process.exit(1) })
