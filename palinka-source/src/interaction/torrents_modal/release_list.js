import Lang from '../../core/lang'
import Utils from '../../utils/utils'
import Shared from './shared'

/**
 * Список раздач бакета качества — общий компонент movie.js / series.js
 * (раньше рендер дублировался в обоих, а имя строки было синтетическим).
 *
 * Вид (запрос владельца 2026-07-02):
 *  - вкладки источника: [★ Топ] [Кинозал · N] [Рутрекер · M] — фокус пультом;
 *  - «Топ» (дефолт) — ровно ОДНА раздача, ★ бакета;
 *  - вкладка трекера — ранжированный топ ЭТОГО трекера (до TRACKER_CAP);
 *  - имя строки — ОРИГИНАЛЬНОЕ название раздачи (перенос до 3 строк).
 *
 * Ранжирование не трогается: порядок = bucket.all (сортировка bucketize),
 * ★ уже помечена (_best) и стоит первой в bucket.items.
 */

const TRACKER_CAP = 20

// Человеческие имена трекеров (бренды — вне Lang). Неизвестный id — как есть.
const TRACKER_NAME = { kinozal: 'Кинозал', rutracker: 'Рутрекер' }

// Членство раздачи в трекерах: kinozal зеркалит rutracker-торренты тем же
// хэшем — после дедупа бэка релиз принадлежит ОБОИМ (Trackers), показываем
// и фильтруем по всем. Фолбэк — одиночный Tracker (старые кэши поиска).
function trackerIds(item){
    let list = (item.Trackers && item.Trackers.length) ? item.Trackers : [item.Tracker]
    let out = []
    for(let i = 0; i < list.length; i++){
        let id = String(list[i] || '').toLowerCase()
        if(id && out.indexOf(id) < 0) out.push(id)
    }
    return out
}
function trackerName(id){ return TRACKER_NAME[id] || id }

// Строка раздачи. Основная зона (тап = смотреть) + кнопка «Скачать».
function buildRow(item, opts){
    let row = $(
        '<div class="torrents-modal__torrent-row">' +
            '<div class="torrents-modal__torrent selector">' +
                '<div class="torrents-modal__torrent-title torrents-modal__torrent-title--raw"></div>' +
                '<div class="torrents-modal__torrent-badges"></div>' +
                '<div class="torrents-modal__torrent-meta">' +
                    '<span class="torrents-modal__torrent-seeds"></span>' +
                    '<span class="torrents-modal__torrent-size"></span>' +
                    '<span class="torrents-modal__torrent-tracker"></span>' +
                '</div>' +
            '</div>' +
            '<div class="torrents-modal__torrent-download selector">' +
                '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 3v11m0 0l-4-4m4 4l4-4M5 20h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
                '<span>' + Lang.translate('torrents_modal_download_short') + '</span>' +
            '</div>' +
        '</div>'
    )

    // Оригинальное имя релиза целиком — главный идентификатор раздачи.
    row.find('.torrents-modal__torrent-title').text(item.Title || '')

    let bwrap = row.find('.torrents-modal__torrent-badges')
    Shared.badges(item).forEach(b => {
        bwrap.append($('<span class="torrents-modal__badge"></span>').addClass('is-' + b.kind).text(b.label))
    })

    row.find('.torrents-modal__torrent-seeds')
        .addClass('is-health-' + Shared.seedHealth(item.Seeders))
        .text(Lang.translate('torrent_item_seeds') + ': ' + (item.Seeders || 0))
    row.find('.torrents-modal__torrent-size').text(Utils.bytesToSize(item.Size || 0))
    row.find('.torrents-modal__torrent-tracker').text(trackerIds(item).map(trackerName).join(' · '))

    if(item._best){
        row.find('.torrents-modal__torrent').addClass('is-best')
           .prepend('<div class="torrents-modal__torrent-best">★ ' + Lang.translate('torrents_modal_best') + '</div>')
    }

    row.find('.torrents-modal__torrent').on('hover:enter', ()=> opts.onWatch(item))
    row.find('.torrents-modal__torrent-download').on('hover:enter', ()=> opts.onDownload(item))

    return row[0]
}

/**
 * Отрисовать бакет в listEl.
 * @param {jQuery} listEl — контейнер .torrents-modal__list (пустой)
 * @param {object} bucket — {key,label,items,all} из Shared.topReleases
 * @param {object} opts — { onWatch(item), onDownload(item), refocus(el) }
 */
function render(listEl, bucket, opts){
    let all  = bucket.all || bucket.items || []
    let star = (bucket.items && bucket.items[0]) || all[0]

    // Вкладки: Топ + трекеры в фикс-порядке (стек владельца), затем прочие.
    let counts = {}
    all.forEach(it => { trackerIds(it).forEach(id => { counts[id] = (counts[id] || 0) + 1 }) })
    let known  = ['kinozal', 'rutracker'].filter(id => counts[id])
    let others = []
    for(let id in counts) if(counts.hasOwnProperty(id) && known.indexOf(id) < 0) others.push(id)
    let tabs = [{id: '_top', label: '★ ' + Lang.translate('torrents_modal_tab_top')}]
        .concat(known.concat(others.sort()).map(id => ({id: id, label: trackerName(id) + ' · ' + counts[id]})))

    let tabsEl = $('<div class="torrents-modal__tabs"></div>')
    let rowsEl = $('<div class="torrents-modal__tab-body"></div>')
    listEl.append(tabsEl).append(rowsEl)

    let active = '_top'

    let showTab = (id, focusList)=>{
        active = id
        tabsEl.find('.torrents-modal__tab').removeClass('is-active')
        tabsEl.find('[data-tab="' + id + '"]').addClass('is-active')

        let items = (id === '_top')
            ? (star ? [star] : [])
            : all.filter(it => trackerIds(it).indexOf(id) >= 0).slice(0, TRACKER_CAP)

        rowsEl.empty()
        // Одним append (фрагментом) — построчная вставка даёт reflow на строку
        // и лаг на слабом ТВ (унаследовано из прежних рендеров).
        rowsEl.append(items.map(it => buildRow(it, opts)))

        // Высота содержимого изменилась → перемерить якорное окно (maxHeight,
        // позиция над кнопкой) и фейд «внизу есть ещё» (иначе жёсткая обрезка
        // без сигнала прокрутки — репорт владельца 2026-07-02).
        if(opts.onRelayout) opts.onRelayout()

        if(focusList) opts.refocus(rowsEl.find('.selector')[0])
    }

    tabs.forEach(t => {
        let el = $('<div class="torrents-modal__tab selector"></div>').attr('data-tab', t.id).text(t.label)
        el.on('hover:enter', ()=>{ if(active !== t.id) showTab(t.id, true) })
        tabsEl.append(el)
    })

    showTab('_top', false)
    // Стартовый фокус — на ★-раздаче (как раньше), вкладки достижимы стрелкой вверх.
    opts.refocus(rowsEl.find('.selector')[0] || tabsEl.find('.selector')[0])
}

export default { render }
