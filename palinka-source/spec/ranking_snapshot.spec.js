// Snapshot-регресс ранжирования ★ на реальном корпусе (night/corpus.jsonl,
// ~740 тайтлов, разные трекеры/качества/озвучки). Прогоняет каждую запись
// через тот же тракт, что боевой поиск (filterMovies/filterSeries →
// topReleases) и пинит для каждого бакета его ключ + ★-релиз (Title).
//
// Цель — СТРАХОВКА для рефакторинга (фаза 4): любое НЕПРЕДНАМЕРЕННОЕ изменение
// выбора топ-1 всплывёт как дифф снапшота. Осознанные изменения ★ — обновить
// снапшот (`vitest -u`) и глазами сверить дифф. Это НЕ проверка «★ правильный»
// (это делает search-validate вживую), а «★ не поехал молча».
import Release from '../src/interaction/torrents_modal/release.js'
import {expect, suite, test} from 'vitest'
import {readFileSync, existsSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC = join(__dirname, '../src/interaction/torrents_modal')
const CORPUS = join(__dirname, '../tools/search-validate/night/corpus.jsonl')

// shared.js импортит Storage из движка (тянет jQuery) — грузим тем же способом,
// что anime_external_audio.spec.js: strip import/export + инъекция Release+стаб.
const PROFILE = {torr_profile_hdr: 'hdr10plus', torr_profile_voice: 'dub', torr_profile_priority: 'balance', torr_autoplay_quality: 'ask'}
const StorageStub = {field: (k) => PROFILE[k], cache: (n, m, e) => e, get: (k, d) => d, set: () => {}}
function loadShared() {
  const s = readFileSync(join(SRC, 'shared.js'), 'utf8')
    .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
  return new Function('Release', 'Storage', s)(Release, StorageStub)
}
const Shared = loadShared()

// Топ-N тайтлов корпуса, чтобы снапшот был обозримым и стабильным по времени
// прогона (полный корпус ~740 записей — снапшот на сотни КБ мало полезен).
const SAMPLE = 60

function loadCorpus() {
  if (!existsSync(CORPUS)) return []
  const lines = readFileSync(CORPUS, 'utf8').split('\n').filter(Boolean)
  const recs = []
  for (const line of lines) {
    try { recs.push(JSON.parse(line)) } catch { /* пропускаем битую строку */ }
  }
  return recs
}

// ★-релизы одной записи: для каждого бакета — {key, star, n}. Тракт зеркалит
// validate.mjs (боевой путь фронта).
function starsOf(rec) {
  const results = rec.results || []
  const titles = rec.titles && rec.titles.length ? rec.titles : [rec.label || '']
  const anim = !!rec.anim
  let buckets
  if (rec.type === 'movie') {
    const clean = Shared.filterMovies(results, {titles, year: rec.year || 0, runtime: rec.rt || 0, anim})
    buckets = Shared.topReleases(clean, 10)
  } else {
    const num = (rec.seasons && rec.seasons[0]) || 1
    const opts = {anim, jp: !!rec.jp, runtime: rec.rt || 0}
    let items = Shared.filterSeries(results, num, 0, titles, opts)
    if (!items.some((it) => (it.Seeders || 0) >= 10)) {
      const p = Shared.filterSeriesPacks(results, num, 0, titles, opts)
      p.forEach((x) => { x._pack = true })
      items = items.concat(p)
    }
    buckets = Shared.topReleases(items, 10)
  }
  return (buckets || []).map((b) => {
    const star = (b.items || []).find((x) => x._best)
    return {key: b.key, n: (b.items || []).length, star: star ? star.Title : null}
  })
}

suite('ranking snapshot (corpus)', () => {
  const corpus = loadCorpus()

  test('корпус доступен', () => {
    expect(corpus.length, 'night/corpus.jsonl пуст или отсутствует').toBeGreaterThan(0)
  })

  test('★-пики стабильны на выборке корпуса', () => {
    // Детерминированный отбор: первые SAMPLE записей с непустым results.
    const sample = corpus.filter((r) => (r.results || []).length > 0).slice(0, SAMPLE)
    const snap = sample.map((r) => ({
      label: r.label,
      type: r.type,
      stars: starsOf(r)
    }))
    expect(snap).toMatchSnapshot()
  })
})
