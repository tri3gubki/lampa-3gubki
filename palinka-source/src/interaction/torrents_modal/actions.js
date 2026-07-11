import Lang from '../../core/lang'
import Noty from '../noty'
import Loading from '../loading'
import Qbittorrent from '../qbittorrent'
import Torserver from '../torserver'
import DownloadsMeta from '../../utils/downloads_meta'
import DownloadsPending from '../../utils/downloads_pending'
import fetchTO from '../../utils/fetch_to'   // fetch с таймаутом (F10: висящий сокет не должен жить вечно)

/**
 * Отправка раздачи на загрузку в qBittorrent (PalinkaCore).
 *
 * Используется кнопкой «Скачать» в строке торрент-модалок (movie/series).
 * Раньше здесь было контекстное меню «Действие» (Смотреть / Скачать в
 * qBittorrent) по long-press — убрано: смотреть теперь по тапу на строку,
 * скачать — отдельной кнопкой рядом, без подменю.
 */

/** Лучшая ссылка для qBit: magnet → http-ссылка на .torrent. */
function torrentLink(item){
    return item.MagnetUri || item.magnet || item.Link
        || item.downloadUrl || item.link || item.url || item.guid || ''
}

/**
 * Отправить раздачу в qBittorrent (с UI-нотификацией).
 * @param {object} item — раздача (Results-элемент Parser)
 * @param {object} [meta] — TMDB-метаданные карточки, с которой запущено
 *   скачивание ({type,id,title,poster,poster_path,year,season?}). Сохраняем
 *   по infohash, чтобы страница «Загрузки» показала обложку/название/сезон
 *   без ненадёжного парсинга имени папки.
 */
function sendToQbit(item, meta){
    if(!Qbittorrent.configured()){
        Noty.show(Lang.translate('qbittorrent_no_url'))
        return
    }

    let url = torrentLink(item)

    if(!url){
        Noty.show(Lang.translate('qbittorrent_error') + ': no link')
        return
    }

    let hash = DownloadsMeta.infohash(item)

    if(meta && hash) DownloadsMeta.set(hash, meta)

    // Мгновенная карточка-заглушка «Подготовка…» на Загрузках: пишем pending по
    // hash сразу при клике. Сменится реальной, когда появится файл (или протухнет
    // по TTL, если загрузка не пошла). Имя/постер берём из meta карточки.
    if(hash){
        DownloadsPending.add({
            hash,
            title:        meta ? (meta.title || '') : (item.title || item.Title || ''),
            poster:       meta ? (meta.poster || '') : '',
            poster_path:  meta ? (meta.poster_path || '') : '',
            year:         meta ? (meta.year || '') : '',
            season_title: meta ? (meta.season_title || '') : ''
        })
    }

    // «Скачать» = постоянная загрузка (category 'download'): не удаляется
    // авто-чисткой, на Загрузках помечена «Сохранено». «Смотреть» (qbitWatch)
    // ставит 'online' — кэш на 2 дня.
    Qbittorrent.send(url, {title: item.Title || item.title || '', category: 'download'}).catch(() => {
        // Загрузка не стартовала (нет связи / битая ссылка) — сразу убираем
        // заглушку «Подготовка…», не дожидаясь её TTL (5 мин). Нотификацию
        // об ошибке уже показал Qbittorrent.send.
        if(hash) DownloadsPending.remove([hash])
    })
}

// Видео-расширения (зеркало lookup'а на бэке) — для отбора играбельных файлов.
const VIDEO_RE = /\.(mkv|mp4|avi|mov|m4v|webm|ts|m2ts|mpeg|mpg|wmv|flv|vob|ogv)$/i

// Внешние аудио-дорожки (рус. дубляж ОТДЕЛЬНЫМИ файлами рядом с видео) — зеркало
// externalAudioExts в palinkacore/internal/controller/hls.go. Если у видеофайла есть
// «сосед»-аудио с тем же именем (стеблем), сервер умеет склеить их в HLS с выбором
// дорожки → играем через /hls (иначе внешний плеер слышал бы только оригинал).
const EXT_AUDIO_RE = /\.(mka|aac|ac3|eac3|dts|flac|mp3|m4a|opus|wav)$/i
function fileStem(name){ return String(name || '').split('/').pop().replace(/\.[^.]+$/, '').toLowerCase() }

