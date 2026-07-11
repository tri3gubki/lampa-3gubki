// night-scan.mjs — ОФФЛАЙН разбор замороженного корпуса (night/corpus.jsonl).
// Переранжирует каждый тайтл настоящим release.js/shared.js и выводит аномалии ★
// с КОНКРЕТНЫМИ уликами (★ vs конкурент: размер/сидеры/источник), чтобы отличить
// реальные промахи от артефактов грубого офлайн-матчинга сезонов.
//
// Знобы можно переопределить (для A/B тюнинга) через ENV KNOBS='{"QUALITY_TIE":7}'
// — патчатся прямо в исходнике перед eval (в памяти, файлы НЕ меняются).
//
// Запуск:  node tools/search-validate/night-scan.mjs [--examples N] [--type movie|series]

import { readFileSync, existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC = join(__dirname, '../../src/interaction/torrents_modal')
const CORPUS = join(__dirname, 'night/corpus.jsonl')
const GB = 1073741824

const argN = (() => { const i = process.argv.indexOf('--examples'); return i >= 0 ? parseInt(process.argv[i + 1]) : 6 })()
const argType = (() => { const i = process.argv.indexOf('--type'); return i >= 0 ? process.argv[i + 1] : null })()
const KNOBS = process.env.KNOBS ? JSON.parse(process.env.KNOBS) : null

// Патч числовых знобов в исходнике (в памяти). Каждый зноб — точный фрагмент→замена.
function patch(src, knobs){
  if(!knobs) return src
  const rules = {
    QUALITY_TIE: [/QUALITY_TIE\s*=\s*\d+/, v => `QUALITY_TIE = ${v}`],
    HDR:         [/profile\.hdr !== 'sdr' && isHDR\(title\)\) s \+= \d+/, v => `profile.hdr !== 'sdr' && isHDR(title)) s += ${v}`],
    floorRemux:  [/s === 'remux' \? \d+ :/, v => `s === 'remux' ? ${v} :`],
    floorBluray: [/\(s === 'bluray' \? \d+ : 0\)/, v => `(s === 'bluray' ? ${v} : 0)`],
    hMulBal:     [/priority === 'quality' \? 2 : 4\)/, v => `priority === 'quality' ? 2 : ${v})`],
    hCapBal:     [/priority === 'quality' \? 14 : 22\)/, v => `priority === 'quality' ? 14 : ${v})`],
  }
  for(const k in knobs){ const r = rules[k]; if(r) src = src.replace(r[0], r[1](knobs[k])) }
  return src
}

const Release = await (async () => {
  let s = readFileSync(join(SRC, 'release.js'), 'utf8')
  s = patch(s, KNOBS)
  const url = 'data:text/javascript,' + encodeURIComponent(s)
  return (await import(url)).default
})()
function loadShared(){
  let s = readFileSync(join(SRC, 'shared.js'), 'utf8')
    .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
  s = patch(s, KNOBS)
  return new Function('Release', 'Storage', s)(Release, { field: () => '', cache: (n, m, e) => e })
}
const Shared = loadShared()

const TIER = { remux: 25, bluray: 22, webdl: 18, hdrip: 10, webrip: 8, hdtv: 5, dvd: 2 }
const st = t => TIER[Release.source(t)] || 12
const perEp = it => { let e = Release.parseSeasonEpisode(it.Title).episode; let c = e ? (e.to - e.from + 1) : 0; return c > 0 ? it.Size / c : it.Size }
const fmt = it => `${(it.Size/GB).toFixed(1)}ГБ/${it.Seeders}с/${Release.source(it.Title)}/${Release.resolution(it.Title)||'?'} «${(it.Title||'').slice(0,64)}»`

// Тяжёлый источник под порогом сидеров (правило владельца heavyFloor: remux<30 /
// bluray<20 НЕ может быть авто-★). Такой «проигрыш» ★ — задуман, не аномалия.
function heavyGated(it){
  const s = Release.source(it.Title), n = it.Seeders || 0
  return (s === 'remux' && n < 30) || (s === 'bluray' && n < 20)
}

// Инварианты ★ + сбор улик (releases) для глаз.
function checkBuckets(label, bk, dominCmp, type){
  let out = []
  bk.forEach(b => {
    const list = b.items, star = list.find(x => x._best)
    const ext = list.find(x => Release.isExternalAudio(x.Title))
    if(ext) out.push({ t: 'rus-ext', type, label, q: b.key, star, other: ext })
    if(!star){ out.push({ t: 'no-star', type, label, q: b.key }); return }
    if((star.Seeders || 0) < 1 && list.some(x => (x.Seeders || 0) >= 1))
      out.push({ t: 'dead-star', type, label, q: b.key, star, other: list.find(x => (x.Seeders||0) >= 1) })
    if(star._pack && list.some(x => !x._pack)){
      const single = list.find(x => !x._pack)
      out.push({ t: 'pack-star', type, label, q: b.key, star, other: single, gatedSingle: heavyGated(single) })
    }
    const val = dominCmp === 'perEp' ? perEp : (x => x.Size)
    // «доминируется» = есть конкурент того же класса, БОЛЬШЕ (×1.2), не меньше сидеров,
    // не хуже источник — и при этом НЕ отброшен правилом heavyFloor (иначе так задумано).
    const dom = list.find(x => x !== star && (!x._pack === !star._pack) && val(x) > val(star) * 1.2 && (x.Seeders || 0) >= (star.Seeders || 0) && st(x.Title) >= st(star.Title) && !heavyGated(x))
    if(dom) out.push({ t: 'dominated', type, label, q: b.key, star, other: dom })
  })
  return out
}

