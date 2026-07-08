/**
 * Перф-тиры интерфейса: вешает на body класс perf--high / perf--mid / perf--low.
 *
 * Значения токенов (blur, тени, длительности) переопределяются в _tokens.scss
 * по этим классам — компоненты о тирах не знают. JS-потребители (фоновый
 * bokeh в background.js) спрашивают tier().
 *
 * Режим ЗАШИТ на low (владелец, 2026-07-04): минимум эффектов везде.
 */

let current = ''

function detect(){
    // ЗАШИТО 'low' (владелец, 2026-07-04): blur/тени/фоновые эффекты не
    // нравятся визуально — минимум на ВСЕХ платформах. Настройка
    // interface_performance убрана из UI (params.js/шаблон); детект по
    // платформе больше не нужен. Вернуть выбор — git-история этого файла.
    return 'low'
}

function apply(){
    let tier = detect()
    if(tier === current) return

    let body = document.body
    body.classList.remove('perf--high', 'perf--mid', 'perf--low')
    body.classList.add('perf--' + tier)
    current = tier
}

function init(){
    apply()

    // Системное «уменьшить движение» — существующий глобальный выключатель
    // анимаций (no--animation глушит все keyframes, animation.scss).
    if(window.matchMedia){
        let rm = window.matchMedia('(prefers-reduced-motion: reduce)')
        let sync = ()=>{ document.body.classList.toggle('no--animation', rm.matches) }
        sync()
        if(rm.addEventListener) rm.addEventListener('change', sync)
    }
}

/**
 * Текущий тир ('high' | 'mid' | 'low') — для JS-потребителей (bokeh и т.п.).
 */
function tier(){
    return current || detect()
}

export default { init, tier }
