import TorrentsMovieModal from '../../../interaction/torrents_modal/movie'
import TorrentsSeriesModal from '../../../interaction/torrents_modal/series'

export default {
    onCreate: function(){
        let self    = this
        let button  = this.html.find('.view--torrent')        // «Смотреть» (зелёная делегирует сюда)
        let listBtn = this.html.find('.view--torrent-list')   // «☰ Раздачи»

        // Сериал (есть .name/.original_name) → series-модалка (выбор сезона);
        // аниме тоже сериал. Фильм/мультфильм/аниме-фильм → movie-модалка.
        let isSeries = !!(this.card.name || this.card.original_name)
        let Modal    = isSeries ? TorrentsSeriesModal : TorrentsMovieModal

        // Парсер всегда включён — кнопки доступны, если торренты разрешены в сборке.
        if(window.palinka_settings.torrents_use){
            button.addClass('selector').removeClass('hide')
            listBtn.addClass('selector').removeClass('hide')
        }

        // Поиск стартует ТОЛЬКО по нажатию кнопки — НЕ авто-префетчем при открытии
        // карточки. Раньше через 1.2с после входа на страницу шёл фоновый поиск (для
        // мгновенного «Смотреть»), но это дёргало трекеры на каждое открытие карточки
        // (даже без намерения смотреть) → лишняя нагрузка/троттл RuTracker. Теперь
        // первое открытие модалки делает поиск само (со спиннером), результат
        // кэшируется в SearchCache → повторное «Смотреть»↔«Раздачи» того же тайтла
        // мгновенно.

        // Кнопка-якорь: меню качества (фильмы) всплывает поповером НАД ней, без
        // затемнения. watch → видимая зелёная «Смотреть» (.button--play; фоллбэк —
        // сам .view--torrent), browse → кнопка «Раздачи». Сериалы якорь игнорируют
        // (их модалка без изменений).
        let watchAnchor = ()=> (self.html.find('.button--play')[0] || button[0])

        // «Смотреть» (watch): сезон (сериал, если >1) → качество (если >1 и в
        // настройке «Спрашивать») → авто-плей лучшей раздачи. Заданное в настройке
        // качество пропускает шаг качества.
        button.on('hover:enter', ()=> Modal.open(self.card, {mode: 'watch', anchor: watchAnchor()}))

        // «☰ Раздачи» (browse): полный ручной выбор — сезон → качество → список.
        listBtn.on('hover:enter', ()=> Modal.open(self.card, {anchor: listBtn[0]}))
    }
}
