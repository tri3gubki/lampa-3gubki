/**
 * fetch с таймаутом через Promise.race-паттерн: AbortController отсутствует
 * на старых ТВ-WebKit (Apple TV/webOS), поэтому запрос не отменяется, а
 * промис просто режектится по таймеру (для idempotent-вызовов это ок).
 * Единственная общая копия (была продублирована в 5 модулях — фаза 4).
 *
 * @param {string} url
 * @param {object} [options] — стандартные опции fetch
 * @param {number} [ms=8000] — таймаут; для тяжёлых операций (add/delete) 15000
 */
export default function fetchTO(url, options, ms){
    return new Promise((resolve, reject) => {
        let timer = setTimeout(() => reject(new Error('timeout')), ms || 8000)
        fetch(url, options).then(
            (r) => { clearTimeout(timer); resolve(r) },
            (e) => { clearTimeout(timer); reject(e) }
        )
    })
}
