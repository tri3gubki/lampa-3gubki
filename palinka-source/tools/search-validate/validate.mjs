// Ежедневная валидация выбора ★ (топ-1) по свежей выборке сериалов/фильмов/аниме.
//
// Прогоняет реальные запросы к PalinkaCore через РЕАЛЬНЫЙ release.js + shared.js
// (те же фильтры/score/бакеты, что на ТВ), проверяет инварианты ★ на КАЖДОМ
// качестве (4khdr/4k/1080/720/sd) и НАКАПЛИВАЕТ результаты в db.jsonl —
// регрессионный корпус + материал для улучшения принципа отбора топ-1.
//
// Запуск:  node tools/search-validate/validate.mjs config.json
//   ENV: BASE (дефолт http://localhost:8095/lc), DELAY_MS (дефолт 4000)
// config.json — массив { q, type:"series"|"movie", jp?, anim?, rt?, seasons?:[..] }
//   (агент генерирует СВЕЖИЙ config каждый день; см. memory: «ежедневная валидация»)

import Release from '../../src/interaction/torrents_modal/release.js'
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join, resolve } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC = join(__dirname, '../../src/interaction/torrents_modal')
const BASE = process.env.BASE || 'http://localhost:8095/lc'
const DELAY = parseInt(process.env.DELAY_MS || '4000', 10)
const DB = join(__dirname, 'db.jsonl')

function loadShared(){
  let s = readFileSync(join(SRC, 'shared.js'), 'utf8')
    .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
  return new Function('Release', 'Storage', s)(Release, { field: () => '', cache: (n, m, e) => e })
}
const Shared = loadShared()
const sleep = ms => new Promise(r => setTimeout(r, ms))
const GB = 1073741824
const TIER = { remux: 25, bluray: 22, webdl: 18, hdrip: 10, webrip: 8, hdtv: 5, dvd: 2 }
const st = t => TIER[Release.source(t)] || 12
function perEp(it){ let e = Release.parseSeasonEpisode(it.Title).episode; let c = e ? (e.to - e.from + 1) : 0; return c > 0 ? it.Size / c : it.Size }

async function search(q, type, anim){
  let u = `${BASE}/api/v1/search?query=${encodeURIComponent(q)}&type=${type === 'movie' ? 'search' : 'tvsearch'}` + (anim ? '&anim=1' : '')
  let r = await fetch(u, { signal: AbortSignal.timeout(90000) })
  let d = await r.json()
  return (d.results || []).map(e => ({ Title: e.title, Tracker: e.indexer, Size: e.size_bytes, Seeders: parseInt(e.seeders) || 0, Peers: parseInt(e.leechers) || 0, VideoBitrate: parseInt(e.video_bitrate_kbps) || 0, TorStatus: parseInt(e.tor_status) || 0 }))
}

// Проверки ★ в одном наборе бакетов. dominCmp: 'perEp' (сериал) | 'size' (фильм).
function checkBuckets(label, bk, dominCmp, anim){
  let anomalies = [], stars = 0
  bk.forEach(b => {
    const list = b.items, star = list.find(x => x._best)
    stars++
    // RUS(ext) легален для АНИМЕ с 2026-07-01 (c9d2331): внешняя озвучка
    // играется через серверную HLS-склейку. Для не-аниме ext по-прежнему
    // аномалия (фильтр там не ослаблялся).
    const ext = list.find(x => Release.isExternalAudio(x.Title))
    if(ext && !anim) anomalies.push(`${label} [${b.key}]: RUS(ext) просочился`)
    if(!star){ anomalies.push(`${label} [${b.key}]: НЕТ ★`); return }
    if((star.Seeders || 0) < 1 && list.some(x => (x.Seeders || 0) >= 1)) anomalies.push(`${label} [${b.key}]: ★ мёртвый при живых`)
    if(star._pack && list.some(x => !x._pack)) anomalies.push(`${label} [${b.key}]: ★ ПАК при одиночном`)
    const val = dominCmp === 'perEp' ? perEp : (x => x.Size)
    const dom = list.find(x => x !== star && (!x._pack === !star._pack) && val(x) > val(star) * 1.2 && (x.Seeders || 0) >= (star.Seeders || 0) && st(x.Title) >= st(star.Title))
    if(dom) anomalies.push(`${label} [${b.key}]: ★ ${(star.Size/GB).toFixed(1)}ГБ/${star.Seeders}с доминируется ${(dom.Size/GB).toFixed(1)}ГБ/${dom.Seeders}с`)
  })
  return { anomalies, stars }
}

