import Arrays from '../../../../utils/arrays'
import Layer from '../../../../core/layer'
import Controller from '../../../../core/controller'
import Platform from '../../../../core/platform'

export default {
    onInit: function(){
        this.items      = []
        this.loaded     = []
        this.active     = 0
        this.limit_view = Platform.screen('tv') ? 1 : 6
    },

    onDown: function(){
        let prev = this.active

        this.active = Math.min(this.active + 1, this.items.length - 1)

        let line = this.items[this.active]

        // зашли на НОВУЮ строку сверху → целимся в её заголовок (если он кликабелен;
        // строка без заголовка просто сфокусирует карточки, head_target игнорится).
        if(line) line.head_target = (this.active !== prev)

        line.toggle()
    },

    onUp: function(){
        this.active--

        if(this.active < 0){
            this.active = 0

            Controller.toggle('head')
        }
        else{
            // вверх на предыдущую строку → на её КАРТОЧКИ (не на заголовок)
            let line = this.items[this.active]

            if(line) line.head_target = false

            line.toggle()
        }
    },

    onAppend: function(item){
        item.use({
            onDown: this.emit.bind(this, 'down'),
            onUp: this.emit.bind(this, 'up'),
            onBack: this.emit.bind(this, 'back'),
            onLeft: this.emit.bind(this, 'left'),
            onActive: ()=>{
                this.active = this.items.indexOf(item)
            },
            onToggle: ()=>{
                // «Липкая шапка» Главной (редизайн 2026-07-04): фокус на
                // Популярном или строке вкладок держит страницу в исходном
                // положении (возврат к верху) — скролл начинается только со
                // строк НИЖЕ вкладок.
                let t = item.data && item.data.params && item.data.params.type
                if(t === 'home-popular' || t === 'home-tabs') this.scroll.reset()
                else this.scroll.update(item.render(true))
            }
        })

        this.fragment.appendChild(item.render(true))

        this.items.push(item)
    },

    onPushLoaded: function(){
        let add = this.loaded.shift()

        if(add && add.length){
            this.frament = document.createDocumentFragment()

            add.forEach(this.emit.bind(this, 'createAndAppend'))

            this.scroll.append(this.fragment)

            Layer.visible(this.scroll.render(true))
        }
    },

    onResize: function(){
        if(this.items[this.active]) this.scroll.update(this.items[this.active].render(true))
    },

    onCreate: function(){
        this.scroll.onWheel = (step)=>{
            this.emit(step > 0 ? 'down' : 'up')
        }

        this.scroll.onAnimateEnd = ()=>{
            this.emit('pushLoaded')
        }
    },

    // Смена вкладки Главной: строки ниже index уничтожаются, новые
    // достраиваются тем же конвейером createAndAppend. Активная строка
    // (вкладки) остаётся в фокусе — никакой полной перерисовки.
    onReplaceFrom: function(index, data){
        let removed = this.items.splice(index)
        Arrays.destroy(removed)

        this.active = Math.min(this.active, this.items.length - 1)

        this.fragment = document.createDocumentFragment()

        ;(data || []).forEach(this.emit.bind(this, 'createAndAppend'))

        this.scroll.append(this.fragment)

        Layer.visible(this.scroll.render(true))
    },

    onBuild: function(data){
        this.fragment = document.createDocumentFragment()

        data.forEach(this.emit.bind(this, 'createAndAppend'))

        this.scroll.append(this.fragment)

        Layer.visible(this.scroll.render(true))
    },

    onDestroy: function(){
        Arrays.destroy(this.items)
    }
}