import Activity from '../../../activity/activity'

export default {
    onLeft: function(){
        // Левый край строки: остаёмся в её границах (владелец, 2026-07-04) —
        // раньше фокус улетал в трей (переходник снесённого левого меню).
        // Покинуть строку можно только вверх/вниз.
    },

    onBack: function(){
        Activity.backward()
    }
}