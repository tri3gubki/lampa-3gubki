function init(){
    // hls.js / dash.js грузит по требованию сам плеер (player/video.js);
    // qrcode/vast удалены генеральной уборкой 2026-07-04 (ноль вызовов:
    // Utils.qrcode никто не звал, vast — рекламный стандарт, не наш случай).
    // init оставлен как точка для будущих отложенных библиотек.
}

export default {
    init
}
