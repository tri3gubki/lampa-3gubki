// Разовая проверка ★ по трём скриншотам (Mummy 4KHDR/1080, Project Hail Mary).
// Гоняет живой поиск через PalinkaCore, прогоняет через те же filter/bucketize,
// печатает каждый бакет с пометкой ★ и ключевыми атрибутами.
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PROFILE = { hdr: 'hdr10plus', voice: 'dub', priority: 'balance' }

function loadRelease(){
    let src = readFileSync(join(__dirname, '../src/interaction/torrents_modal/release.js'), 'utf8')
    src = src.replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    return new Function(src)()
}
function loadShared(Release, profile){
    let src = readFileSync(join(__dirname, '../src/interaction/torrents_modal/shared.js'), 'utf8')
    src = src.replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    let Storage = { field: (k) => ({ torr_profile_hdr: profile.hdr, torr_profile_voice: profile.voice, torr_profile_priority: profile.priority })[k] }
    return new Function('Release', 'Storage', src)(Release, Storage)
}

const Release = loadRelease()
const Shared  = loadShared(Release, PROFILE)
const BASE = (process.env.BASE || 'http://localhost:8095/lc').replace(/\/+$/, '')
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function search(query){
    let url = BASE + '/api/v1/search?query=' + encodeURIComponent(query) + '&type=search'
    let ctrl = new AbortController(); let timer = setTimeout(() => ctrl.abort(), 45000)
    try{ let r = await fetch(url, { signal: ctrl.signal }); if(!r.ok) return { results: [] }; return await r.json() }
    catch(e){ return { results: [], error: String(e && e.message || e) } }
    finally{ clearTimeout(timer) }
}
function toItems(resp){
    return (resp.results || []).map(r => ({
        Title: r.title || '', Size: r.size_bytes || 0, Seeders: r.seeders || 0,
        Tracker: r.indexer || '', VideoBitrate: r.video_bitrate_kbps || 0, MagnetUri: r.magnet || ''
    }))
}
function queryOf(q){
    let m = q.match(/\b(19|20)\d{2}\b/); let year = m ? parseInt(m[0], 10) : 0
    let name = q.replace(/\b(19|20)\d{2}\b/, '').trim()
    return { titles: [name], year, runtime: 0, profile: PROFILE }
}
const gb = n => (n / (1024 ** 3)).toFixed(2) + 'ГБ'

const CASES = [
    'The Mummy 2017',
    'Мумия 2017',
    'Project Hail Mary 2026',
    'Проект Аве Мария 2026'
]

async function main(){
    for(let q of CASES){
        let resp = await search(q)
        let raw = toItems(resp)
        let filtered = Shared.filterMovies(raw, queryOf(q))
        let buckets = Shared.bucketize(filtered, 10)
        console.log('\n══════ ' + q + '  (raw=' + raw.length + ', filtered=' + filtered.length + (resp.error ? ', ERR=' + resp.error : '') + ') ══════')
        if(!buckets.length){ console.log('  (нет бакетов)'); await sleep(4000); continue }
        for(let b of buckets){
            console.log('  [' + b.key + '] ' + b.label + ' (' + b.items.length + ')')
            b.items.slice(0, 6).forEach(it => {
                let star = it._best ? '★' : ' '
                let v = Release.voices(it.Title).join('/') || '—'
                console.log('    ' + star + ' s=' + String(it.Seeders).padStart(5) +
                    ' sc=' + String(Math.round(it._score)).padStart(4) +
                    ' ' + Release.source(it.Title).padEnd(7) +
                    (Release.isHDR(it.Title) ? ' HDR' : '    ') +
                    ' ' + gb(it.Size).padStart(8) +
                    ' v=' + v.padEnd(12) +
                    ' | ' + it.Title.slice(0, 70))
            })
        }
        await sleep(4000)
    }
}
main()
