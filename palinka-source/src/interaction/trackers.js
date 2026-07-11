import Storage from '../core/storage/storage'
import Utils from '../utils/utils'
import SettingsApi from './settings/api'
import Platform from '../core/platform'
import Params from './settings/params'
import fetchTO from '../utils/fetch_to'
import Select from './select'
import Settings from './settings/settings'
import Controller from '../core/controller'
import Noty from './noty'
import Input from './settings/input'

// Promise.race-таймаут (AbortController отсутствует на старом WebKit).


// Coalesce concurrent hydrate() calls в один запрос. Без этого app.js
// + первое открытие настроек могут стартовать два почти-одновременных
// GET /settings и оба перезаписать Storage кредами с сервера.
let hydrated = false

/**
 * Секция настроек «Трекеры»: пользователь вводит логин/пароль приватного
 * трекера, а мы пушим их в PalinkaCore (search_sources) — адрес/ключи задавать
 * не нужно, всё остальное работает из коробки через единый origin /lc.
 *
 * Креды НЕ хранятся в коде. Локально лежат в Storage (как у TorrServer-логина),
 * на сервер уходят через PATCH /api/v1/settings (бэкенд их маскирует при чтении).
 */

// Магнит — символ трекеров/раздач, в том же линейном стиле, что остальные
// иконки настроек (stroke white, width 2).
const ICON = `<svg width="37" height="37" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M5 4V11a7 7 0 0 0 14 0V4" stroke="white" stroke-width="2" stroke-linecap="round"/>
    <path d="M5 4h4v7" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M19 4h-4v7" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

const PLAY_ICON = `<svg width="37" height="37" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <circle cx="12" cy="12" r="9" stroke="white" stroke-width="2"/>
    <path d="M10 8.5L16 12L10 15.5V8.5Z" fill="white"/>
</svg>`

const DISK_ICON = `<svg width="37" height="37" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <rect x="3" y="4" width="18" height="7" rx="1.5" stroke="white" stroke-width="2"/>
    <rect x="3" y="13" width="18" height="7" rx="1.5" stroke="white" stroke-width="2"/>
    <circle cx="7" cy="7.5" r="1" fill="white"/>
    <circle cx="7" cy="16.5" r="1" fill="white"/>
