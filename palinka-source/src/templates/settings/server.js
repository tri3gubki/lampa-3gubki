// external/PalinkaCore-only: адрес TorrServer авто-настроен на /lc (поле URL и
// тумблер internal_torrclient убраны). Остались только опции стриминга
// (сохранять в БД / преднагрузка) — у обеих есть дефолты в params.js.
let html = `<div>
    <div class="settings-param-title"><span>#{settings_server_additionally}</span></div>

    <div class="settings-param selector" data-type="toggle" data-name="torrserver_savedb">
        <div class="settings-param__name">#{settings_server_base}</div>
        <div class="settings-param__value"></div>
        <div class="settings-param__descr">#{settings_server_base_descr}</div>
    </div>

    <div class="settings-param selector" data-type="toggle" data-name="torrserver_preload">
        <div class="settings-param__name">#{settings_server_preload}</div>
        <div class="settings-param__value"></div>
        <div class="settings-param__descr">#{settings_server_preload_descr}</div>
    </div>
</div>`

export default html
