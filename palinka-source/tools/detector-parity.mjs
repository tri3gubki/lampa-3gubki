// Паритет детекторов ФРОНТ ↔ БЭКЕНД.
//
// Детекторы качества/источника/диска/HDR продублированы в двух языках:
//   FE: src/interaction/torrents_modal/{release,shared}.js
//   BE: palinkacore internal/indexers/cardigann/quality.go
// Они ОБЯЗАНЫ совпадать: бэк гейтит резолв по qualityKey/isDiscImage/source,
// фронт по detectQuality/isDiscImage/source — рассинхрон = тихая потеря recall
// или мусор в выдаче. Этот харнесс прогоняет КАНОНИЧЕСКИЕ векторы (те же, что
// Go-тесты quality_test.go) через РЕАЛЬНЫЙ release.js + shared.js и падает при
// расхождении ожидаемого.
//
// Контракт при правке детектора: меняешь release.js/shared.js — меняешь
// quality.go (и наоборот), затем гоняешь ОБА:
//   node tools/detector-parity.mjs
//   (cd ~/dev/palinkacore && go test ./internal/indexers/cardigann)
//
// Запуск: node tools/detector-parity.mjs

import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC = join(__dirname, '../src/interaction/torrents_modal')

// release.js — чистый модуль, импортируем напрямую.
const Release = (await import(join(SRC, 'release.js'))).default

// shared.js импортирует Release + Storage — стрипаем импорты, инжектим оба
// (Storage.field → '' ⇒ дефолтный профиль). Даёт доступ к РЕАЛЬНОМУ detectQuality.
function loadShared(){
    let src = readFileSync(join(SRC, 'shared.js'), 'utf8')
    src = src.replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    const Storage = { field: () => '', cache: (n, m, e) => e }
    return new Function('Release', 'Storage', src)(Release, Storage)
}
const Shared = loadShared()

// qualityKey бэка ↔ detectQuality фронта ('' ↔ null).
function qk(title){ return Shared.detectQuality(title) || '' }

let fails = 0
function check(label, got, want){
    const ok = got === want
    if(!ok) fails++
    if(!ok || process.env.VERBOSE) console.log(`${ok ? '✓' : '✗ FAIL'} ${label}: ${JSON.stringify(got)}${ok ? '' : ' (want ' + JSON.stringify(want) + ')'}`)
}

// === Векторы — зеркало quality_test.go (qualityKey/releaseSource/isDiscImage) ===

// qualityKey / detectQuality
const QK = {
    'Дюна / 2024 / WEB-DL 2160p, HDR10, Dolby Vision': '4khdr',
    'Дюна / UHD BDRemux 2160p':                        'remux', // remux → отдельный бакет (вне разрешения)
    'Movie 2024 Remux 1080p HDR10':                    'remux', // remux независимо от HDR/разрешения
    'Old 2010 / DVD-Remux':                            'sd',    // SD-remux НЕ в "remux", → sd
    'Movie 2024 WEB-DL (1080p)':                       '1080',
    'Show 2024 BDRip 720p':                            '720',  // BDRip (сжатый) — обычный, НЕ remux
    'Old 2010 / 480p':                                 'sd',
    'Old 2010 / DVDRip':                               'sd',   // isSD-фоллбэк
    'Film / WEB-DLRip-AVC':                            '720',  // WEB-DLRip = HD-рип (720-тир), НЕ sd (фикс 2026-07-02)
    'Интерстеллар / 2014 / BDRip':                     '720',  // нет разрешения, но source=bluray → HD-класс (фикс Шрека)
    'Movie 2024 (some release)':                       '',
    'Movie 2024 2160p No HDR':                         '4k',   // «No HDR» != HDR (1.2)
    'Movie 2024 2160p без HDR':                        '4k',
    'Movie 2024 2160p HDR10':                          '4khdr',
}
for(const [t, want] of Object.entries(QK)) check(`detectQuality(${t})`, qk(t), want)

// source
const SRC_T = {
    'Дюна / UHD BDRemux 2160p, HDR10': 'remux',
    'Movie 2024 BDRip 1080p':          'bluray',
    'Show / Blu-Ray (2160p)':          'bluray',
    'Film 2024 WEB-DL 2160p':          'webdl',
    'Film 2024 WEBRip 1080p':          'webrip',
    'Show / HDTV 1080p':               'hdtv',
    'Old 2010 DVDRip':                 'dvd',
    'Old 2010 HDRip':                  'hdrip',
    'Movie 2024 1080p HEVC':           null,
    'Film 2024 WEB-DLRip 1080p':       'webdl', // /web-?dl/ выигрывает над rip (как и в Go)
}
for(const [t, want] of Object.entries(SRC_T)) check(`source(${t})`, Release.source(t), want)

// isDiscImage (вкл. фикс пробела перед Rip — 1.1)
const DISC_TRUE = ['Дюна / 2024 / 4K HEVC HDR / Blu-Ray (2160p)', 'Movie 2024 BDMV', 'Film / ISO / UHD BD', 'Кино / Full Blu-Ray', 'X / BD66']
const DISC_FALSE = ['Дюна / 2024 / Blu-Ray Remux (2160p)', 'Movie 2024 BDRip (1080p)', 'Film 2024 WEB-DL (2160p)', 'Movie 2024 Blu-Ray Rip 1080p', 'Film 2024 BD Rip 720p', 'Show 2024 WEB DL 2160p', 'Оппенгеймер / Oppenheimer (2023) 1080p BluRay x264-SPARKS', 'Movie (2022) 2160p BluRay x265 10bit']
for(const t of DISC_TRUE)  check(`isDiscImage(${t})`, Release.isDiscImage(t), true)
for(const t of DISC_FALSE) check(`isDiscImage(${t})`, Release.isDiscImage(t), false)

// isHDR (вкл. негацию «No HDR» — 1.2)
check('isHDR(No HDR)', Release.isHDR('Movie 2160p No HDR'), false)
check('isHDR(без HDR)', Release.isHDR('Movie 2160p без HDR'), false)
check('isHDR(HDR10)', Release.isHDR('Movie 2160p HDR10'), true)
check('isHDR(Dolby Vision)', Release.isHDR('Movie HDR10+ Dolby Vision'), true)

console.log(fails === 0
    ? `\n✅ Паритет детекторов FE↔BE: все ${Object.keys(QK).length + Object.keys(SRC_T).length + DISC_TRUE.length + DISC_FALSE.length + 4} вектора прошли.`
    : `\n❌ ${fails} расхождений — синхронизируй release.js/shared.js с quality.go (и наоборот).`)
process.exit(fails === 0 ? 0 : 1)
