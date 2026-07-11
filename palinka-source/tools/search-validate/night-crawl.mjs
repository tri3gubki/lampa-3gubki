// night-crawl.mjs — НОЧНОЙ вежливый сбор корпуса живых раздач с ОБОИХ трекеров
// + лайв-скан аномалий ★. Единственная часть, которая трогает трекеры.
//
// Идея: дорого (трекеры) собираем раз → «замораживаем» сырьё в corpus.jsonl →
// потом ранжируем/тюним ОФФЛАЙН по файлу, без нагрузки на трекеры (night-tune.mjs).
//
// Вежливость: пауза 15-20с со «вздохом» между запросами; при ошибках источника —
// экспон. откат; общий ночной лимит запросов; резюм по corpus.jsonl (не дёргаем
// уже собранное). Мерж по альт-названиям мирроит приложение (primary → при 0 raw
// следующее имя), поэтому на большинстве тайтлов = 1 запрос.
//
// Запуск:  node tools/search-validate/night-crawl.mjs
//   ENV: TARGET (600), TRACKER_CAP (2000 запросов), DELAY_MIN/DELAY_MAX (15000/20000)

import Release from '../../src/interaction/torrents_modal/release.js'
import { readFileSync, appendFileSync, existsSync, writeFileSync, mkdirSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC  = join(__dirname, '../../src/interaction/torrents_modal')
const OUT  = join(__dirname, 'night')
if(!existsSync(OUT)) mkdirSync(OUT, { recursive: true })
const CORPUS = join(OUT, 'corpus.jsonl')   // замороженное сырьё: 1 строка = 1 тайтл
const ANOM   = join(OUT, 'anomalies.jsonl')// лайв-аномалии ★ (первый проход)
const LOG    = join(OUT, 'crawl.log')

const BASE = process.env.BASE || 'http://localhost:8095/lc'
const TARGET = parseInt(process.env.TARGET || '600', 10)
const TRACKER_CAP = parseInt(process.env.TRACKER_CAP || '2000', 10)
const DELAY_MIN = parseInt(process.env.DELAY_MIN || '15000', 10)
const DELAY_MAX = parseInt(process.env.DELAY_MAX || '20000', 10)

// TMDB v3 api_key из ../../../.env (PALINKACORE_TMDB_API_KEY)
const KEY = (() => {
  const env = readFileSync(join(__dirname, '../../../.env'), 'utf8')
  const m = env.match(/^PALINKACORE_TMDB_API_KEY=(.+)$/m)
  if(!m) throw new Error('нет PALINKACORE_TMDB_API_KEY в .env')
  return m[1].trim()
})()

const sleep = ms => new Promise(r => setTimeout(r, ms))
const jitter = () => DELAY_MIN + Math.floor(Math.random() * (DELAY_MAX - DELAY_MIN))
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ')
function log(s){ const line = `[${now()}] ${s}`; console.log(line); try { appendFileSync(LOG, line + '\n') } catch {} }

// ---- настоящий shared.js (фильтры/бакеты/★), как на ТВ ----
function loadShared(){
  let s = readFileSync(join(SRC, 'shared.js'), 'utf8')
    .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
  return new Function('Release', 'Storage', s)(Release, { field: () => '', cache: (n, m, e) => e })
}
const Shared = loadShared()
const GB = 1073741824
const TIER = { remux: 25, bluray: 22, webdl: 18, hdrip: 10, webrip: 8, hdtv: 5, dvd: 2 }
const st = t => TIER[Release.source(t)] || 12
function perEp(it){ let e = Release.parseSeasonEpisode(it.Title).episode; let c = e ? (e.to - e.from + 1) : 0; return c > 0 ? it.Size / c : it.Size }

// ---- инварианты ★ (без оракула: правила, которым обязан удовлетворять топ-1) ----
function checkBuckets(label, bk, dominCmp, ctx){
  let anomalies = []
  bk.forEach(b => {
    const list = b.items, star = list.find(x => x._best)
    const ext = list.find(x => Release.isExternalAudio(x.Title))
    if(ext) anomalies.push({ t: 'rus-ext', label, q: b.key, msg: 'RUS(ext) просочился' })
    if(!star){ anomalies.push({ t: 'no-star', label, q: b.key, msg: 'НЕТ ★' }); return }
    if((star.Seeders || 0) < 1 && list.some(x => (x.Seeders || 0) >= 1))
      anomalies.push({ t: 'dead-star', label, q: b.key, msg: '★ мёртвый при живых' })
    if(star._pack && list.some(x => !x._pack))
      anomalies.push({ t: 'pack-star', label, q: b.key, msg: '★ ПАК при одиночном' })
    const val = dominCmp === 'perEp' ? perEp : (x => x.Size)
    const dom = list.find(x => x !== star && (!x._pack === !star._pack) && val(x) > val(star) * 1.2 && (x.Seeders || 0) >= (star.Seeders || 0) && st(x.Title) >= st(star.Title))
    if(dom) anomalies.push({ t: 'dominated', label, q: b.key,
      msg: `★ ${(star.Size/GB).toFixed(1)}ГБ/${star.Seeders}с доминируется ${(dom.Size/GB).toFixed(1)}ГБ/${dom.Seeders}с` })
  })
  return anomalies
}

// ---- TMDB ----
async function tmdb(path, params = {}){
  const qs = new URLSearchParams({ api_key: KEY, language: 'ru-RU', ...params }).toString()
  const r = await fetch(`https://api.themoviedb.org/3${path}?${qs}`, { signal: AbortSignal.timeout(20000) })
  if(!r.ok) throw new Error('tmdb ' + r.status)
  return r.json()
}

// Список-источник: разнообразие (поп/тренд/топ + аниме + иностранное), фильмы+сериалы.
async function buildWorklist(){
  const seen = new Set(), list = []
  const add = (it, type) => {
    if(!it || !it.id || seen.has(type + it.id)) return
    seen.add(type + it.id); list.push({ id: it.id, type })
  }
  const pages = Array.from({ length: parseInt(process.env.PAGES || '3', 10) }, (_, i) => i + 1)
  for(const p of pages){
    try {
      for(const it of (await tmdb('/movie/popular',   { page: p })).results || []) add(it, 'movie')
      for(const it of (await tmdb('/movie/top_rated', { page: p })).results || []) add(it, 'movie')
      for(const it of (await tmdb('/trending/movie/week', { page: p })).results || []) add(it, 'movie')
      for(const it of (await tmdb('/tv/popular',    { page: p })).results || []) add(it, 'tv')
      for(const it of (await tmdb('/tv/top_rated',  { page: p })).results || []) add(it, 'tv')
      for(const it of (await tmdb('/trending/tv/week', { page: p })).results || []) add(it, 'tv')
      // discover: мейнстрим без adult/обскура (иначе ja-popularity тащит JAV-мусор)
      const disc = { sort_by: 'popularity.desc', include_adult: 'false', 'vote_count.gte': '50' }
      // аниме (жанр 16) фильмы+сериалы
      for(const it of (await tmdb('/discover/movie', { page: p, with_genres: 16, ...disc })).results || []) add(it, 'movie')
      for(const it of (await tmdb('/discover/tv',    { page: p, with_genres: 16, ...disc })).results || []) add(it, 'tv')
      // иностранное (имя на трекере часто ≠ TMDB)
      for(const lang of ['ko', 'ja', 'fr', 'es']){
        for(const it of (await tmdb('/discover/movie', { page: p, with_original_language: lang, ...disc })).results || []) add(it, 'movie')
      }
      await sleep(150)
    } catch(e){ log('worklist page ' + p + ' err ' + e) }
  }
  // перемешать, чтобы сорта трекеров не били подряд по одному типу
  for(let i = list.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]] }
  return list.slice(0, TARGET)
}