function rankTitle(o){
  let anoms = []
  if(!o.results.length) return anoms
  if(o.type === 'movie'){
    const clean = Shared.filterMovies(o.results, { titles: o.titles, year: o.year, runtime: o.rt, anim: o.anim })
    const bk = Shared.topReleases(clean, 10)
    if(bk.length) anoms = checkBuckets(o.label, bk, 'size', 'movie')
  } else {
    for(let num = 1; num <= (o.seasons || 1); num++){
      let opts = { anim: o.anim, jp: o.jp, runtime: o.rt, seasonEpisodes: (o.seasonEps && o.seasonEps[num]) || 0 }
      if(o.jp){ opts.absStart = (num - 1) * 25 + 1; opts.absEnd = num * 25 }
      let items = Shared.filterSeries(o.results, num, 0, o.titles, opts)
      // Паки вынесены в отдельную вкладку «Пак сезонов» (W28) — в сезоне их больше нет.
      const bk = Shared.topReleases(items, 10)
      if(bk.length) anoms.push(...checkBuckets(`${o.label} S${num}`, bk, 'perEp', 'series'))
    }
  }
  return anoms
}

// Снимок ВСЕХ ★ по бакетам (для регресс-диффа до/после правки): стабильная подпись
// «тайтл|сезон|качество → ★ размер/сидеры/источник». Изменения = либо фиксы, либо
// регрессии.
function picksOf(o){
  let lines = []
  const emit = (lbl, bk) => bk.forEach(b => { const s = b.items.find(x => x._best); if(s) lines.push(`${lbl} [${b.key}] :: ${(s.Size/GB).toFixed(1)}ГБ/${s.Seeders}с/${Release.source(s.Title)}${s._pack?'/PACK':''} «${(s.Title||'').slice(0,50)}»`) })
  if(!o.results.length) return lines
  if(o.type === 'movie'){
    const bk = Shared.topReleases(Shared.filterMovies(o.results, { titles: o.titles, year: o.year, runtime: o.rt, anim: o.anim }), 10)
    emit(o.label, bk)
  } else {
    for(let num = 1; num <= (o.seasons || 1); num++){
      let opts = { anim: o.anim, jp: o.jp, runtime: o.rt, seasonEpisodes: (o.seasonEps && o.seasonEps[num]) || 0 }
      if(o.jp){ opts.absStart = (num - 1) * 25 + 1; opts.absEnd = num * 25 }
      let items = Shared.filterSeries(o.results, num, 0, o.titles, opts)
      // Паки вынесены в отдельную вкладку «Пак сезонов» (W28) — в сезоне их больше нет.
      emit(`${o.label} S${num}`, Shared.topReleases(items, 10))
    }
  }
  return lines
}

function main(){
  if(!existsSync(CORPUS)){ console.error('нет corpus.jsonl'); process.exit(1) }
  const corpus = readFileSync(CORPUS, 'utf8').trim().split('\n').map(l => JSON.parse(l))

  if(process.argv.includes('--picks')){
    let lines = []
    for(const o of corpus){ if(argType && o.type !== argType) continue; lines.push(...picksOf(o)) }
    lines.sort()
    process.stdout.write(lines.join('\n') + '\n')
    return
  }

  let all = [], units = 0, withRel = 0
  for(const o of corpus){
    if(argType && o.type !== argType) continue
    if(o.results.length) withRel++
    all.push(...rankTitle(o))
  }
  // сводка по типам × movie/series
  const by = {}
  for(const a of all){ const k = a.t + ':' + a.type; by[k] = (by[k] || 0) + 1 }
  console.log(`\n=== РАЗБОР КОРПУСА: ${corpus.length} тайтлов (${withRel} с раздачами)${KNOBS ? ' | KNOBS=' + JSON.stringify(KNOBS) : ''} ===`)
  console.log(`Аномалий: ${all.length}`)
  const order = ['dominated', 'pack-star', 'dead-star', 'rus-ext', 'no-star']
  for(const t of order){
    const mv = by[t + ':movie'] || 0, tv = by[t + ':series'] || 0
    if(mv + tv) console.log(`  ${String(mv + tv).padStart(3)}  ${t}   (фильмы ${mv}, сериалы ${tv})`)
  }

  // примеры с уликами
  for(const t of order){
    const ex = all.filter(a => a.t === t && a.star && a.other)
    if(!ex.length) continue
    console.log(`\n--- ${t}: примеры (${ex.length}) ---`)
    for(const a of ex.slice(0, argN)){
      console.log(`  [${a.type[0]}] ${a.label} [${a.q}]`)
      console.log(`     ★    ${fmt(a.star)}`)
      console.log(`     ▲ vs ${fmt(a.other)}`)
    }
    if(ex.length > argN) console.log(`     … ещё ${ex.length - argN}`)
  }
  return all.length
}
main()