</svg>`

const STAR_ICON = `<svg width="37" height="37" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M12 3.5L14.6 8.9L20.5 9.7L16.2 13.8L17.3 19.6L12 16.8L6.7 19.6L7.8 13.8L3.5 9.7L9.4 8.9L12 3.5Z" stroke="white" stroke-width="2" stroke-linejoin="round"/>
</svg>`

// Маска секретов с сервера (GET /settings отдаёт её вместо реальных ключей;
// PATCH с маской бэк игнорирует — реальное значение не затирается).
const SECRET_MASK = '********'

// Путь хранилища «по умолчанию» = том контейнера /downloads (всегда примонтирован,
// Dockerfile VOLUME). «Смонтированный диск» = произвольный путь, который юзер сам
// монтирует в docker-compose. Бэк (FileStoragePath) меняет хранилище на лету:
// закрывает piececompletion, mkdir нового пути, реконфигурирует клиент+загрузчик.
const DEFAULT_DOWNLOAD_PATH = '/downloads'

// Нативный адрес mytracker: сервис mytracker в том же docker-compose,
// PalinkaCore ходит к нему по имени сервиса внутри сети стека. Неизменяемый —
// в UI не редактируется; любой осевший на сервере другой адрес (старый
// host.docker.internal или кастом) hydrate перезапишет этим при провижининге.
const MYTRACKER_DEFAULT_URL = 'http://mytracker:9118'

/**
 * Базовый адрес PalinkaCore (единый origin /lc, тот же что у стрима).
 */
function base(){
    return Utils.checkEmptyUrl(Storage.field('torrserver_url') || '').replace(/\/+$/, '')
}

/**
 * Подтянуть креды с сервера в локальные поля (на старте). Иначе на новом
 * устройстве поля пустые, хотя на сервере креды есть — и правка логина с
 * пустым паролем затёрла бы серверный. Логин приходит реальный, пароль —
 * маской '********' (бэкенд при сохранении заменит её на настоящий —
 * preserveRedactedKeys). localStorage у каждого браузера свой, поэтому сервер
 * — источник правды.
 */
function hydrate(){
    if(hydrated) return
    let b = base()
    if(!b){ hydrated = true; return }

    // Flag set ПЕРЕД fetch — coalesce concurrent calls (см. memo выше).
    hydrated = true

    fetchTO(b + '/api/v1/settings', undefined, 8000).then((r) => r.ok ? r.json() : null).then((s) => {
        if(!s) return
        let list = Array.isArray(s.search_sources) ? s.search_sources : []
        let pull = (id) => {
            let src = list.find((x) => x.id === id)
            if(!src) return
            if(src.username != null) Storage.set(id + '_username', src.username)
            if(src.password != null) Storage.set(id + '_password', src.password)
            // Тумблер «Парсеров» = флаг enabled источника на сервере.
            Storage.set(id + '_enabled', src.enabled !== false)
        }
        pull('kinozal')
        // mytracker — локальная база RuTracker (jacred-протокол). Адрес
        // хранится на сервере; тянем в поле, чтобы sync его не потерял.
        // Старый дефолт (host.docker.internal) не сохраняем как явное
        // значение — сбрасываем в пусто и тут же перепрошиваем сервер
        // новым дефолтом (одноразовая самомиграция).
        let mt = list.find((x) => x.id === 'mytracker')
        if(mt) Storage.set('mytracker_enabled', mt.enabled !== false)
        // Первый запуск (бэк ещё без источников — sync зовётся только по
        // onChange настроек, свежая установка искала бы в пустоте) ИЛИ на
        // сервере осел НЕ нативный адрес (старый дефолт/кастом) → провижним
        // сами, перезаписывая адрес нативным. Креды kinozal уже подтянуты
        // pull() выше, так что sync не затрёт их.
        if(!mt || (mt.url && mt.url !== MYTRACKER_DEFAULT_URL)) sync()
        // API-ключи метадата-сервисов (OMDb/Trakt): в поля приходит маска
        // '********' — реальный ключ не покидает сервер, а PATCH с маской
        // бэк игнорирует, так что round-trip безопасен.
        if(typeof s.omdb_api_key === 'string') Storage.set('omdb_api_key', s.omdb_api_key)
        if(typeof s.trakt_client_id === 'string') Storage.set('trakt_client_id', s.trakt_client_id)
        // Хранилище загрузок: сервер — источник правды. Дефолтный путь /downloads
        // → режим «Этот диск»; любой другой → «Смонтированный диск» + путь.
        if(typeof s.file_storage_path === 'string'){
            if(!s.file_storage_path || s.file_storage_path === DEFAULT_DOWNLOAD_PATH){
                Storage.set('download_storage_mode', 'this')
            }
            else{
                Storage.set('download_storage_mode', 'mounted')
                Storage.set('download_storage_path', s.file_storage_path)
            }
        }
        // Мастер первого запуска: флаг живёт на сервере (кросс-девайс — прошёл
        // на одном устройстве, не пристаёт на других).
        if(s.onboarding_done !== true) maybeOnboarding()
    }).catch(() => {})
}

/**
 * Синхронизировать креды трекеров с бэкендом. Вызывается при изменении полей
 * (не на старте — иначе устройство с пустыми полями затёрло бы серверные креды).
 */
function sync(){
    let b = base()
    if(!b) return

    // Пушим ВСЕ источники одним PATCH (бэк заменяет массив целиком!) — поэтому
    // список здесь ОБЯЗАН быть полным. Стек поиска (решение владельца 2026-07-01):
    // kinozal (живой скрейп с логином) + mytracker (локальная база RuTracker,
    // jacred-протокол). Маску секретов ('********') бэк восстанавливает сам.
    // Тумблеры «Парсеров» мапятся на enabled: ВЫКЛЮЧЕННЫЙ источник остаётся в
    // списке с кредами (иначе wholesale-замена массива потеряет логин), бэк
    // его просто не опрашивает.
    let sources = []
    let kzOn = isOn('kinozal_enabled', false)
    let user = (Storage.field('kinozal_username') || '').trim()
    let pass = (Storage.field('kinozal_password') || '').trim()
    if(kzOn || user || pass) sources.push({id: 'kinozal', type: 'cardigann', enabled: kzOn, username: user, password: pass})
    // mytracker всегда в списке — опорный источник (не теряется при sync).
    // Адрес нативный и неизменяемый: всегда шлём дефолт (сервис в docker-compose).
    sources.push({id: 'mytracker', type: 'jacred', enabled: isOn('mytracker_enabled', true), url: MYTRACKER_DEFAULT_URL, api_key: ''})

    fetchTO(b + '/api/v1/settings', {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({search_sources: sources})
    }, 8000).catch(() => {})
}

/**
 * Значение тумблера из Storage: движок хранит true/false (Storage.get парсит
 * строки), def — для «ещё не трогали» (пустая строка).
 */
function isOn(name, def){
    let v = Storage.field(name)
    if(v === '' || v === null || v === undefined) return def
    return v === true || v === 'true' || v === 1 || v === '1'
}

/**
 * Зарегистрировать секцию настроек «Парсеры»: поддерживаемые трекеры простым
 * списком с тумблерами. Рутрекер — только вкл/выкл (база встроена, логин не
 * нужен); Кинозал — при ВКЛ раскрываются логин/пароль и кнопка проверки.
 * Тумблеры мапятся на флаг enabled источников бэка (выключенный источник
 * остаётся в списке с кредами — бэк его просто не опрашивает).
 */
function init(){
    // Подтянуть креды/состояния с сервера в локальные поля (источник правды —
    // сервер); там же решается показ мастера первого запуска.
    hydrate()

    SettingsApi.addComponent({
        component: 'trackers',
        icon: ICON,
        name: 'Трекеры'
    })

    // --- Кинозал: тумблер + (при ВКЛ) логин/пароль/проверка ---
    SettingsApi.addParam({
        component: 'trackers',
        param: { name: 'kinozal_enabled', type: 'trigger', default: false },
        field: { name: 'Кинозал', description: 'Живой поиск по kinozal.tv — нужен бесплатный аккаунт' },
        onRender: (item) => item.attr('data-children', 'kinozal_block'),
        onChange: () => sync()
    })
    SettingsApi.addParam({
        component: 'trackers',
        param: { name: 'kinozal_username', type: 'input', values: '', default: '', placeholder: 'Логин Kinozal' },
        field: { name: 'Логин' },
        onRender: (item) => {
            item.attr('data-parent', 'kinozal_block')
            if(!isOn('kinozal_enabled', false)) item.addClass('hide')
        },
        onChange: () => sync()
    })
    SettingsApi.addParam({
        component: 'trackers',
        param: { name: 'kinozal_password', type: 'input', values: '', default: '', placeholder: 'Пароль' },
        field: { name: 'Пароль' },
        onRender: (item) => {
            item.attr('data-parent', 'kinozal_block')
            if(!isOn('kinozal_enabled', false)) item.addClass('hide')
        },
        onChange: () => sync()
    })
    SettingsApi.addParam({
        component: 'trackers',
        param: { name: 'kinozal_verify', type: 'button' },
        field: { name: 'Проверить вход', description: 'Пробный поиск на Кинозале с вашим логином' },
        onRender: (item) => {
            item.attr('data-parent', 'kinozal_block')
            if(!isOn('kinozal_enabled', false)) item.addClass('hide')
        }
    })

    // --- Рутрекер: только тумблер вкл/выкл. База встроена (mytracker,
    // jacred-протокол), адрес нативный и неизменяемый, логин/куки не нужны ---
    SettingsApi.addParam({
        component: 'trackers',
        param: { name: 'mytracker_enabled', type: 'trigger', default: true },
        field: { name: 'Рутрекер', description: 'Поиск по встроенной базе RuTracker — ничего настраивать не нужно' },
        onChange: () => sync()
    })

    // Кнопки «Проверить» (сюда же — OMDb/Trakt из «Рейтингов и подборок»).
    Params.listener.follow('button', (e) => {
        if(e.name === 'kinozal_verify') verifyExternal('kinozal')
        if(e.name === 'omdb_verify') verifyExternal('omdb')
        if(e.name === 'trakt_verify') verifyExternal('trakt')
    })

    initPlayback()
    initStorage()
    initMetadata()

    // Мастер первого запуска ждёт готовности приложения (модалы поверх
    // недособранного UI ломают фокус) И ответа настроек (см. hydrate).
    if(typeof Palinka !== 'undefined' && Palinka.Listener) Palinka.Listener.follow('app', (e) => {
        if(e.type == 'ready'){
            appReady = true
            if(onboardingPending) setTimeout(startOnboarding, 800)
        }
    })
}

/**
 * Кнопка «Проверить»: бэк делает тестовый запрос к сервису с текущими данными
 * и отвечает человеческим текстом для Noty (различает «нет ключа», «ключ
 * отвергнут», «сервис недоступен»).
 */
function verifyExternal(what){
    let b = base()
    if(!b) return
    Noty.show('Проверяю…')
    fetchTO(b + '/api/v1/verify?what=' + what, undefined, 30000)
        .then((r) => r.json())
        .then((res) => Noty.show((res.ok ? '✓ ' : '✗ ') + (res.message || (res.ok ? 'Работает' : 'Не работает'))))
        .catch(() => Noty.show('✗ Сервер PALINKA недоступен'))
}

/**
 * Отправить один API-ключ на сервер (PATCH точечно, только это поле).
 * Маску не шлём: это round-trip значения с сервера, реальный ключ на месте.
 * Пустая строка — легальна: стирает ключ на сервере (фича выключается).
 */
function keySync(name){
    let b = base()
    if(!b) return
    let val = (Storage.field(name) || '').trim()
    if(val === SECRET_MASK) return
    let body = {}
    body[name] = val
    fetchTO(b + '/api/v1/settings', {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body)
    }, 8000).catch(() => {})
}

/**
 * Секция «Рейтинги и подборки»: API-ключи внешних сервисов, вводятся прямо из
 * интерфейса — докер и .env трогать не нужно (env остаётся фолбэком на бэке).
 * Оба ключа опциональны: без них PALINKA полностью работает, просто нет
 * рейтингов на карточках и Trakt-примеси в подборках.
 */
function initMetadata(){
    SettingsApi.addComponent({
        component: 'metadata',
        icon: STAR_ICON,
        name: 'Рейтинги и подборки'
    })

    SettingsApi.addParam({
        component: 'metadata',
        param: { name: 'omdb_api_key', type: 'input', values: '', default: '', placeholder: 'Ключ с omdbapi.com' },
        field: {
            name: 'Ключ OMDb',
            description: 'Включает рейтинги IMDb, Rotten Tomatoes и Metacritic на карточках. Бесплатный ключ: omdbapi.com → API Key → уровень FREE (придёт на почту). Пусто — рейтинги просто не показываются.'
        },
        onChange: () => keySync('omdb_api_key')
    })

    SettingsApi.addParam({
        component: 'metadata',
        param: { name: 'omdb_verify', type: 'button' },
        field: { name: 'Проверить ключ OMDb', description: 'Тестовый запрос рейтингов с текущим ключом' }
    })

    SettingsApi.addParam({
        component: 'metadata',
        param: { name: 'trakt_client_id', type: 'input', values: '', default: '', placeholder: 'Client ID приложения Trakt' },
        field: {
            name: 'Trakt Client ID',
            description: 'Делает подборки на Главной точнее: подмешивает то, что зрители реально смотрят и качают. Бесплатно: trakt.tv → Settings → Your API Apps → New Application, скопируйте Client ID. Пусто — подборки только по трендам TMDB.'
        },
        onChange: () => keySync('trakt_client_id')
    })

    SettingsApi.addParam({
        component: 'metadata',
        param: { name: 'trakt_verify', type: 'button' },
        field: { name: 'Проверить Trakt', description: 'Тестовый запрос списков с текущим Client ID' }
    })
}

/**
 * Применить выбор хранилища на сервере (PATCH file_storage_path). «Этот диск» →
 * дефолтный /downloads; «Смонтированный диск» → введённый путь. Бэк меняет
 * хранилище на лету. Пустой путь в режиме «Смонтированный» не отправляем.
 */
function storageSync(){
    let b = base()
    if(!b) return
    let mode = Storage.field('download_storage_mode') || 'this'
    let path = DEFAULT_DOWNLOAD_PATH
    if(mode === 'mounted'){
        path = (Storage.field('download_storage_path') || '').trim()
        if(!path) return   // путь ещё не введён — не переключаем
    }
    fetchTO(b + '/api/v1/settings', {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({file_storage_path: path})
    }, 8000).catch(() => {})
}

/**
 * Секция «Хранилище»: куда сохранять загрузки. «Этот диск» (дефолт) = том
 * контейнера /downloads. «Смонтированный диск» = свой путь (поле появляется при
 * выборе) — диск надо предварительно примонтировать в docker-compose.
 */
function initStorage(){
    SettingsApi.addComponent({
        component: 'storage',
        icon: DISK_ICON,
        name: 'Хранилище'
    })

    SettingsApi.addParam({
        component: 'storage',
        param: {
            name: 'download_storage_mode',
            type: 'select',
            values: { 'this': 'Этот диск (по умолчанию)', 'mounted': 'Смонтированный диск' },
            default: 'this'
        },
        field: {
            name: 'Где хранить загрузки',
            description: 'Где сохраняются скачиваемые торренты'
        },
        // data-children → переключает видимость поля пути (data-parent ниже).
        onRender: (item) => item.attr('data-children', 'storage_mode'),
        onChange: () => storageSync()
    })

    // Выбор папки кликами — основной путь. Модал-навигатор ходит по
    // /api/v1/fs/list (том /downloads + проброшенные в compose /mnt|/media),
    // «Сохранить сюда» переключает режим на «Смонтированный диск» сам.
    SettingsApi.addParam({
        component: 'storage',
        param: { name: 'download_storage_pick', type: 'button' },
        field: {
            name: 'Выбрать папку',
            description: 'Выбрать папку для загрузок из списка дисков'
        }
    })

    Params.listener.follow('button', (e) => {
        if(e.name === 'download_storage_pick') openFolderPicker()
    })

    SettingsApi.addParam({
        component: 'storage',
        param: { name: 'download_storage_path', type: 'input', values: '', default: '', placeholder: '/data2' },
        field: {
            name: 'Путь к смонтированному диску',
            description: 'Проще выбрать папку кнопкой выше. Вручную — путь ВНУТРИ контейнера: диск должен быть проброшен в docker-compose (напр. «- /mnt/hdd:/data2»). Старые загрузки останутся на прежнем месте и вернутся при переключении назад.'
        },
        // Видно только в режиме «Смонтированный диск». Изначально скрыто (дефолт —
        // «Этот диск»); при загрузке с mode='mounted' раскрываем сразу.
        onRender: (item) => {
            item.attr('data-parent', 'storage_mode').attr('data-visible-value-in', 'mounted')
            if(Storage.field('download_storage_mode') !== 'mounted') item.addClass('hide')
        },
        onChange: () => storageSync()
    })
}

/**
 * Открыть модал выбора папки хранилища (со списка «корней» — смонтированных
 * областей). По умолчанию (вызов из настроек) после сохранения/закрытия
 * возвращаемся в настройки; opts позволяют встроить навигатор в другой флоу
 * (мастер первого запуска): onDone(path) — после «Сохранить сюда»,
 * onCancel() — выход с экрана корней или ошибка.
 */
function openFolderPicker(opts){
    let b = base()
    if(!b){
        Noty.show('Адрес PalinkaCore не задан')
        if(opts && opts.onCancel) opts.onCancel()
        return
    }
    loadFolder('', Controller.enabled().name, opts)
}

/**
 * Загрузить уровень навигатора с бэка и показать модал. path='' — экран корней.
 * @param {string} path - абсолютный путь внутри контейнера ('' = корни)
 * @param {string} enabled - имя контроллера, куда вернуться после закрытия
 * @param {{onDone?:function, onCancel?:function}} [opts] - встраивание в другой флоу
 */
function loadFolder(path, enabled, opts){
    let url = base() + '/api/v1/fs/list' + (path ? '?path=' + encodeURIComponent(path) : '')

    fetchTO(url, undefined, 8000).then((r) => r.ok ? r.json() : Promise.reject()).then((data) => {
        showFolderModal(data, enabled, opts)
    }).catch(() => {
        Noty.show('Не удалось получить список папок')
        if(opts && opts.onCancel) opts.onCancel()
        else Controller.toggle(enabled)
    })
}

/**
 * Один уровень навигатора в стандартном ТВ-модале (Select): «Сохранить сюда»
 * (с свободным местом), подпапки, «назад» кнопкой Back пульта. Выбор папки не
 * заставляет знать пути: юзер просто ходит по списку.
 * @param {object} data - ответ /api/v1/fs/list
 * @param {string} enabled - имя контроллера, куда вернуться после закрытия
 * @param {{onDone?:function, onCancel?:function}} [opts] - встраивание в другой флоу
 */
function showFolderModal(data, enabled, opts){
    let items = []

    if(data.at_root){
        (data.entries || []).forEach((e) => items.push({title: e.name, path: e.path, folder: true}))

        if(!items.length) items.push({
            title: 'Нет доступных дисков',
            subtitle: 'Проброшены ли диски в docker-compose (/mnt, /media)?',
            noenter: true, ghost: true
        })
    }
    else{
        if(data.writable){
            let free = data.free_bytes ? 'свободно ' + Utils.bytesToSize(data.free_bytes) : ''
            items.push({
                title: 'Сохранить сюда',
                subtitle: data.path + (free ? ' — ' + free : ''),
                save: true
            })
        }
        else items.push({
            title: 'Сюда сохранять нельзя',
            subtitle: 'Нет прав записи: ' + data.path,
            noenter: true, ghost: true
        })

        ;(data.entries || []).forEach((e) => items.push({title: e.name, path: e.path, folder: true}))
    }

    Select.show({
        title: data.at_root ? 'Выбор папки' : data.path,
        items: items,
        onBack: () => {
            // Back = на уровень выше; с экрана корней — назад в настройки
            // (или во внешний флоу, если навигатор встроен в мастер).
            if(!data.at_root) loadFolder(data.parent || '', enabled, opts)
            else if(opts && opts.onCancel) opts.onCancel()
            else Controller.toggle(enabled)
        },
        onSelect: (a) => {
            if(a.save){
                Storage.set('download_storage_mode', 'mounted')
                Storage.set('download_storage_path', data.path)
                storageSync()
                Noty.show('Загрузки будут сохраняться в «' + data.path + '»')
                // Из настроек: перерисовать секцию (селект/поле пути покажут
                // новые значения) — заодно вернёт контроллер настройкам.
                // Из мастера: продолжить его флоу.
                if(opts && opts.onDone) opts.onDone(data.path)
                else Settings.update()
            }
            else if(a.folder) loadFolder(a.path, enabled, opts)
        }
    })
}

// --- Мастер первого запуска -------------------------------------------------
// Показывается один раз (флаг onboarding_done в серверных настройках), всё
// пропускаемо, Back = пропустить шаг. Шаги: папка загрузок → Кинозал → ключи
// рейтингов. Переиспользует готовые куски: папка-навигатор, sync, keySync.

let appReady = false           // Palinka.Listener 'app' type=ready (init)
let onboardingPending = false  // сервер сказал «мастер не пройден» (hydrate)

function maybeOnboarding(){
    onboardingPending = true
    if(appReady) setTimeout(startOnboarding, 800)
}

/** Ввод строки нативной клавиатурой; отмена = «пропустить» (next). */
function askInput(name, done, cancel){
    Input.edit({
        name: name,
        value: Storage.field(name) || '',
        controller: 'select',   // мастер живёт в модалах Select, не в настройках
        oncancel: cancel
    }, (v) => {
        Storage.set(name, v)
        done(v)
    })
}

function startOnboarding(){
    if(!onboardingPending) return
    onboardingPending = false

    let ret = Controller.enabled().name

    let finish = () => {
        let b = base()
        if(b) fetchTO(b + '/api/v1/settings', {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({onboarding_done: true})
        }, 8000).catch(() => {})
        Noty.show('Готово! Всё это можно поменять в Настройках')
        Controller.toggle(ret)
    }

    let step_keys = () => {
        Select.show({
            title: 'Рейтинги и подборки (по желанию)',
            items: [
                {title: 'Ключ OMDb', subtitle: 'Рейтинги IMDb и Rotten Tomatoes на карточках — бесплатно на omdbapi.com', key: 'omdb_api_key'},
                {title: 'Trakt Client ID', subtitle: 'Точнее подборки на Главной — бесплатно на trakt.tv', key: 'trakt_client_id'},
                {title: 'Готово', subtitle: 'Завершить настройку', key: null}
            ],
            onBack: finish,
            onSelect: (a) => {
                if(!a.key) return finish()
                askInput(a.key, () => { keySync(a.key); step_keys() }, step_keys)
            }
        })
    }

    let step_kinozal = () => {
        Select.show({
            title: 'Кинозал — живой поиск торрентов',
            items: [
                {title: 'Включить и ввести логин', subtitle: 'Нужен бесплатный аккаунт на kinozal.tv', enter: true},
                {title: 'Пропустить', subtitle: 'Останется поиск по встроенной базе RuTracker', enter: false}
            ],
            onBack: step_keys,
            onSelect: (a) => {
                if(!a.enter) return step_keys()
                askInput('kinozal_username', () => {
                    askInput('kinozal_password', () => {
                        Storage.set('kinozal_enabled', true)
                        sync()
                        step_keys()
                    }, step_keys)
                }, step_keys)
            }
        })
    }

    let step_storage = () => {
        Select.show({
            title: 'Куда сохранять загрузки?',
            items: [
                {title: 'Выбрать папку', subtitle: 'Диски и папки сервера — простым списком', pick: true},
                {title: 'По умолчанию', subtitle: 'Внутреннее хранилище PALINKA', pick: false}
            ],
            onBack: step_kinozal,
            onSelect: (a) => {
                if(a.pick) openFolderPicker({onDone: step_kinozal, onCancel: step_kinozal})
                else step_kinozal()
            }
        })
    }

    Select.show({
        title: 'Добро пожаловать в PALINKA',
        items: [
            {title: 'Настроить за минуту', subtitle: 'Папка загрузок, Кинозал, рейтинги — по шагам', go: step_storage},
            {title: 'Пропустить', subtitle: 'Всё это есть в Настройках', go: finish}
        ],
        onBack: finish,
        onSelect: (a) => a.go()
    })
}

/**
 * Опции «Тип плеера» по платформе (перенесено из params.js). Один селект для
 * всего контента. На TV дефолт = системный плеер, на остальных 'none' —
 * заставляет явно выбрать внешний плеер вместо тормозящего браузерного.
 */
function playerOptions(){
    if(Platform.is('tizen'))    return { values: {'none':'#{settings_param_player_none}', 'tizen':'Tizen'}, def: 'tizen' }
    if(Platform.is('orsay'))    return { values: {'none':'#{settings_param_player_none}', 'orsay':'Orsay'}, def: 'orsay' }
    if(Platform.is('webos'))    return { values: {'none':'#{settings_param_player_none}', 'webos':'WebOS'}, def: 'webos' }
    if(Platform.is('android'))  return { values: {'none':'#{settings_param_player_none}', 'android':'Android'}, def: 'none' }
    if(Platform.macOS())        return { values: {'none':'#{settings_param_player_none}', 'iina':'IINA', 'infuse':'Infuse', 'mpv':'MPV', 'nplayer':'nPlayer', 'tracyplayer':'TracyPlayer'}, def: 'none' }
    if(Platform.is('apple'))    return { values: {'none':'#{settings_param_player_none}', 'ios':'iOS', 'vlc':'VLC', 'nplayer':'nPlayer', 'infuse':'Infuse', 'vidhub':'Vidhub', 'svplayer':'SVPlayer', 'tracyplayer':'TracyPlayer', 'senplayer':'SenPlayer'}, def: 'none' }
    if(Platform.is('apple_tv')) return { values: {'none':'#{settings_param_player_none}', 'tvospro':'#{settings_param_player_inner_tvos} tvOS Pro', 'tvos':'#{settings_param_player_inner_tvos} tvOS Universal', 'tvosl':'#{settings_param_player_inner_tvos} tvOS Online', 'tvosSelect':'#{settings_param_player_outside}', 'vlc':'VLC', 'infuse':'Infuse', 'vidhub':'Vidhub', 'svplayer':'SVPlayer'}, def: 'tvos' }
    if(Platform.desktop() && !Platform.macOS()) return { values: {'none':'#{settings_param_player_none}', 'other':'#{settings_param_player_outside}'}, def: 'none' }
    return { values: {'none':'#{settings_param_player_none}'}, def: 'none' }   // чистый browser
}

/**
 * Секция «Воспроизведение»: тип внешнего плеера (перенесён из «Основные»), сброс
 * Android-плеера и качество автоплея кнопки «Смотреть» (перенесено из «Поиск
 * раздач»). «Кэш стрима» убран — в file-storage флоу readahead фиксированный
 * (бэк handlers_stream), max_memory влиял лишь на неиспользуемый memory-путь.
 */
function initPlayback(){
    SettingsApi.addComponent({
        component: 'playback',
        icon: PLAY_ICON,
        name: 'Воспроизведение'
    })

    let po = playerOptions()
    SettingsApi.addParam({
        component: 'playback',
        param: { name: 'player', type: 'select', values: po.values, default: po.def },
        field: { name: 'Тип плеера', description: 'Внешний плеер для видео' }
    })

    // Сброс запомненного Android-плеера — только на Android (кнопка → android.js).
    if(Platform.is('android')){
        SettingsApi.addParam({
            component: 'playback',
            param: { name: 'reset_player', type: 'button' },
            field: { name: 'Сбросить плеер по умолчанию', description: 'Сброс выбранного Android-плеера' }
        })
    }

    SettingsApi.addParam({
        component: 'playback',
        param: {
            name: 'torr_autoplay_quality',
            type: 'select',
            values: { ask: 'Спрашивать', '4khdr': '4K HDR', '4k': '4K', '1080': '1080p' },
            default: 'ask'
        },
        field: {
            name: 'Качество автоплея',
            description: 'Качество для кнопки «Смотреть»'
        }
    })

    // HDR телевизора — перенесён из «Поиск раздач». «SDR» прячет HDR-раздачи из
    // ★-выдачи (shared-фильтры) И убирает «4K HDR» из автоплея (applyAutoplayOptions).
    SettingsApi.addParam({
        component: 'playback',
        param: {
            name: 'torr_profile_hdr',
            type: 'select',
            values: { hdr: 'ТВ с HDR', sdr: 'ТВ без HDR (SDR)' },
            default: 'hdr'
        },
        field: {
            name: 'HDR телевизора',
            description: 'Поддерживает ли ТВ HDR (SDR скрывает HDR-раздачи)'
        },
        onChange: () => applyAutoplayOptions()
    })

    applyAutoplayOptions()   // начальные опции автоплея по текущему HDR-режиму
}

/**
 * Опции «Качество автоплея» зависят от HDR-режима: в «SDR» (HDR скрыт из выдачи)
 * убираем «4K HDR» из списка, а если он был выбран — переводим на «4K».
 */
function applyAutoplayOptions(){
    let sdr = Storage.field('torr_profile_hdr') === 'sdr'
    Params.select('torr_autoplay_quality',
        sdr ? { ask: 'Спрашивать', '4k': '4K', '1080': '1080p' }
            : { ask: 'Спрашивать', '4khdr': '4K HDR', '4k': '4K', '1080': '1080p' },
        'ask')
    if(sdr && Storage.field('torr_autoplay_quality') === '4khdr') Storage.set('torr_autoplay_quality', '4k')
}

export default {
    init,
    hydrate,
    sync
}
