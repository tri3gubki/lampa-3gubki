import TimelineHash from './timeline_hash'

function parse(data){
    let result = {
        hash_string: '',
        season: null,
        episode: null,
        serial: !!data.movie.number_of_seasons
    }

    let regexps = [
        [/\bs(\d+)\.?ep?(\d+)\b/i, 'season', 'episode'],
        [/\b(\d{1,2})[x\-](\d+)\b/i, 'season', 'episode'],
        [/\bs(\d{2})(\d{2,3})\b/i, 'season', 'episode'],
        [/season (\d+) episode (\d+)/i, 'season', 'episode'],
        [/сезон (\d+) серия (\d+)/i, 'season', 'episode'],
        [/(\d+) season (\d+) episode/i, 'season', 'episode'],
        [/(\d+) сезон (\d+) серия/i, 'season', 'episode'],
        [/episode (\d+)/i, 'episode'],
        [/серия (\d+)/i, 'episode'],
        [/(\d+) episode/i, 'episode'],
        [/(\d+) серия/i, 'episode'],
        [/season (\d+)/i, 'season'],
        [/сезон (\d+)/i, 'season'],
        [/(\d+) season/i, 'season'],
        [/(\d+) сезон/i, 'season'],
        [/\bs(\d+)\b/i, 'season'],
        [/\bep?\.?(\d+)\b/i, 'episode'],
        [/\b(\d{1,3}) of (\d+)/i, 'episode'],
        [/\b(\d{1,3}) из (\d+)/i, 'episode'],
        [/ - (\d{1,3})\b/i, 'episode'],
        [/\[(\d{1,3})\]/i, 'episode'],
        [/(\d+) сер/i, 'episode'],
    ]

    let folder_regexps = [
        [/season (\d+)/i, 'season'],
        [/сезон (\d+)/i, 'season'],
        [/(\d+) season/i, 'season'],
        [/(\d+) сезон/i, 'season'],
        [/\bs(\d+)\b/i, 'season'],
    ]

    let parts  = data.path.replace(/_/g, ' ').split('/')
    let fname  = parts.pop()
    let folder = parts.pop()

    regexps.forEach(regexp=>{
        let match = fname.match(regexp[0])

        if(match){
            let arr = regexp.slice(1)

            arr.forEach((a,i)=>{
                let v = match[i + 1]

                if(v && result[a] == null) result[a] = parseInt(v)
            })
        }
    })

    if(folder && result.season == null){
        folder_regexps.forEach(regexp=>{
            let match = folder.match(regexp[0])

            if(match){
                let arr = regexp.slice(1)

                arr.forEach((a,i)=>{
                    let v = match[i + 1]

                    if(v && result[a] == null) result[a] = parseInt(v)
                })
            }
        })
    }

    // Сезон не распознан из имени файла: сперва ПОДСКАЗКА вызывающего
    // (data.season_hint — окно серий знает выбранный сезон из меты), потом
    // дефолт «1». Иначе пак «Show - 05.mkv» 2-го сезона писал прогресс в ключ
    // tv:id:1:5, а модалка Загрузок читала tv:id:2:5 — полоса досмотра
    // «терялась» между окнами (AUDIT-2026-07-09 F5/R11).
    if(result.season == null && data.season_hint > 0) result.season = data.season_hint
    if(result.season == null) result.season = data.movie.number_of_seasons ? 1 : 0

    if(result.episode == null){
        let match = data.filename.replace(/_/g, ' ').trim().match(/^(\d{1,3})\b/i)

        result.episode = match ? parseInt(match[1]) : 0
    }

    // Ключ прогресса — по TMDB-id (W8, единый на всех путях/устройствах). Формула
    // ОБЯЗАНА совпадать с timeline.js / episode.js / card.js (через timeline_hash).
    // Нет id (ручной торрент без TMDB) → фоллбэк на путь (локально, без кросс-синка).
    if (data.movie && data.movie.id) {
        if (data.movie.number_of_seasons) {
            result.hash_string = TimelineHash.episodeStr(data.movie.id, result.season, result.episode)
        } else {
            result.hash_string = TimelineHash.movieStr(data.movie.id)
        }
    } else {
        result.hash_string = data.path
    }

    return result
}


export default {
    parse
}