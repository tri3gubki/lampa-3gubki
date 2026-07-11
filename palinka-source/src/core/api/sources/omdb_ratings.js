import Storage from '../../storage/storage'
import Utils from '../../../utils/utils'
import Reguest from '../../../utils/reguest'

/**
 * Рейтинги IMDb / Rotten Tomatoes / Metacritic по imdb_id карточки — из OMDb
 * через PalinkaCore-прокси (`/lc/api/v1/ratings`). Болт-он: TMDB-карточка несёт
 * imdb_id, но не IMDb/RT-рейтинг, и слоты rate--imdb/rate--rt на карточке пустые.
 * Ключ OMDb хранится в бэке (env, не в git); без ключа возвращается {} → рейтинги
 * просто не показываются. Своя Reguest-инстанция, не мешает поиску.
 */

let network = new Reguest()

function get(imdbId, done){
    let base = Utils.checkEmptyUrl(Storage.field('prowlarr_url') || '')
    if(!base || !imdbId) return done(null)

    // ВАЖНО: не Utils.buildUrl — он срежет префикс /lc. Склеиваем вручную.
    let u = base.replace(/\/+$/, '') + '/api/v1/ratings?imdb=' + encodeURIComponent(imdbId)

    network.timeout(9000)
    network.native(u, (json)=>{
        done(json && (json.imdb || json.rt || json.metacritic) ? json : null)
    }, ()=>{ done(null) })
}

function clear(){ network.clear() }

export default { get, clear }
