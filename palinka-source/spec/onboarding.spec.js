// Мастер первого запуска: показывается когда сервер говорит «не пройден»
// (onboarding_done !== true) И приложение готово; каждый шаг пропускаем;
// завершение (в т.ч. «Пропустить» на приветствии) обязано записать флаг на
// сервер — иначе мастер будет приставать при каждом запуске.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

function loadWizard(serverSettings, storageSeed = {}){
    let store = new Map(Object.entries({ torrserver_url: 'http://test/lc', ...storageSeed }))
    let calls = []
    let shown = []   // Select.show — шаги мастера
    let inputs = []  // Input.edit — вводы логина/ключей
    let noty = []
    let toggled = []
    let fetchTO = (url, opts) => {
        calls.push({ url, opts })
        if(!opts || !opts.method) return Promise.resolve({ ok: true, json: () => Promise.resolve(serverSettings) })
        return Promise.resolve({ ok: true })
    }
    let code = readFileSync(join(__dirname, '../src/interaction/trackers.js'), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/export default[\s\S]*$/m, 'return { hydrate, maybeOnboarding, startOnboarding };')
    let mod = new Function('Storage', 'Utils', 'SettingsApi', 'Platform', 'Params', 'fetchTO',
        'Select', 'Settings', 'Controller', 'Noty', 'Input', code)(
        { field: (k) => store.has(k) ? store.get(k) : '', set: (k, v) => store.set(k, v) },
        { checkEmptyUrl: (u) => u },
        { addComponent(){}, addParam(){} },
        { is: () => false, macOS: () => false, desktop: () => false },
        { select(){}, listener: { follow(){} } },
        fetchTO,
        { show: (o) => shown.push(o) },
        { update(){} },
        { enabled: () => ({ name: 'content' }), toggle: (n) => toggled.push(n) },
        { show: (t) => noty.push(t) },
        { edit: (params, call) => inputs.push({ params, call }) })
    return { mod, calls, store, shown, inputs, noty, toggled }
}

const flush = async () => { for(let i = 0; i < 10; i++) await Promise.resolve() }

const patches = (calls) => calls.filter((c) => c.opts && c.opts.method === 'PATCH')
    .map((c) => JSON.parse(c.opts.body))

const start = (w) => { w.mod.maybeOnboarding(); w.mod.startOnboarding() }

describe('мастер первого запуска', () => {
    it('без сигнала с сервера не запускается (повторный вызов — тоже)', async () => {
        let w = loadWizard({ onboarding_done: true })
        w.mod.startOnboarding()   // pending не взводили
        expect(w.shown.length).toBe(0)
    })

    it('«Пропустить» на приветствии — флаг onboarding_done уходит на сервер', async () => {
        let w = loadWizard({})
        start(w)
        expect(w.shown[0].title).toBe('Добро пожаловать в PALINKA')
        w.shown[0].onSelect(w.shown[0].items[1])   // Пропустить
        await flush()
        expect(patches(w.calls)).toEqual([{ onboarding_done: true }])
        expect(w.toggled).toEqual(['content'])     // фокус вернулся приложению
    })

    it('полный проход с пропусками: папка по умолчанию → без Кинозала → Готово', async () => {
        let w = loadWizard({})
        start(w)
        w.shown[0].onSelect(w.shown[0].items[0])   // Настроить за минуту
        expect(w.shown[1].title).toBe('Куда сохранять загрузки?')
        w.shown[1].onSelect(w.shown[1].items[1])   // По умолчанию
        expect(w.shown[2].title).toContain('Кинозал')
        w.shown[2].onSelect(w.shown[2].items[1])   // Пропустить
        expect(w.shown[3].title).toContain('Рейтинги')
        w.shown[3].onSelect(w.shown[3].items[2])   // Готово
        await flush()
        expect(patches(w.calls)).toEqual([{ onboarding_done: true }])
    })

    it('шаг Кинозала: два ввода → тумблер ВКЛ + креды ушли на сервер', async () => {
        let w = loadWizard({})
        start(w)
        w.shown[0].onSelect(w.shown[0].items[0])
        w.shown[1].onSelect(w.shown[1].items[1])
        w.shown[2].onSelect(w.shown[2].items[0])   // Включить и ввести логин
        expect(w.inputs.length).toBe(1)
        w.inputs[0].call('user1')                  // логин
        expect(w.inputs.length).toBe(2)
        w.inputs[1].call('pw1')                    // пароль
        await flush()
        expect(w.store.get('kinozal_enabled')).toBe(true)
        let kz = patches(w.calls).map((p) => p.search_sources).filter(Boolean)[0]
            .find((s) => s.id === 'kinozal')
        expect(kz).toEqual({ id: 'kinozal', type: 'cardigann', enabled: true, username: 'user1', password: 'pw1' })
        expect(w.shown[3].title).toContain('Рейтинги')   // мастер пошёл дальше
    })

    it('шаг ключей: ввод OMDb уходит точечным PATCH, шаг показывается снова', async () => {
        let w = loadWizard({})
        start(w)
        w.shown[0].onSelect(w.shown[0].items[0])
        w.shown[1].onSelect(w.shown[1].items[1])
        w.shown[2].onSelect(w.shown[2].items[1])
        w.shown[3].onSelect(w.shown[3].items[0])   // Ключ OMDb
        w.inputs[0].call('omdb-key-1')
        await flush()
        expect(patches(w.calls)).toContainEqual({ omdb_api_key: 'omdb-key-1' })
        expect(w.shown[4].title).toContain('Рейтинги')   // вернулись к списку ключей
    })

    it('hydrate: onboarding_done c сервера → мастер не взводится', async () => {
        let w = loadWizard({ onboarding_done: true, search_sources: [] })
        w.mod.hydrate()
        await flush()
        w.mod.startOnboarding()
        expect(w.shown.length).toBe(0)
    })
})
