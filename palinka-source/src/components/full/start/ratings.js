import OmdbRatings from '../../../core/api/sources/omdb_ratings'

/**
 * Заполняет рейтинги IMDb / Rotten Tomatoes / Metacritic на карточке из OMDb
 * (через PalinkaCore по card.imdb_id). Слоты в шаблоне уже есть (rate--imdb пустой
 * у форка, т.к. TMDB их не даёт; rate--rt/rate--mc добавлены). Болт-он-хендлер
 * стартового компонента — как Torrents; ядро Palinka не трогаем.
 */

export default {
    onCreate: function(){
        let card = this.card
        let html = this.html
        if(!card || !card.imdb_id) return

        OmdbRatings.get(card.imdb_id, (r)=>{
            if(!r || !html) return
            if(r.imdb)       html.find('.rate--imdb').removeClass('hide').find('> div').eq(0).text(r.imdb)
            if(r.rt)         html.find('.rate--rt').removeClass('hide').find('> div').eq(0).text(r.rt)
            if(r.metacritic) html.find('.rate--mc').removeClass('hide').find('> div').eq(0).text(r.metacritic)
        })
    }
}
