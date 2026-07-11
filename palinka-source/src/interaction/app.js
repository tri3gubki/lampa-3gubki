import Platform from '../core/platform'
import Android from '../core/android'
import Manifest from '../core/manifest'
import Utils from '../utils/utils'
import Controller from '../core/controller'
import Modal from './modal'
import Lang from '../core/lang'
import LoadingProgress from './loading_progress'

function close(){
    if(Platform.is('apple_tv')) window.location.assign('exit://exit');
    if(Platform.is('webos') && typeof window.close == 'function') window.close()
    if(Platform.is('android')) Android.exit()
    if(Platform.is('noname')) window.history.back()
}

function loadStyle(){
    /** Start - для orsay одни стили, для других другие */
    let old_css = $('link[href="css/app.css"]')

    if(window.palinka_settings.fix_widget || old_css.length){
        LoadingProgress.status('PutStyle ' + Manifest.css_version)

        Utils.putStyle([
            './css/app.css?v' + Manifest.css_version
        ],()=>{
            old_css.remove()
        },()=>{

        })
    }
}

function modalClose(){
    let controller = Controller.enabled().name

    Modal.open({
        title: '',
        align: 'center',
        zIndex: 300,
        html: $('<div class="about">'+Lang.translate('close_app_modal')+'</div>'),
        buttons: [
            {
                name: Lang.translate('settings_param_no'),
                onSelect: ()=>{
                    Modal.close()

                    Controller.toggle(controller)
                }
            },
            {
                name: Lang.translate('settings_param_yes'),
                onSelect: ()=>{
                    Modal.close()

                    Controller.toggle(controller)

                    close()
                }
            }
        ]
    })
}

export default {
    close,
    loadStyle,
    modalClose
}