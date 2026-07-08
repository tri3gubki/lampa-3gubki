// API-ключи OMDb/Trakt из настроек (Настройки → Рейтинги и подборки):
// hydrate обязан подтянуть значения с сервера в поля (приходит маска
// '********' — реальный ключ не покидает сервер), keySync — отправить
// введённый ключ точечным PATCH; маску назад не шлём (round-trip),
// пустая строка легальна (стирает ключ на сервере).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

const MASK = '********'

function loadKeys(serverSettings, storageSeed = {}){
    let store = new Map(Object.entries({ torrserver_url: 'http://test/lc', ...storageSeed }))
    let calls = []
    let fetchTO = (url, opts) => {
        calls.push({ url, opts })
        if(!opts || !opts.method) return Promise.resolve({ ok: true, json: () => Promise.resolve(serverSettings) })
        return Promise.resolve({ ok: true })
    }
    let code = readFileSync(join(__dirname, '../src/interaction/trackers.js'), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/export default[\s\S]*$/m, 'return { hydrate, keySync };')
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

describe('API-ключи OMDb/Trakt в настройках', () => {
    it('hydrate тянет маскированные ключи с сервера в поля', async () => {
        let { mod, store } = loadKeys({ omdb_api_key: MASK, trakt_client_id: MASK })
        mod.hydrate()
        await flush()
        expect(store.get('omdb_api_key')).toBe(MASK)
        expect(store.get('trakt_client_id')).toBe(MASK)
    })

    it('введённый ключ уходит точечным PATCH', async () => {
        let { mod, calls } = loadKeys({}, { omdb_api_key: ' new-key ' })
        mod.keySync('omdb_api_key')
        await flush()
        let p = patches(calls)
        expect(p).toEqual([{ omdb_api_key: 'new-key' }])   // trim + только это поле
    })

    it('маску назад не шлём (round-trip не трогает реальный ключ)', async () => {
        let { mod, calls } = loadKeys({}, { trakt_client_id: MASK })
        mod.keySync('trakt_client_id')
        await flush()
        expect(patches(calls)).toEqual([])
    })

    it('пустая строка легальна — стирает ключ на сервере', async () => {
        let { mod, calls } = loadKeys({}, { omdb_api_key: '' })
        mod.keySync('omdb_api_key')
        await flush()
        expect(patches(calls)).toEqual([{ omdb_api_key: '' }])
    })
})