// Кандидаты для поиска — мирроит movie.js/series.js searchCandidates.
function buildCandidates(detail, alts){
  const out = [], push = s => { s = (s || '').trim(); if(s && !out.includes(s)) out.push(s) }
  const isCyr = s => /[Ѐ-ӿ]/.test(s)
  const isLat = s => /[A-Za-z]/.test(s)
  const loc = detail.title || detail.name
  const orig = detail.original_title || detail.original_name
  push(loc)
  const ru = alts.filter(isCyr), lat = alts.filter(a => !isCyr(a) && isLat(a))
  ru.forEach(push); push(orig); lat.forEach(push)
  return out.filter(s => isCyr(s) || isLat(s)).slice(0, 5)
}

// Поиск на ОБОИХ трекерах через бэк. Возвращает сырьё + здоровье источников.
async function search(query, type, anim){
  const u = `${BASE}/api/v1/search?query=${encodeURIComponent(query)}&type=${type === 'movie' ? 'search' : 'tvsearch'}` + (anim ? '&anim=1' : '')
  const r = await fetch(u, { signal: AbortSignal.timeout(90000) })
  const d = await r.json()
  const results = (d.results || []).map(e => ({
    Title: e.title, Tracker: e.indexer, Size: e.size_bytes,
    Seeders: parseInt(e.seeders) || 0, Peers: parseInt(e.leechers) || 0,
    VideoBitrate: parseInt(e.video_bitrate_kbps) || 0, Magnet: e.magnet
  }))
  const sources = {}
  for(const s of d.sources || []) sources[s.id] = { n: s.results_count, err: s.error || null }
  return { results, sources }
}

