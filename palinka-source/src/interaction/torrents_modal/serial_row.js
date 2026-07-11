import Template from '../template'
import Timeline from '../timeline'

/**
 * ОБЩИЙ рендер строки серии (.torrent-serial) — ОДИН инструмент и для окна выбора
 * серий СТРИМА (interaction/torrent.js), и для окна серий в ЗАГРУЗКАХ
 * (components/downloads.js). Раньше это были две разные реализации с одинаковой
 * косметикой; теперь обе строят строку ОДНИМ кодом + ОДНИМ Timeline (память
 * просмотра): полоса досмотра, сохранение/возврат позиции.
 *
 * Отличия контекстов (источник файла, действия) задаёт вызывающий: он сам вешает
 * hover:enter/hover:long и (для Загрузок) полосу прогресса скачивания.
 *
 * @param {object} element — поля шаблона torrent_file_serial: img, fname, season,
 *   air_date, size, exe, episode.
 * @param {object} view — Timeline.view(hash): объект памяти просмотра серии.
 * @returns {jQuery} строка .torrent-serial с уже встроенной полосой досмотра.
 */
function build(element, view){
    let item = Template.get('torrent_file_serial', element)
    // Полоса ДОСМОТРА (Timeline) — внутрь content, ровно как в окне стрима.
    item.find('.torrent-serial__content').append(Timeline.render(view))
    return item
}

export default {
    build,
    // Память просмотра серии по стабильному ключу (hash). Вызывающий передаёт
    // результат в build() и в Player.play({timeline}) — так прогресс сохраняется.
    view: (hash) => Timeline.view(hash)
}
