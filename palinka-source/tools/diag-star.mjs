// Диагностика спорных ★: для заданного тайтла/сезона дампит бакет целиком с
// атрибутами (источник/HDR/озвучки/битрейт/перэп/сидеры/score), помечая ★ — чтобы
// человек решил, какой торрент должен быть топ-1. Гоняет РЕАЛЬНЫЙ release.js+shared.js.
//
//   node tools/diag-star.mjs "Игра престолов" series 1 57 0
//   node tools/diag-star.mjs "Атака титанов" series 4 24 1   (последний 1 = jp)

import Release from '../src/interaction/torrents_modal/release.js'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC = join(__dirname, '../src/interaction/torrents_modal')
const BASE = process.env.BASE || 'http://localhost:8095/lc'
const GB = 1073741824
const PROFILE = { hdr: 'hdr10plus', voice: 'dub', priority: 'balance' }

function loadShared(){
    let s = readFileSync(join(SRC, 'shared.js'), 'utf8')
        .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    return new Function('Release', 'Storage', s)(Release, { field: (k)=>({
        torr_profile_hdr: PROFILE.hdr, torr_profile_voice: PROFILE.voice,
        torr_profile_priority: PROFILE.priority, torr_autoplay_quality: 'ask' })[k], cache:(n,m,e)=>e })
}
const Shared = loadShared()

const [q, type='series', seasonStr='1', rtStr='0', jpStr='0', yearStr='0'] = process.argv.slice(2)
const season = parseInt(seasonStr,10), rt = parseInt(rtStr,10), jp = jpStr==='1', year = parseInt(yearStr,10)

async function search(){
    let u = `${BASE}/api/v1/search?query=${encodeURIComponent(q)}&type=${type==='movie'?'search':'tvsearch'}${jp?'&anim=1':''}`
    let d = await (await fetch(u,{signal:AbortSignal.timeout(90000)})).json()
    return (d.results||[]).map(e=>({Title:e.title,Tracker:e.indexer,Size:e.size_bytes,Seeders:parseInt(e.seeders)||0,VideoBitrate:parseInt(e.video_bitrate_kbps)||0}))
}

function epc(t){ let e=Release.parseSeasonEpisode(t).episode; return e?(e.to-e.from+1):0 }
function voiceStr(t){ let v=Release.voiceCounts(t); let o=[]; if(v.dub)o.push('ДБ×'+v.dub); if(v.multi)o.push('МНО×'+v.multi); if(v.avo)o.push('АВ×'+v.avo); return o.join(',')||'—' }
function hdrStr(t){ let h=Release.hdrFlags(t); let o=[]; if(h.hdr10plus)o.push('HDR10+'); if(h.hdr10)o.push('HDR10'); if(h.dv)o.push('DV'); if(h.hlg)o.push('HLG'); return o.join('+')||'—' }

const raw = await search()
let buckets
if(type==='movie'){
    buckets = Shared.topReleases(Shared.filterMovies(raw,{titles:[q.replace(/\b(19|20)\d{2}\b/,'').trim()],year,runtime:rt,anim:false,profile:PROFILE}),10)
} else {
    let opts={anim:jp,jp,absStart:jp?(season-1)*25+1:0,absEnd:jp?season*25:0,runtime:rt}
    let items=Shared.filterSeries(raw,season,year,[q],opts)
    if(!items.some(it=>(it.Seeders||0)>=10)){ let p=Shared.filterSeriesPacks(raw,season,year,[q],opts); p.forEach(x=>x._pack=true); items=items.concat(p) }
    buckets=Shared.topReleases(items,10)
}

console.log(`\n=== ${q}${type==='series'?' S'+season:''} — сырьё ${raw.length} ===`)
buckets.forEach(b=>{
    console.log(`\n[${b.label}] (${b.items.length})`)
    b.items.forEach(it=>{
        let ep=epc(it.Title), per=ep?(it.Size/ep/GB):0
        console.log(`  ${it._best?'★':' '} ${(it.Size/GB).toFixed(1)}ГБ ${it.Seeders}с | ${Release.source(it.Title)||'-'} ${hdrStr(it.Title)} | ${voiceStr(it.Title)} | бр=${it.VideoBitrate||'—'} эп=${ep||'-'} перэп=${per?per.toFixed(2)+'ГБ':'-'} score=${(it._score||0).toFixed(1)}${it._pack?' ПАК':''}`)
        console.log(`     ${it.Title.slice(0,120)}`)
    })
})
