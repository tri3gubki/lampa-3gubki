// Выбор папки хранилища из интерфейса (Настройки → Хранилище → «Выбрать папку»):
// модал-навигатор ходит по GET /api/v1/fs/list, «Сохранить сюда» обязан
// (1) переключить режим на 'mounted' и записать путь, (2) запушить
// file_storage_path на бэк (storageSync), (3) перерисовать настройки.
// Back — на уровень выше, с экрана корней — назад в настройки.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))

// trackers.js тянет модули движка (Select/Settings/Controller/Noty) — грузим
// Function-обёрткой с моками, как в trackers_provision.spec.js.
function loadPicker(fs, storageSeed = {}){
    let store = new Map(Object.entries({ torrserver_url: 'http://test/lc', ...storageSeed }))
    let calls = []      // все fetchTO-вызовы (PATCH настроек ищем здесь)
    let shown = []      // каждый Select.show — очередной уровень навигатора
    let noty = []
    let toggled = []    // возвраты контроллера (Controller.toggle)
    let updated = { count: 0 }   // Settings.update после сохранения

    let fetchTO = (url, opts) => {
        calls.push({ url, opts })
        if(url.includes('/api/v1/fs/list')){
            let m = url.match(/[?&]path=([^&]*)/)
            let path = m ? decodeURIComponent(m[1]) : ''
            let data = fs[path]
            return Promise.resolve(data ? { ok: true, json: () => Promise.resolve(data) } : { ok: false })
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
    }

    let code = readFileSync(join(__dirname, '../src/interaction/trackers.js'), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/export default[\s\S]*$/m, 'return { openFolderPicker, loadFolder, showFolderModal };')
    let mod = new Function('Storage', 'Utils', 'SettingsApi', 'Platform', 'Params', 'fetchTO',
        'Select', 'Settings', 'Controller', 'Noty', code)(
        { field: (k) => store.has(k) ? store.get(k) : '', set: (k, v) => store.set(k, v) },
        { checkEmptyUrl: (u) => u, bytesToSize: (b) => b + ' B' },
        { addComponent(){}, addParam(){} },
        { is: () => false, macOS: () => false, desktop: () => false },
        { select(){}, listener: { follow(){} } },
        fetchTO,
        { show: (o) => shown.push(o) },
        { update: () => { updated.count++ } },
        { enabled: () => ({ name: 'settings_component' }), toggle: (n) => toggled.push(n) },
        { show: (t) => noty.push(t) })

    return { mod, calls, shown, noty, toggled, updated, store }
}

const flush = async () => { for(let i = 0; i < 10; i++) await Promise.resolve() }

const FS = {
    '': { path: '', parent: null, at_root: true, entries: [
        { name: '/downloads', path: '/downloads' },
        { name: '/mnt', path: '/mnt' }
    ] },
    '/mnt': { path: '/mnt', parent: null, at_root: false, writable: true,
        free_bytes: 500, total_bytes: 1000,
        entries: [{ name: 'hdd', path: '/mnt/hdd' }] },
    '/mnt/hdd': { path: '/mnt/hdd', parent: '/mnt', at_root: false, writable: false,
        free_bytes: 0, total_bytes: 0, entries: [] }
}

describe('выбор папки хранилища', () => {
    it('экран корней: список смонтированных областей, заход в папку кликом', async () => {
        let { mod, shown } = loadPicker(FS)
        mod.openFolderPicker()
        await flush()

        expect(shown.length).toBe(1)
        expect(shown[0].title).toBe('Выбор папки')
        expect(shown[0].items.map((i) => i.title)).toEqual(['/downloads', '/mnt'])

        shown[0].onSelect(shown[0].items[1])   // клик по /mnt
        await flush()
        expect(shown[1].title).toBe('/mnt')
    })

    it('папка с правом записи: первым пунктом «Сохранить сюда» со свободным местом', async () => {
        let { mod, shown } = loadPicker(FS)
        mod.loadFolder('/mnt', 'settings_component')
        await flush()

        let first = shown[0].items[0]
        expect(first.save).toBe(true)
        expect(first.title).toBe('Сохранить сюда')
        expect(first.subtitle).toContain('/mnt')
        expect(first.subtitle).toContain('500 B')
        expect(shown[0].items[1].title).toBe('hdd')
    })

    it('«Сохранить сюда»: режим mounted + путь + PATCH file_storage_path + перерисовка', async () => {
        let { mod, shown, calls, store, updated } = loadPicker(FS)
        mod.loadFolder('/mnt', 'settings_component')
        await flush()

        shown[0].onSelect(shown[0].items[0])
        await flush()

        expect(store.get('download_storage_mode')).toBe('mounted')
        expect(store.get('download_storage_path')).toBe('/mnt')
        let patch = calls.find((c) => c.opts && c.opts.method === 'PATCH')
        expect(JSON.parse(patch.opts.body).file_storage_path).toBe('/mnt')
        expect(updated.count).toBe(1)
    })

    it('папка без права записи: сохранить нельзя (ghost-пункт вместо кнопки)', async () => {
        let { mod, shown } = loadPicker(FS)
        mod.loadFolder('/mnt/hdd', 'settings_component')
        await flush()

        let first = shown[0].items[0]
        expect(first.save).toBeUndefined()
        expect(first.noenter).toBe(true)
    })

    it('Back: на уровень выше; с корней — назад в настройки', async () => {
        let { mod, shown, toggled } = loadPicker(FS)
        mod.loadFolder('/mnt/hdd', 'settings_component')
        await flush()

        shown[0].onBack()          // /mnt/hdd → родитель /mnt
        await flush()
        expect(shown[1].title).toBe('/mnt')

        shown[1].onBack()          // /mnt: parent=null → экран корней
        await flush()
        expect(shown[2].title).toBe('Выбор папки')

        shown[2].onBack()          // с корней — в настройки
        await flush()
        expect(toggled).toEqual(['settings_component'])
    })

    it('бэк недоступен: уведомление и возврат в настройки', async () => {
        let { mod, shown, noty, toggled } = loadPicker({})
        mod.loadFolder('/mnt', 'settings_component')
        await flush()

        expect(shown.length).toBe(0)
        expect(noty.length).toBe(1)
        expect(toggled).toEqual(['settings_component'])
    })
})
