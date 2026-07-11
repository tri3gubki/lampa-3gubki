// Пришпиленные КЕЙСЫ ранжирования из живых репортов владельца (2026-07-10):
// записи корпуса с меткой «(кейс …)» проверяются ЯВНЫМИ инвариантами, а не
// снапшотом (снапшот-спека пинит только первые 60 записей корпуса).
//
// Кейс «битрейт-асимметрии»: у Кинозала битрейт ИЗМЕРЕН (details.php), у
// mytracker — нет; +8 баллов на ровном месте + граница полосы отдавали ★
// менее сидовому Кинозалу («Prada 2»: 205s било 334s; «Майкл»: 35s било 326s).
// Инвариант: в 4khdr-бакете ★ у самого сидового РУССКОГО релиза RuTracker.
import Release from '../src/interaction/torrents_modal/release.js'
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {expect, suite, test} from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PROFILE = {torr_profile_hdr: 'hdr10plus', torr_profile_voice: 'dub', torr_profile_priority: 'balance', torr_autoplay_quality: 'ask'}
const StorageStub = {field: k => PROFILE[k], cache: (n, m, e) => e, get: (k, d) => d, set: () => {}}

function loadShared(){
    let s = readFileSync(join(ROOT, 'src/interaction/torrents_modal/shared.js'), 'utf8')
        .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    return new Function('Release', 'Storage', s)(Release, StorageStub)
}
const Shared = loadShared()

// Корпус — ЛОКАЛЬНЫЕ данные (night/ в .gitignore): на чистом клоне кейсов нет —
// спека тихо скипается (как и снапшот-корпус, живёт только на машине владельца).
function caseRecords(){
    let out = []
    let raw
    try{ raw = readFileSync(join(ROOT, 'tools/search-validate/night/corpus.jsonl'), 'utf8') }
    catch(e){ return out }
    for(const line of raw.split('\n')){
        if(!line.trim()) continue
        try{
            let rec = JSON.parse(line)
            if(rec.label && rec.label.includes('(кейс')) out.push(rec)
        }catch(e){}
    }
    return out
}

suite('кейсы корпуса: битрейт-асимметрия (Prada 2 / Майкл)', () => {
    const recs = caseRecords()

    test.skipIf(recs.length === 0)('кейс-записи присутствуют в корпусе', () => {
        expect(recs.length).toBeGreaterThanOrEqual(2)
    })

    for(const rec of recs){
        test(rec.label + ': ★ 4khdr — самый сидовый русский релиз рутрекера', () => {
            let clean = Shared.filterMovies(rec.results, {titles: rec.titles, year: rec.year, runtime: rec.rt})
            let buckets = Shared.bucketize(clean, 10)
            let b = buckets.find(x => x.key === '4khdr')
            expect(b, 'бакет 4khdr должен существовать').toBeTruthy()
            let star = b.items.find(x => x._best)
            expect(star).toBeTruthy()
            expect(star.Tracker).toBe('rutracker')
            // ★ — максимум сидеров среди русских 4khdr-одиночек (в пределах
            // полосы лидера сидеры решают; вне полосы — качество, но в этих
            // кейсах все кандидаты одного класса WEB-DL).
            let rusMax = Math.max(...b.items.filter(x => Release.hasRusAudio(x.Title)).map(x => x.Seeders || 0))
            expect(star.Seeders).toBe(rusMax)
        })
    }
})
