import TMDB from '../../../core/api/sources/tmdb'
import TMDBApi from '../../../core/tmdb/tmdb'
import Template from '../../template'

export default {
    onInit: function(){
        this.getPosterPath = ()=>{
            let src = ''
                
            if(this.params.style.name == 'wide' && this.data.backdrop_path) src = TMDB.img(this.data.backdrop_path, 'w780')
            else if(this.params.style.name == 'collection' && this.data.backdrop_path) src = TMDB.img(this.data.backdrop_path, 'w500')
            // w342 для ленточных карточек (~230px на 1080p): вдвое меньше байт,
            // чем глобальный w500; страница фильма форсит /w500 сама (full/start.js).
            else if(this.data.poster_path)  src = TMDB.img(this.data.poster_path, 'w342')
            else if(this.data.profile_path) src = TMDB.img(this.data.profile_path, 'w342')
            else if(this.data.poster)       src = String(this.data.poster).replace(/\/t\/p\/w\d+\//, '/t/p/w342/')
            else if(this.data.img)          src = String(this.data.img).replace(/\/t\/p\/w\d+\//, '/t/p/w342/')
            else                            src = './img/img_broken.svg'

            return src
        }
    },
    onCreate: function(){
        this.html    = Template.js('card')
        this.img     = this.html.find('.card__img') || {}

        this.img_errors = 0

        this.html.addClass('card--loaded')

        this.img.onerror = ()=>{
            let load_src = this.img.src

            console.log('Img','noload', load_src)

            TMDBApi.broken(load_src)

            this.img_errors++

            clearTimeout(this.img_timer)

            if(this.img_errors > 3){
                this.img.src = './img/img_broken.svg'

                $(this.img).after(Template.elem('div', {class: 'card__img-broken', children: [
                    Template.elem('div', {children: [
                        Template.elem('div', {text: load_src.split('?')[0]})
                    ]})
                ]}))

                this.img.onerror = ()=>{}
            }
            else{
                this.img_timer_next = setTimeout(()=>{
                    let next_src = this.getPosterPath()

                    if(next_src == load_src) this.img.onerror()
                    else this.img.src = next_src
                }, 2000)
            }
        }

        this.html.card_data = this.data

        this.html.find('.card__title')?.text(this.data.title || '')

        this.html.on('visible',this.emit.bind(this, 'visible'))
    },

    onVisible: function(){
        let src = this.getPosterPath()

        this.img_timer = setTimeout(()=>{
            this.img.onerror()
        }, 1000 * 15)

        this.img.onload = ()=>{
            clearTimeout(this.img_timer)
            clearTimeout(this.img_timer_next)
        }

        this.img.src =  src

        this.emit('update')
    },

    onDestroy: function(){
        this.img.onerror = ()=>{}
        this.img.onload = ()=>{}

        clearTimeout(this.img_timer)
        clearTimeout(this.img_timer_next)

        this.img.src = ''
    }
}