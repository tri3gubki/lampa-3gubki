import WatchedHistory from '../../../interaction/watched_history'

/**
 * Плашка «история просмотра» на карточке + гидрация серверной истории
 * (/api/v1/history → кэш online_watched_last, его читают галочки карточек).
 * Болт-он-хендлер стартового компонента — как Ratings; ядро не трогаем.
 * BUGS.md №11: модуль был оторван при рефакторе full/start — переподключён
 * 2026-07-04. Писатель отметок — Torrent.playLocal (interaction/torrent.js).
 */

export default {
    onCreate: function(){
        if(!this.card) return
        // Только сериалы: у фильмов сезона/серии нет, а «смотрел/не смотрел»
        // видно по галочке и полосе прогресса — плашка была бы шумом.
        if(!(this.card.number_of_seasons || this.card.first_air_date)) return

        this.watched_history = new WatchedHistory(this.card)

        let buttons = this.html.find('.full-start-new__buttons')
        if(buttons.length) buttons.after(this.watched_history.render(false))
    },
    onDestroy: function(){
        this.watched_history = null
    }
}
