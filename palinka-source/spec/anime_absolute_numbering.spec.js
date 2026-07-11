// Сквозная нумерация долгих аниме (репорт «Ван-Пис» 2026-07-02): скобочные
// диапазоны серий обязаны парситься, а одноимённый live-action (Netflix
// «Ван-Пис» 2023 с явным «Сезон: 1») не должен просачиваться в сезоны аниме.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import Release from '../src/interaction/torrents_modal/release.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
// shared.js тянет Storage движка — грузим как в спеках рядом (Function-обёртка).
function loadShared(){
    let code = readFileSync(join(__dirname, '../src/interaction/torrents_modal/shared.js'), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/export default[\s\S]*$/m, 'return { filterSeries };')
    return new Function('Release', 'Storage', 'Lang', code)(
        Release, { field: () => '' }, { translate: k => k })
}

describe('parseSeasonEpisode: скобочные диапазоны серий', () => {
    it('«[1061-1112 из ХХХ]» → серии 1061-1112', () => {
        let pe = Release.parseSeasonEpisode('Ван-Пис / One Piece [TV] [1061-1112 из ХХХ] [RUS(int), JAP+Sub] [1999, WEB-DL] [720p]')
        expect(pe.episode).toEqual({ from: 1061, to: 1112 })
    })
    it('«[680-750 из ?]» → серии 680-750', () => {
        let pe = Release.parseSeasonEpisode('Ван-Пис / One Piece (Уда Коносукэ) [TV] [680-750 из ?] [1999, HDTVRip]')
        expect(pe.episode).toEqual({ from: 680, to: 750 })
    })
    it('голый «[911-970]» → серии 911-970', () => {
        let pe = Release.parseSeasonEpisode('Ван-Пис / One Piece [TV] [911-970] [RUS(int), JAP+Sub] [1999, HDTVRip]')
        expect(pe.episode).toEqual({ from: 911, to: 970 })
    })
    it('составной диапазон «[207-256, 258-272 из ?]» → серии 207-272', () => {
        let pe = Release.parseSeasonEpisode('Ван Пис / One Piece [TV] [207-256, 258-272 из ?] [JAP+Sub] [1999, HDTVRip]')
        expect(pe.episode).toEqual({ from: 207, to: 272 })
    })

    it('добавка спецвыпусков «[1021-1060+3 из ХХХ]» → серии 1021-1060 (не 3-1060)', () => {
        let pe = Release.parseSeasonEpisode('Ван-Пис / One Piece [TV+Special] [1021-1060+3 из ХХХ] [RUS(int)] [1999, WEB-DL]')
        expect(pe.episode).toEqual({ from: 1021, to: 1060 })
    })

    it('годы «[2013-2019, BDRip]» — НЕ серии', () => {
        let pe = Release.parseSeasonEpisode('Шоу / Show / Сезоны: 1-3 [2013-2019, BDRip]')
        expect(pe.episode).toBeNull()
    })
})

describe('filterSeries: live-action не лезет в сезоны аниме', () => {
    const S = loadShared()
    const T = (title, seeders) => ({ Title: title, Seeders: seeders || 20 })
    const titles = ['Ван-Пис', 'One Piece']
    const NETFLIX = T('Большой куш / Ван-Пис / One Piece / Сезон: 1 / Серии: 1-8 из 8 (Марк Йобст) [2023, США, фэнтези, WEB-DL 1080p]')
    const ANIME_S1 = T('Ван-Пис / One Piece [TV] [1-61 из ХХХ] [RUS(int), JAP+Sub] [1999, приключения, WEB-DL] [1080p]')

    it('аниме-сезон 1 (1999): Netflix 2023 отсечён, сквозной диапазон 1-61 прошёл', () => {
        let out = S.filterSeries([NETFLIX, ANIME_S1], 1, 1999, titles,
            { anim: 1, jp: true, absStart: 1, absEnd: 61 })
        let names = out.map(x => x.Title)
        expect(names.some(t => t.indexOf('Марк Йобст') >= 0)).toBe(false)
        expect(names.some(t => t.indexOf('[1-61') >= 0)).toBe(true)
    })

    it('перепаковка арки с внутренней нумерацией не лезет в ранний сезон (год выпуска > сезона)', () => {
        let out = S.filterSeries([
            T('Ван-Пис: Остров Рыболюдей / One Piece Log: Fish-Man Island Saga [1-19 из 19] [JAP+Sub] [2011, приключения, WEB-DL]')
        ], 1, 1999, titles, { anim: 1, jp: true, absStart: 1, absEnd: 61 })
        expect(out.length).toBe(0)
    })

    it('сквозной хвост попадает в ПОЗДНИЙ сезон (год старта франшизы не мешает)', () => {
        let out = S.filterSeries([
            T('Ван-Пис / One Piece [TV] [1061-1112 из ХХХ] [RUS(int), JAP+Sub] [1999, приключения, WEB-DL] [720p]')
        ], 21, 2018, titles, { anim: 1, jp: true, absStart: 892, absEnd: 1088 })
        expect(out.length).toBe(1)
    })

    it('арочный сезон (Блич TYBW): релиз арки попадает в СВОЙ сезон по имени', () => {
        const CLASSIC = T('Блич / Bleach [TV] [1-366 из 366] [RUS(int), JAP+Sub] [2004, приключения, HDTVRip]')
        const TYBW = T('Блич: Тысячелетняя кровавая война / Bleach: Sennen Kessen-hen [TV] [1-13 из 13] [JAP+Sub] [2022, WEB-DL 1080p]')
        // Сезон 2 = арка: классика не лезет, арка попадает (внутренняя нумерация 1-13).
        let s2 = S.filterSeries([CLASSIC, TYBW], 2, 2022, ['Блич', 'Bleach'],
            { anim: 1, jp: true, absStart: 367, absEnd: 392, seasonName: 'Тысячелетняя кровавая война' })
        expect(s2.length).toBe(1)
        expect(s2[0].Title.indexOf('Тысячелетняя') >= 0).toBe(true)
        // Сезон 1: арка НЕ лезет (её rel по имени шоу ниже порога, arc-имени нет).
        let s1 = S.filterSeries([CLASSIC, TYBW], 1, 2004, ['Блич', 'Bleach'],
            { anim: 1, jp: true, absStart: 1, absEnd: 366 })
        expect(s1.length).toBe(1)
        expect(s1[0].Title.indexOf('[1-366') >= 0).toBe(true)
    })

    it('поздние части сезона НЕ отсекаются годом (АоТ ТВ-4 2020, часть 3 — 2023)', () => {
        let out = S.filterSeries([
            T('Атака титанов ТВ-4 (Часть 3) / Shingeki no Kyojin: The Final Season [2023, WEBRip 1080p] 10 из 10')
        ], 4, 2020, ['Атака титанов', 'Shingeki no Kyojin'], { anim: 1, jp: true, absStart: 60, absEnd: 87 })
        expect(out.length).toBe(1)
    })
})