/**
 * «Смотреть» через qbit (W6.1, решение владельца: единый путь просмотра —
 * загрузка на диск + догоняющий стрим, без TorrServer-слоя).
 *
 * Добавляет раздачу как ОБЫЧНУЮ загрузку (видна на «Загрузках», без janitor),
 * ждёт метаданных (поллинг списка файлов под Loading-панелью с отменой) и отдаёт
 * вызывающему local в формате library.lookup ({hash, files:[...]}) — дальше
 * movie играет главный файл, series показывает окно серий. Сами файлы играются
 * догоняющим стримом с преload-гейтом (Library.playUrl + Torrent.playLocal);
 * полностью скачанные — мгновенно с диска.
 *
 * @param {object} item — раздача (Results-элемент Parser)
 * @param {object} meta — TMDB-мета карточки (buildMeta)
 * @param {function} onReady — onReady(local)
 * @param {function} onFail — onFail(reason?): 'noseeds' — рано и внятно (нет
 *   раздающих за разумное время), иначе undefined (generic-ошибка)
 * @param {function} [onTrack] — onTrack(hash, added): какую раздачу используем и
 *   ДОБАВИЛИ ли мы её сейчас (true) или ПЕРЕИСПОЛЬЗОВАЛИ существующую (false).
 *   Вызывающий (series.js) по added=true ставит раздачу на авто-уборку: закрыл
 *   список серий, ничего не включив → раздача удаляется (не копит «фантомы»).
 * @param {{reuse?:boolean, onCancel?:function}} [opts] —
 *   reuse:false (ручной выбор из «Раздач»): переиспользовать ТОЛЬКО точный
 *   infohash; подхват «той же карточки+сезона» по мете — только для авто-пути
 *   «Смотреть», иначе выбранный зрителем релиз молча подменялся бы вчерашним
 *   торрентом карточки.
 *   onCancel: Back в «Подготовке…» (тихая отмена — ни onReady, ни onFail);
 *   вызывающий убирает свой уже добавленный торрент (movie-флоу без окна).
 */
