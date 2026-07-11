// Провижининг источников поиска (гейт чистой установки 2026-07-07):
// sync() зовётся только по onChange настроек, поэтому свежая инсталляция
// без вмешательства hydrate() искала бы в пустоте (search_sources: null).
// hydrate обязан: (1) на первом запуске сам запушить mytracker-дефолт;
// (2) мигрировать старый адрес host.docker.internal → mytracker:9118,
// не теряя креды kinozal; (3) не трогать сервер, когда всё уже настроено.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

const DEFAULT_URL = 'http://mytracker:9118'
const LEGACY_URL = 'http://host.docker.internal:9118'

// trackers.js тянет Storage/SettingsApi движка — грузим Function-обёрткой,
// как в соседних спеках, с моками вместо движка.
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
        { select(){} },
        fetchTO)
    return { mod, calls, store }
}

const flush = async () => { for(let i = 0; i < 10; i++) await Promise.resolve() }

const patches = (calls) => calls.filter((c) => c.opts && c.opts.method === 'PATCH')
    .map((c) => JSON.parse(c.opts.body))

describe('hydrate: провижининг search_sources', () => {
    it('чистая установка (источников нет) → пушит mytracker-дефолт', async () => {
        let { mod, calls } = loadTrackers({ search_sources: null })
        mod.hydrate()
        await flush()
        let p = patches(calls)
        expect(p.length).toBe(1)
        expect(p[0].search_sources).toEqual([
            { id: 'mytracker', type: 'jacred', enabled: true, url: DEFAULT_URL, api_key: '' }
        ])
    })

    it('миграция старого адреса → новый дефолт, kinozal-креды не теряются', async () => {
        let { mod, calls } = loadTrackers({ search_sources: [
            { id: 'kinozal', type: 'cardigann', enabled: true, username: 'user1', password: '********' },
            { id: 'mytracker', type: 'jacred', enabled: true, url: LEGACY_URL, api_key: '' }
        ] })
        mod.hydrate()
        await flush()
        let p = patches(calls)
        expect(p.length).toBe(1)
        let src = p[0].search_sources
        expect(src.find((x) => x.id === 'mytracker').url).toBe(DEFAULT_URL)
        // маску '********' бэк восстановит сам (preserveRedactedKeys)
        expect(src.find((x) => x.id === 'kinozal')).toMatchObject({ username: 'user1', password: '********' })
    })

    it('адрес нативный: осевший кастомный адрес перезаписывается дефолтом', async () => {
        let { mod, calls } = loadTrackers({ search_sources: [
            { id: 'mytracker', type: 'jacred', enabled: true, url: 'http://192.168.1.50:9118', api_key: '' }
        ] })
        mod.hydrate()
        await flush()
        // Адрес больше не редактируется — любой не-дефолтный чинится провижинингом.
        let p = patches(calls)
        expect(p.length).toBe(1)
        expect(p[0].search_sources.find((x) => x.id === 'mytracker').url).toBe(DEFAULT_URL)
    })

    it('нативный адрес уже стоит → сервер не трогаем', async () => {
        let { mod, calls } = loadTrackers({ search_sources: [
            { id: 'mytracker', type: 'jacred', enabled: true, url: DEFAULT_URL, api_key: '' }
        ] })
        mod.hydrate()
        await flush()
        expect(patches(calls).length).toBe(0)
    })
})