const dedup = arr => { const seen = {}, out = []; for(const it of arr){ const k = it.Magnet || (it.Title + '|' + it.Size); if(seen[k]) continue; seen[k] = 1; out.push(it) } return out }

// ---- состояние трекеров (вежливый откат) ----
const health = { kinozal: { fails: 0 }, rutracker: { fails: 0 } }
let backoff = 0   // доп. сон (мс) при проблемах
function noteHealth(sources){
  for(const id of ['kinozal', 'rutracker']){
    const s = sources[id]
    if(!s){ continue }
    if(s.err){ health[id].fails++; } else { health[id].fails = 0 }
  }
  const maxFails = Math.max(health.kinozal.fails, health.rutracker.fails)
  // экспоненциальный откат: 0→0, 1→+15с, 2→+45с, 3+→+120с (бережём трекеры)
  backoff = maxFails === 0 ? 0 : Math.min(120000, 15000 * (2 ** (maxFails - 1)))
  if(maxFails >= 1) log(`⚠ трекер ошибается (kz=${health.kinozal.fails} rt=${health.rutracker.fails}) → откат +${backoff/1000}с`)
}

// Поиск с ДОБОРОМ обоих трекеров: rutracker «мигает» (520/timeout под нагрузкой),
// данные при этом есть — повторяем запрос (до 3 попыток, растущая пауза), пока оба
// не ответят без ошибки или не исчерпаем попытки. Объединяем сырьё всех попыток.
let searches = 0
async function searchBoth(query, type, anim){
  let merged = [], got = { kinozal: false, jacred: false }, srcAll = {}
  for(let attempt = 0; attempt < 3; attempt++){
    if(searches >= TRACKER_CAP) break
    let res
    try { res = await search(query, type, anim) }
    catch(e){ searches++; log(`  search "${query.slice(0,30)}" попытка${attempt} err ${e}`); await sleep(jitter() + Math.min(120000, 20000 * (attempt + 1))); continue }
    searches++
    merged = dedup(merged.concat(res.results))
    for(const id of ['kinozal', 'jacred']){ const s = res.sources[id]; if(s){ srcAll[id] = s; if(!s.err) got[id] = true } }
    noteHealth(res.sources)
    if(got.kinozal && got.jacred){ await sleep(jitter() + backoff); break }
    if(attempt < 2){ log(`  добор источника: kz=${got.kinozal} jr=${got.jacred} → повтор "${query.slice(0,30)}"`); await sleep(jitter() + backoff + 12000 * (attempt + 1)) }
    else await sleep(jitter() + backoff)
  }
  return { results: merged, got, srcAll }
}

