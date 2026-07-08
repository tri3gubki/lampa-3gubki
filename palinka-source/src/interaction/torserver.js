import Storage from '../core/storage/storage'
import Utils from '../utils/utils'
import Request from '../utils/reguest'
import EpisodeParser from '../utils/episodes_parser'

// W6.3: TorrServer-обвязка (my/add/hash/files/drop/remove/connected/stream и
// окно ошибок) снесена вместе со старым путём «Смотреть» — раздачи добавляются
// через qbit-эмуляцию (interaction/qbittorrent.js). Остались только утилиты,
// которые использует qbit-путь:
//  • ip()/url() — базовый адрес бэкенда ('/lc'); по нему преload-гейт
//    (torrent.js) и плеер (player.js) опознают «наш» стрим-URL;
//  • cache()   — статистика буфера для инфо-панели плеера (player/info.js);
//  • parse()   — № сезона/серии и ключ Timeline из имени файла.

let network = new Request()

function url(){
    let u = ip()

    return u ? Utils.checkEmptyUrl(u) : u
}

function ip(){
    let one = Storage.get('torrserver_url')
    let two = Storage.get('torrserver_url_two')

    return Storage.field('torrserver_use_link') == 'two' ? two || one : one || two
}

function cache(hash, success, fail){
    let data = JSON.stringify({
        action: 'get',
        hash: hash
    })

    network.silent(url()+'/cache', success, fail, data)
}

function parse(data){
    let result = EpisodeParser.parse(data)
        result.hash = Utils.hash(result.hash_string)

    return result
}

export default {
    url,
    ip,
    cache,
    parse
}