function qbitWatch(item, meta, onReady, onFail, onTrack, opts){
    let url  = torrentLink(item)
    let hash = DownloadsMeta.infohash(item)

    if(!url || !hash || !Qbittorrent.configured()) return onFail()

    // NB: мета пишется НИЖЕ, по ФАКТИЧЕСКИ используемому hash (после
    // reuse-решения) — ранняя запись по кандидату оставляла сироту в
    // localStorage/bbolt, когда reuse выбирал другой торрент (F14).
    // Pending-заглушку «Подготовка…» тоже НЕ пишем — это просмотр, а не
    // «Скачать»: Loading-панель уже информирует, а раздача без запуска подлежит
    // авто-уборке (см. onTrack/series.js), так что лишний «фантом» не нужен.

    let done  = false
    let poll  = null
    let tries = 0
    let peers = -1   // раздающих по /api/stats (для живого статуса и диагноза)
    const MAX_TRIES     = 30   // ~60с на метаданные (DHT бывает медленный)
    const NOSEEDS_TRIES = 15   // ~30с: 0 пиров всё это время → «раздача мертва»

    let finish = (fn, arg) => {
        if(done) return
        done = true
        clearInterval(poll)
        Loading.stop()
        if(fn) fn(arg)
    }

    Loading.start(()=> {
        finish(null)
        if(opts && opts.onCancel) try { opts.onCancel() } catch(e){}
    }, Lang.translate('watch_qbit_prepare'))

    // Живой статус ожидания: сколько раздающих видит бэк (иначе 60с «Подготовка…»
    // ощущаются зависанием — UX-долг BUGS №5). Ошибки статы молча глотаем:
    // это только индикатор, гейт по ней не принимает решений (кроме noseeds).
    let updatePeers = (useHash) => {
        fetchTO(Torserver.url() + '/api/stats/torrents/' + useHash, null, 5000)
            .then(r => r.ok ? r.json() : null)
            .then(s => {
                if(done || !s) return
                peers = typeof s.active_peers == 'number' ? s.active_peers : -1
                if(peers >= 0) Loading.setText(Lang.translate('watch_qbit_prepare') + ' · ' + Lang.translate('watch_qbit_peers') + ': ' + peers)
            })
            .catch(() => {})
    }

    // Поллинг файлов выбранной раздачи (после add или переиспользования).
    let startPolling = (useHash) => {
        let check = () => {
            // Отмена могла случиться ДО startPolling (finish тогда чистил
            // ещё null-poll) — гасим интервал сами, иначе он вечный.
            if(done) return clearInterval(poll)
            tries++
            updatePeers(useHash)
            Qbittorrent.files(useHash).then((arr) => {
                if(done) return
                let vids = arr.filter(f => VIDEO_RE.test(f.name || ''))
                if(vids.length){
                    // Стебли внешних аудио-дорожек в раздаче → у каких серий есть
                    // отдельный рус-дубляж (сервер склеит через /hls).
                    let audioStems = {}
                    arr.forEach(f => { if(EXT_AUDIO_RE.test(f.name || '')) audioStems[fileStem(f.name)] = true })
                    let local = {
                        available: true,
                        hash: useHash,
                        files: vids.map(f => ({
                            index:     f.index,
                            name:      f.name,
                            path:      f.name,
                            length:    f.size || 0,
                            on_disk:   (f.progress || 0) > 0,
                            complete:  (f.progress || 0) >= 1,
                            ext_audio: !!audioStems[fileStem(f.name)]
                        }))
                    }
                    finish(onReady, local)
                }
                // Ранний внятный отказ: полминуты подряд ноль пиров и никаких
                // метаданных — раздача мертва, честно говорим это сразу, а не
                // жуём полный таймаут с generic-ошибкой (BUGS №5).
                else if(tries >= NOSEEDS_TRIES && peers === 0) finish(onFail, 'noseeds')
                else if(tries >= MAX_TRIES) finish(onFail, peers === 0 ? 'noseeds' : undefined)
            }).catch(() => {
                if(tries >= MAX_TRIES) finish(onFail, peers === 0 ? 'noseeds' : undefined)
            })
        }
        poll = setInterval(check, 2000)
        check()
    }

    // ПЕРЕИСПОЛЬЗОВАНИЕ: тот же контент мог уже быть добавлен (повторное «Смотреть»
    // того же сезона; раньше каждый раз плодился новый торрент разными хэшами).
    // Ищем в qBit: 1) точный infohash; 2) ту же карточку+сезон по сохранённой meta.
    // Нашли → играем её (added=false, не трогаем). Нет → добавляем кэш 'online'
    // (added=true → series.js уберёт, если зритель ничего не включит). add тихий
    // (Loading уже информирует), ошибка не фатальна — файлы докажут, иначе onFail.
    Qbittorrent.list().then((torrents) => {
        if(done) return   // Back в «Подготовке…» до резолва списка — не добавляем и не поллим
        let cid = meta && meta.id
        let sn  = meta && meta.season
        let sameContent = (m) => {
            if(!m || cid == null || m.id !== cid) return false
            return (sn != null) ? m.season === sn : (m.season == null)
        }
        let useHash = hash
        let added   = false
        let exact   = torrents.find(t => String(t.hash || '').toLowerCase() === hash)
        if(!exact){
            let reuse = (cid != null && !(opts && opts.reuse === false)) ? torrents.find(t => {
                let m = null; try { m = DownloadsMeta.get(t.hash) } catch(e){}
                return sameContent(m)
            }) : null
            if(reuse) useHash = String(reuse.hash || '').toLowerCase()
            else {
                added = true
                Qbittorrent.add(url, {title: item.Title || item.title || '', category: 'online'}).catch(() => {})
            }
        }
        if(meta) DownloadsMeta.set(useHash, meta)
        if(onTrack) try { onTrack(useHash, added) } catch(e){}
        startPolling(useHash)
    }).catch(() => {
        if(done) return
        // qBit-список не дотянулся — старое поведение: добавить и поллить свой hash.
        if(meta) DownloadsMeta.set(hash, meta)
        Qbittorrent.add(url, {title: item.Title || item.title || '', category: 'online'}).catch(() => {})
        if(onTrack) try { onTrack(hash, true) } catch(e){}
        startPolling(hash)
    })
}

export default {
    sendToQbit,
    qbitWatch
}