async function main(){
  log(`=== СТАРТ ночного сбора: TARGET=${TARGET} CAP=${TRACKER_CAP} темп=${DELAY_MIN/1000}-${DELAY_MAX/1000}с ===`)
  // резюм: что уже собрано
  const done = new Set()
  if(existsSync(CORPUS)) for(const l of readFileSync(CORPUS, 'utf8').trim().split('\n')){ try { const o = JSON.parse(l); done.add(o.type + o.id) } catch {} }
  log(`уже в корпусе: ${done.size} тайтлов (пропущу)`)

  const work = await buildWorklist()
  log(`worklist: ${work.length} тайтлов из TMDB`)
  let collected = 0, anomCount = 0, covKz = 0, covRt = 0

  for(const w of work){
    if(done.has(w.type + w.id)) continue
    if(searches >= TRACKER_CAP){ log(`достигнут ночной лимит запросов (${TRACKER_CAP}) — стоп`); break }

    // метаданные TMDB
    let detail, alts = []
    try {
      detail = await tmdb(`/${w.type}/${w.id}`)
      const at = await tmdb(`/${w.type}/${w.id}/alternative_titles`)
      alts = ((at.titles || at.results) || []).map(x => x.title).filter(Boolean)
    } catch(e){ log(`tmdb ${w.type}/${w.id} err ${e}`); continue }

    const anim = (detail.genres || []).some(g => g.id === 16) || detail.original_language === 'ja'
    const jp = detail.original_language === 'ja'
    const year = parseInt((detail.release_date || detail.first_air_date || '').slice(0, 4)) || 0
    const rt = (detail.runtime || (Array.isArray(detail.episode_run_time) && detail.episode_run_time[0]) || 0)
    const cands = buildCandidates(detail, alts)
    const titlesForFilter = [detail.title, detail.name, detail.original_title, detail.original_name, ...alts].filter(Boolean)
    const label = (detail.title || detail.name) + (year ? ' ' + year : '')

    // МЕРЖ как в приложении: primary → при 0 raw следующий кандидат, копим пул.
    // Каждый запрос — с добором обоих трекеров (searchBoth).
    let pool = [], usedQ = [], cov = { kinozal: false, rutracker: false }
    for(let i = 0; i < cands.length; i++){
      if(searches >= TRACKER_CAP) break
      const r = await searchBoth(cands[i], w.type, anim)
      usedQ.push({ q: cands[i], n: r.results.length, src: r.srcAll, got: r.got })
      pool = pool.concat(r.results)
      if(r.got.kinozal) cov.kinozal = true
      if(r.got.rutracker) cov.rutracker = true
      if(r.results.length) break   // мерж стартует только при 0 (как в app)
    }
    pool = dedup(pool)
    if(cov.kinozal) covKz++
    if(cov.rutracker) covRt++

    // серии ПО СЕЗОНАМ (TMDB) — чтобы night-scan ранжировал сериалы как ТВ
    // (seasonEpisodes влияет на полноту/маркировку паков, иначе расходится с app).
    let seasonEps = null
    if(w.type === 'tv' && Array.isArray(detail.seasons)){
      seasonEps = {}
      for(const s of detail.seasons){ if(s && s.season_number > 0) seasonEps[s.season_number] = s.episode_count || 0 }
    }

    // заморозка сырья
    const rec = { id: w.id, type: w.type, label, year, rt, anim, jp,
      titles: titlesForFilter, candidates: cands, usedQ, cov,
      seasons: w.type === 'tv' ? Math.min(detail.number_of_seasons || 1, 8) : 0,
      seasonEps,
      results: pool, ts: now() }
    appendFileSync(CORPUS, JSON.stringify(rec) + '\n')
    collected++; done.add(w.type + w.id)

    // первичный лайв-скан аномалий ★
    let anoms = []
    if(pool.length){
      if(w.type === 'movie'){
        const clean = Shared.filterMovies(pool, { titles: titlesForFilter, year, runtime: rt, anim })
        const bk = Shared.topReleases(clean, 10)
        if(bk.length) anoms = checkBuckets(label, bk, 'size')
      } else {
        for(let num = 1; num <= rec.seasons; num++){
          let opts = { anim, jp, runtime: rt }
          if(jp){ opts.absStart = (num - 1) * 25 + 1; opts.absEnd = num * 25 }
          let items = Shared.filterSeries(pool, num, 0, titlesForFilter, opts)
          if(!items.some(it => (it.Seeders || 0) >= 10)){ let p = Shared.filterSeriesPacks(pool, num, 0, titlesForFilter, opts); p.forEach(x => x._pack = true); items = items.concat(p) }
          const bk = Shared.topReleases(items, 10)
          if(bk.length) anoms.push(...checkBuckets(`${label} S${num}`, bk, 'perEp'))
        }
      }
    }
    if(anoms.length){ for(const a of anoms) appendFileSync(ANOM, JSON.stringify({ ...a, id: w.id, type: w.type }) + '\n'); anomCount += anoms.length }

    if(collected % 10 === 0) log(`прогресс: собрано ${collected}, запросов ${searches}, покрытие kz=${covKz}/rt=${covRt}, раздач у тайтла ${pool.length}, аномалий всего ${anomCount}`)
  }

  log(`=== ГОТОВО: собрано ${collected} тайтлов, запросов ${searches}, аномалий ${anomCount} ===`)
  log(`покрытие трекеров: kinozal ${covKz}/${collected} (${(100*covKz/(collected||1)).toFixed(0)}%), rutracker ${covRt}/${collected} (${(100*covRt/(collected||1)).toFixed(0)}%)`)
}
main().catch(e => log('FATAL ' + (e && e.stack || e)))
