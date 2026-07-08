// Live end-to-end parity check (P3): one real search returns both raw `results`
// and the server-computed `ranked`. We recompute buckets locally with the REAL
// release.js + shared.js and assert they match the server's ranked (bucket order,
// item order by index, ★/pack flags). Proves the Go port matches the JS on LIVE
// tracker data, end-to-end through the HTTP contract.
//
// Movies:  node tools/rank-live-check.mjs "Дюна Часть вторая 2024"
// Series:  node tools/rank-live-check.mjs "Игра престолов" series 1 2011

import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC = join(__dirname, '../src/interaction/torrents_modal')
const BASE = process.env.BASE || 'http://localhost:8095/lc'

const PROFILE = { hdr: 'hdr10plus', voice: 'dub', priority: 'balance' }
const Release = (await import(join(SRC, 'release.js'))).default
function loadShared(){
    let src = readFileSync(join(SRC, 'shared.js'), 'utf8')
        .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    const Storage = { field: (k) => ({
        torr_profile_hdr: PROFILE.hdr, torr_profile_voice: PROFILE.voice,
        torr_profile_priority: PROFILE.priority, torr_autoplay_quality: 'ask',
    })[k], cache: (n, m, e) => e }
    return new Function('Release', 'Storage', src)(Release, Storage)
}
const Shared = loadShared()

const q          = process.argv[2] || 'Дюна Часть вторая 2024'
const kind       = process.argv[3] || 'movie'
const season     = parseInt(process.argv[4] || '1', 10)
const seasonYear = parseInt(process.argv[5] || '0', 10)
const jp         = process.argv[6] === 'jp'

let rank, type
if(kind === 'series'){
    type = 'tvsearch'
    rank = { kind: 'series', titles: [q], season, season_year: seasonYear, anim: jp, jp,
             abs_start: 0, abs_end: 0, runtime: 0, profile: PROFILE }
} else {
    type = 'search'
    const m = q.match(/\b(19|20)\d{2}\b/)
    const year = m ? parseInt(m[0], 10) : 0
    const name = q.replace(/\b(19|20)\d{2}\b/, '').trim()
    rank = { kind: 'movie', titles: [name], year, runtime: 0, anim: false, profile: PROFILE }
}

const url = `${BASE}/api/v1/search?query=${encodeURIComponent(q)}&type=${type}${jp ? '&anim=1' : ''}&rank=${encodeURIComponent(JSON.stringify(rank))}`
const resp = await (await fetch(url, { signal: AbortSignal.timeout(90000) })).json()
const results = (resp.results || []).map((e, i) => ({
    Title: e.title, Size: e.size_bytes, Seeders: parseInt(e.seeders) || 0,
    VideoBitrate: parseInt(e.video_bitrate_kbps) || 0, _i: i,
}))

// Local JS computation (same context as the frontend would use).
let jsBuckets
if(kind === 'series'){
    const opts = { anim: rank.anim, jp, absStart: 0, absEnd: 0, runtime: 0 }
    let items = Shared.filterSeries(results, season, seasonYear, [q], opts)
    if(!items.some(it => (it.Seeders || 0) >= 10)){
        const packs = Shared.filterSeriesPacks(results, season, seasonYear, [q], opts)
        packs.forEach(p => { p._pack = true })
        items = items.concat(packs)
    }
    jsBuckets = Shared.topReleases(items, 10)
} else {
    const filtered = Shared.filterMovies(results, { titles: rank.titles, year: rank.year, runtime: 0, anim: false, profile: PROFILE })
    jsBuckets = Shared.topReleases(filtered, 10)
}
const jsWire = jsBuckets.map(b => ({ key: b.key, items: b.items.map(it => ({ i: it._i, best: !!it._best, pack: !!it._pack })) }))

const srv = resp.ranked
const srvWire = srv ? srv.buckets.map(b => ({ key: b.key, items: b.items.map(it => ({ i: it.index, best: !!it.best, pack: !!it.pack })) })) : null

console.log(`query: ${q} (${kind}${kind === 'series' ? ' S' + season : ''})`)
console.log(`raw results: ${results.length}, server.ranked.found: ${srv ? srv.found : '—'}`)
console.log('server buckets:', JSON.stringify(srvWire))
console.log('js     buckets:', JSON.stringify(jsWire))
const match = JSON.stringify(srvWire) === JSON.stringify(jsWire)
console.log(match ? '\n✅ PARITY: server ranked == client JS on live data' : '\n❌ MISMATCH')
process.exit(match ? 0 : 1)
