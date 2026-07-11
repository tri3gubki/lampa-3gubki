import Qbittorrent from '../qbittorrent'
import Library from '../../core/api/sources/library'
import Torrent from '../torrent'

/**
 * Машина состояний «Смотреть» (фаза 4 миссии v2). Явные состояния и где они
 * живут — это КОНТРАКТ флоу; новые шаги встраивать сюда, а не размазывать:
 *
 *   SEARCH        поиск раздач по карточке          movie.js / series.js (+search_cache)
 *   PICK          выбор сезона/качества/раздачи      movie.js / series.js (UI бакетов, ★)
 *   PREPARE       add-or-reuse + метаданные          actions.qbitWatch
 *                   ├─ REUSE_CHECK (тот же контент уже добавлен?)
 *                   ├─ ADD (qbit add, category=online)
 *                   └─ POLL_META (файлы; живой счётчик «Раздающих: N»)
 *                 исходы: ready(local) | fail('noseeds') | fail()
 *   RESOLVE_FILE  какой файл играть                  movie: mainFile (крупнейший)
 *                                                    series: окно серий (выбор зрителя)
 *   PLAY          запуск воспроизведения             ЗДЕСЬ (playFile — единственная точка)
 *                   ├─ ACTIVATE (голова загрузки = файл, снять паузу)
 *                   ├─ ROUTE (playUrl: ext_audio→/hls | complete→/files | иначе /stream)
 *                   └─ GATE→PLAYER (преload-гейт → плеер, interaction/torrent.js)
 *
 * Ошибки каждого состояния показываются человеком и возвращают фокус назад —
 * см. docs/UX-RULES.md §3; сообщения — у вызывающих (movie/series).
 */

/** RESOLVE_FILE для фильма: главный видеофайл = крупнейший (бывают сэмплы/допы). */
function mainFile(local){
    return local.files.reduce((a, b) => (b.length > a.length ? b : a), local.files[0])
}

/**
 * PLAY: единый финальный шаг для фильма и серии (раньше дублировался в
 * movie.js и series.js — расползались тонкости активации/роутинга).
 *
 * @param {object} card  — TMDB-карточка (память просмотра/история)
 * @param {object} local — результат PREPARE ({hash, files:[...]})
 * @param {object} file  — файл из local.files (RESOLVE_FILE)
 * @param {string} [title] — заголовок для плеера (дефолт — имя файла)
 * @param {number} [seasonHint] — выбранный сезон (мета): ключ Timeline в паках
 *   без SxxEyy обязан совпадать с окном серий/Загрузками (F5)
 */
function playFile(card, local, file, title, seasonHint){
    if(!file) return
    // ACTIVATE: включённый файл = голова последовательной загрузки (и снятие
    // паузы) — переключение серий переставляет очередь, см. downloader.
    Qbittorrent.active(local.hash, file.index)
    // ROUTE + GATE→PLAYER: маршрут выбирает Library.playUrl, гейт — playLocal.
    Torrent.playLocal(card, {
        url:    Library.playUrl(local, file),
        name:   file.name,
        path:   file.path,
        title:  title || file.name,
        length: file.length || 0,
        season_hint: seasonHint || 0
    })
}

export default {
    mainFile,
    playFile
}
