// Версия и github-fallback. CUB / mirrors / qr — выпилены.

let object = {
    css_version: '3.1.8',
    app_version: '3.1.8',
}

Object.defineProperty(object, 'app_digital', { get: ()=> parseInt(object.app_version.replace(/\./g,'')) })
Object.defineProperty(object, 'css_digital', { get: ()=> parseInt(object.css_version.replace(/\./g,'')) })


export default object
