import Template from "../../interaction/template"
import Controller from '../../core/controller'
import Utils from '../../utils/utils'
import Lang from '../../core/lang'
import Emit from '../../utils/emit'
import TMDB from '../../core/api/sources/tmdb'
import Warning from '../../interaction/warning'
import Modal from '../../interaction/modal'
import Storage from '../../core/storage/storage'

class Descriptiopn extends Emit{
    constructor(data) {
        super()

        this.data = data
        this.card = data.movie

        this.emit('init')
    }
    
    create(){
        this.html = Template.get('items_line',{title: Lang.translate('full_detail')})

        let countries = TMDB.parseCountries(this.card)
        let date      = (this.card.release_date || this.card.first_air_date || '') + ''

        this.body = Template.get('full_descr',{
            text: (this.card.overview || Lang.translate('full_notext')) + '<br><br>',
            relise: date.length > 3 ? Utils.parseTime(date).full : date.length > 0 ? date : Lang.translate('player_unknown'),
            budget: '$ ' + Utils.numberWithSpaces(this.card.budget || 0),
            countries: countries.join(', ')
        })

        if(!this.card.budget) $('.full--budget', this.body).remove()
        if(!countries.length) $('.full--countries', this.body).remove()

        this.body.find('.selector').on('hover:focus hover:enter hover:hover hover:touch',(e)=>{
            this.last = e.target
        })

        // 18+ баннер «Взрослый контент» + модалка-гейт УБРАНЫ (функционал
        // отключён, см. full.js — card.adult всегда false).

        this.html.find('.items-line__body').append(this.body)

        this.emit('create')
    }

    toggle(){
        let controller = {
            link: this,
            toggle: ()=>{
                Controller.collectionSet(this.render())
                Controller.collectionFocus(this.last, this.render())

                this.emit('toggle')
            },
            update: ()=>{},
            right: ()=>{
                Navigator.move('right')
            },
            left: ()=>{
                if(Navigator.canmove('left')) Navigator.move('left')
                else this.emit('left')
            },
            down: ()=>{
                if(Navigator.canmove('down')) Navigator.move('down')
                else this.emit('down')
            },
            up: ()=>{
                if(Navigator.canmove('up')) Navigator.move('up')
                else this.emit('up')
            },
            back: this.emit.bind(this, 'back')
        }

        this.emit('controller', controller)

        Controller.add('full_descr', controller)

        Controller.toggle('full_descr')
    }

    render(js){
        return js ? this.html[0] : this.html
    }

    destroy(){
        this.body.remove()
        this.html.remove()

        this.emit('destroy')
    }
}

export default Descriptiopn