// Регрессия AUDIT-2026-07-09 F1+F2 — state-machine Actions.qbitWatch:
//
// F1: ручной выбор из «Раздач» (opts.reuse === false) НЕ подменяется другим
//     торрентом той же карточки+сезона по мете — переиспользуется только
//     точный infohash. Авто-путь «Смотреть» (без opts) reuse по мете сохраняет
//     (защита от дублей повторного «Смотреть»).
// F2: Back в «Подготовке…» ДО резолва Qbittorrent.list() не должен оставлять
//     фантомный add и вечный 2с-поллинг.
//
// actions.js загружаем «diag-star way»: источник без import/export, зависимости
// внедряются стабами.
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {expect, suite, test, vi} from 'vitest'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../src/interaction/torrents_modal')

const HASH_OWN   = 'a'.repeat(40)
const HASH_OTHER = 'b'.repeat(40)

function makeEnv({torrents = [], metaByHash = {}} = {}){
    let env = {}
    env.cancelCb = null
    env.listResolve = null
    env.add   = vi.fn(() => Promise.resolve())
    env.files = vi.fn(() => Promise.resolve([{index: 0, name: 'movie.mkv', size: 5, progress: 1}]))
    let deps = {
        Lang:      {translate: k => k},
        Noty:      {show: () => {}},
        Loading:   {start: (cb) => { env.cancelCb = cb }, stop: () => {}, setText: () => {}},
        Qbittorrent: {
            configured: () => true,
            list: () => new Promise(res => { env.listResolve = () => res(torrents) }),
            add:  env.add,
            files: env.files,
            send: () => Promise.resolve()
        },
        Torserver: {url: () => 'http://x'},
        DownloadsMeta: {
            infohash: (item) => (item.MagnetUri.match(/btih:([0-9a-f]{40})/i) || [])[1] || '',
            set: () => {},
            get: (h) => metaByHash[String(h).toLowerCase()] || null
        },
        DownloadsPending: {add: () => {}, remove: () => {}},
        fetchTO: () => Promise.resolve({ok: false})
    }
    let s = readFileSync(join(SRC, 'actions.js'), 'utf8')
        .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    env.Actions = new Function(...Object.keys(deps), s)(...Object.values(deps))
    return env
}

const ITEM = {Title: 'Movie 2024', MagnetUri: 'magnet:?xt=urn:btih:' + HASH_OWN}
const META = {id: 42, season: 2}
const tick = () => new Promise(r => setTimeout(r, 0))

suite('qbitWatch: reuse (F1)', () => {
    test('авто-путь: переиспользует торрент той же карточки+сезона по мете', async () => {
        let env = makeEnv({
            torrents:   [{hash: HASH_OTHER}],
            metaByHash: {[HASH_OTHER]: {id: 42, season: 2}}
        })
        let tracked = null
        env.Actions.qbitWatch(ITEM, META, () => {}, () => {}, (h, added) => { tracked = {h, added} })
        env.listResolve(); await tick(); await tick()

        expect(env.add).not.toHaveBeenCalled()
        expect(tracked).toEqual({h: HASH_OTHER, added: false})
    })

    test('ручной выбор (reuse:false): чужой торрент карточки НЕ подхватывается — add своего', async () => {
        let env = makeEnv({
            torrents:   [{hash: HASH_OTHER}],
            metaByHash: {[HASH_OTHER]: {id: 42, season: 2}}
        })
        let tracked = null
        env.Actions.qbitWatch(ITEM, META, () => {}, () => {}, (h, added) => { tracked = {h, added} }, {reuse: false})
        env.listResolve(); await tick(); await tick()

        expect(env.add).toHaveBeenCalledTimes(1)
        expect(tracked).toEqual({h: HASH_OWN, added: true})
    })

    test('ручной выбор: точный infohash по-прежнему переиспользуется (без дубля)', async () => {
        let env = makeEnv({torrents: [{hash: HASH_OWN}]})
        let tracked = null
        env.Actions.qbitWatch(ITEM, META, () => {}, () => {}, (h, added) => { tracked = {h, added} }, {reuse: false})
        env.listResolve(); await tick(); await tick()

        expect(env.add).not.toHaveBeenCalled()
        expect(tracked).toEqual({h: HASH_OWN, added: false})
    })
})

suite('qbitWatch: отмена до резолва list() (F2)', () => {
    test('Back в «Подготовке…» до list → ни add, ни поллинга', async () => {
        let env = makeEnv({torrents: []})
        let ready = vi.fn(), fail = vi.fn()
        env.Actions.qbitWatch(ITEM, META, ready, fail)

        env.cancelCb()          // Back до того, как qBit-список дотянулся
        env.listResolve(); await tick(); await tick()

        expect(env.add).not.toHaveBeenCalled()     // фантомная раздача не добавлена
        expect(env.files).not.toHaveBeenCalled()   // поллинг не запущен
        expect(ready).not.toHaveBeenCalled()
        expect(fail).not.toHaveBeenCalled()        // finish(null) — тихая отмена
    })
})