async function main(){
  const cfgPath = resolve(process.argv[2] || join(__dirname, 'config.json'))
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  let allAnom = [], checks = 0, units = 0, empties = []

  for(const s of cfg){
    let results
    try { results = await search(s.q, s.type, s.anim) }
    catch(e){ empties.push(`${s.q}: ERR ${String(e).slice(0,40)}`); await sleep(DELAY); continue }
    if(!results.length){ empties.push(`${s.q}: 0 раздач`); await sleep(DELAY); continue }
    const titles = [s.q]
    if(s.type === 'movie'){
      const clean = Shared.filterMovies(results, { titles, year: 0, runtime: s.rt || 0, anim: !!s.anim })
      const bk = Shared.topReleases(clean, 10)
      if(!bk.length){ empties.push(`${s.q} (фильм): 0 после фильтра`); await sleep(DELAY); continue }
      const r = checkBuckets(`${s.q}`, bk, 'size', !!s.anim); allAnom.push(...r.anomalies); checks += r.stars; units++
    } else {
      for(const num of (s.seasons || [1])){
        let opts = { anim: !!s.anim, jp: !!s.jp, runtime: s.rt || 0 }
        if(s.jp){ opts.absStart = (num - 1) * 25 + 1; opts.absEnd = num * 25 }   // груб. абс (без TMDB)
        let items = Shared.filterSeries(results, num, 0, titles, opts)
        if(!items.some(it => (it.Seeders || 0) >= 10)){ let p = Shared.filterSeriesPacks(results, num, 0, titles, opts); p.forEach(x => x._pack = true); items = items.concat(p) }
        const bk = Shared.topReleases(items, 10)
        if(!bk.length){ empties.push(`${s.q} S${num}: 0 после фильтра`); continue }
        const r = checkBuckets(`${s.q} S${num}`, bk, 'perEp', !!s.anim); allAnom.push(...r.anomalies); checks += r.stars; units++
      }
    }
    process.stdout.write('.')
    await sleep(DELAY)
  }

  // Запись в накопительную базу + отчёт
  const rec = { date: stamp, titles: cfg.length, units, checks, anomalies: allAnom.length, empties: empties.length, anomalyList: allAnom, emptyList: empties }
  appendFileSync(DB, JSON.stringify(rec) + '\n')
  console.log(`\n\n=== ВАЛИДАЦИЯ ${stamp} ===`)
  console.log(`Тайтлов: ${cfg.length} | юнитов (сезон/фильм): ${units} | проверок ★: ${checks}`)
  console.log(`Аномалий: ${allAnom.length} | пустых: ${empties.length}`)
  allAnom.forEach(a => console.log('  ✗ ' + a))
  if(empties.length) console.log('  (пусто: ' + empties.slice(0, 8).join(' | ') + (empties.length > 8 ? ' …' : '') + ')')

  // Накопленные ПАТТЕРНЫ (по всем прогонам) — материал для улучшения ★
  if(existsSync(DB)){
    const runs = readFileSync(DB, 'utf8').trim().split('\n').map(l => JSON.parse(l))
    const cat = a => a.includes('доминируется') ? 'домин (★ хуже большего/сидового)'
      : a.includes('ПАК') ? 'пак-★' : a.includes('мёртвый') ? 'мёртвый-★'
      : a.includes('RUS(ext)') ? 'rus-ext' : a.includes('НЕТ ★') ? 'нет-★' : 'прочее'
    const counts = {}
    runs.forEach(r => (r.anomalyList || []).forEach(a => counts[cat(a)] = (counts[cat(a)] || 0) + 1))
    console.log(`\n=== НАКОПЛЕНО за ${runs.length} прогонов (db.jsonl) ===`)
    Object.entries(counts).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(`  ${v}× ${k}`))
    if(!Object.keys(counts).length) console.log('  (аномалий не накоплено — ★ стабилен)')
  }
}
main()
