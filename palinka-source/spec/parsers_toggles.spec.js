// Тумблеры «Парсеров» (Настройки → Парсеры): вкл/выкл трекеров мапится на
// флаг enabled источников бэка. Критично: ВЫКЛЮЧЕННЫЙ Кинозал остаётся в
// списке с кредами (PATCH заменяет массив целиком — пропадёт запись, пропадёт
// и сохранённый логин), а hydrate тянет состояния тумблеров с сервера.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

const DEFAULT_URL = 'http://mytracker:9118'

function loadTrackers(serverSettings, storageSeed = {}){
    let store = new Map(Object.entries({ torrserver_url: 'http://test/lc', ...storageSeed }))
    let calls = []
    let fetchTO = (url, opts) => {
        calls.push({ url, opts })
        if(!opts || !opts.method) return Promise.resolve({ ok: true, json: () => Promise.resolve(serverSettings) })
        return Promise.resolve({ ok: true })
    }
    let code = readFileSync(join(__dirname, '../src/interaction/trackers.js'), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/export default[\s\S]*$/m, 'return { hydrate, sync };')
    let mod = new Function('Storage', 'Utils', 'SettingsApi', 'Platform', 'Params', 'fetchTO', code)(
        { field: (k) => store.has(k) ? store.get(k) : '', set: (k, v) => store.set(k, v) },
        { checkEmptyUrl: (u) => u },
        { addComponent(){}, addParam(){} },
        { is: () => false, macOS: () => false, desktop: () => false },
        { select(){}, listener: { follow(){} } },
        fetchTO)
    return { mod, calls, store }
}

const flush = async () => { for(let i = 0; i < 10; i++) await Promise.resolve() }

const patches = (calls) => calls.filter((c) => c.opts && c.opts.method === 'PATCH')
    .map((c) => JSON.parse(c.opts.body))

describe('тумблеры парсеров', () => {
    it('Кинозал ВКЛ с кредами → источник enabled:true', async () => {
        let { mod, calls } = loadTrackers({}, {
            kinozal_enabled: true, kinozal_username: 'u1', kinozal_password: 'p1'
        })
        mod.sync()
        await flush()
        let kz = patches(calls)[0].search_sources.find((s) => s.id === 'kinozal')
        expect(kz.enabled).toBe(true)
        expect(kz.username).toBe('u1')
    })

    it('Кинозал ВЫКЛ — запись остаётся с кредами (enabled:false), логин не теряется', async () => {
        let { mod, calls } = loadTrackers({}, {
            kinozal_enabled: false, kinozal_username: 'u1', kinozal_password: 'p1'
        })
        mod.sync()
        await flush()
        let kz = patches(calls)[0].search_sources.find((s) => s.id === 'kinozal')
        expect(kz.enabled).toBe(false)
        expect(kz.username).toBe('u1')
        expect(kz.password).toBe('p1')
    })

    it('Кинозал ВЫКЛ и кредов нет → записи нет (как раньше)', async () => {
        let { mod, calls } = loadTrackers({})
        mod.sync()
        await flush()
        expect(patches(calls)[0].search_sources.find((s) => s.id === 'kinozal')).toBeUndefined()
    })

    it('Рутрекер ВЫКЛ → mytracker enabled:false, но запись и адрес на месте', async () => {
        let { mod, calls } = loadTrackers({}, { mytracker_enabled: false })
        mod.sync()
        await flush()
        let mt = patches(calls)[0].search_sources.find((s) => s.id === 'mytracker')
        expect(mt.enabled).toBe(false)
        expect(mt.url).toBe(DEFAULT_URL)
    })

    it('Рутрекер по умолчанию ВКЛ (тумблер не трогали)', async () => {
        let { mod, calls } = loadTrackers({})
        mod.sync()
        await flush()
        expect(patches(calls)[0].search_sources.find((s) => s.id === 'mytracker').enabled).toBe(true)
    })

    it('hydrate тянет состояния тумблеров с сервера (enabled:false → выкл)', async () => {
        let { mod, store } = loadTrackers({ search_sources: [
            { id: 'kinozal', type: 'cardigann', enabled: false, username: 'u1', password: '********' },
            { id: 'mytracker', type: 'jacred', enabled: false, url: DEFAULT_URL, api_key: '' }
        ], onboarding_done: true })
        mod.hydrate()
        await flush()
        expect(store.get('kinozal_enabled')).toBe(false)
        expect(store.get('mytracker_enabled')).toBe(false)
        expect(store.get('kinozal_username')).toBe('u1')
    })
})
