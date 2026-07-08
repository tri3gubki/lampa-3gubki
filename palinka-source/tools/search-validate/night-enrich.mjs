// night-enrich.mjs — дозаписывает в night/corpus.jsonl поле seasonEps (серии по
// сезонам из TMDB) для tv-тайтлов, у которых его нет. Только TMDB, БЕЗ трекеров —
// чинит точность сериального ранжирования в night-scan (seasonEpisodes как в app).
//
// Запуск:  node tools/search-validate/night-enrich.mjs

import { readFileSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const CORPUS = join(__dirname, 'night/corpus.jsonl')
const KEY = (() => {
  const env = readFileSync(join(__dirname, '../../../.env'), 'utf8')
  const m = env.match(/^PALINKACORE_TMDB_API_KEY=(.+)$/m)
  if(!m) throw new Error('нет PALINKACORE_TMDB_API_KEY в .env')
  return m[1].trim()
})()
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function tmdbSeasons(id){
  const r = await fetch(`https://api.themoviedb.org/3/tv/${id}?api_key=${KEY}&language=ru-RU`, { signal: AbortSignal.timeout(20000) })
  if(!r.ok) throw new Error('tmdb ' + r.status)
  const d = await r.json()
  const map = {}
  for(const s of d.seasons || []){ if(s && s.season_number > 0) map[s.season_number] = s.episode_count || 0 }
  return map
}

async function main(){
  const lines = readFileSync(CORPUS, 'utf8').trim().split('\n')
  let done = 0, skip = 0, fail = 0
  for(let i = 0; i < lines.length; i++){
    let o
    try { o = JSON.parse(lines[i]) } catch { continue }
    if(o.type !== 'tv' || o.seasonEps){ skip++; continue }
    try {
      o.seasonEps = await tmdbSeasons(o.id)
      lines[i] = JSON.stringify(o)
      done++
      if(done % 20 === 0) process.stdout.write(`.${done}`)
      await sleep(120)
    } catch(e){ fail++; o.seasonEps = {}; lines[i] = JSON.stringify(o) }
  }
  writeFileSync(CORPUS, lines.join('\n') + '\n')
  console.log(`\nобогащено: ${done} сериалов, пропущено: ${skip}, ошибок TMDB: ${fail}`)
}
main()
