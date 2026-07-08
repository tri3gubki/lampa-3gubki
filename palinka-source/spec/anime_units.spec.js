// Структура «сезонов» аниме из фактической выдачи (anime_units.js):
// (а) явные сезоны СВЕРХ TMDB → дополнительные пункты; (б) сезон с ≥2 частями
// → части отдельными пунктами (+ «целиком» при безчастевых раздачах).
// Названия-фикстуры повторяют реальные схемы rutracker/kinozal.
import { describe, it, expect } from 'vitest'
import AnimeUnits from '../src/interaction/torrents_modal/anime_units'

const T = (title, seeders) => ({ Title: title, Seeders: seeders || 10 })
const TITLES = ['Атака титанов', 'Attack on Titan', 'Shingeki no Kyojin']

const tmdb = (n) => {
    let out = []
    for(let i = 1; i <= n; i++) out.push({ number: i, title: 'Сезон ' + i, episodes: 12, year: 2020 + i })
    return out
}

describe('anime_units.analyze', () => {
    it('обычная разметка (сезоны совпали с TMDB) → null, UI не меняется', () => {
        let res = [
            T('Атака титанов / Attack on Titan / Сезон: 1 / Серии: 1-25 из 25 [2013, WEB-DL 1080p]'),
            T('Атака титанов / Attack on Titan / Сезон: 2 / Серии: 1-12 из 12 [2017, WEB-DL 1080p]')
        ]
        expect(AnimeUnits.analyze(res, tmdb(4), TITLES)).toBeNull()
    })

    it('многочастный сезон (ТВ-4 Часть 1/2/3 + целиком) → части отдельными пунктами', () => {
        let res = [
            T('Атака титанов ТВ-4 (Часть 1) / Shingeki no Kyojin: The Final Season [2020, WEBRip 1080p] 16 из 16'),
            T('Атака титанов ТВ-4 (Часть 2) / Shingeki no Kyojin: The Final Season Part 2 [2022, WEBRip 1080p]'),
            T('Атака титанов ТВ-4 (Часть 3) / Shingeki no Kyojin: The Final Season Part 3 [2023, WEBRip 1080p]'),
            T('Атака титанов / Shingeki no Kyojin / Сезон: 4 / Серии: 1-28 из 28 [2020-2023, BDRip 1080p]')
        ]
        let u = AnimeUnits.analyze(res, tmdb(4), TITLES)
        expect(u).not.toBeNull()
        expect(u.parts[4]).toEqual({ parts: [1, 2, 3], whole: true })
        expect(u.extraSeasons).toEqual([])
    })

    it('сезон из выдачи СВЕРХ TMDB (ТВ-5 при 4 в TMDB) → дополнительный пункт', () => {
        let res = [
            T('Атака титанов ТВ-5 / Shingeki no Kyojin TV-5 / Серии: 1-12 [2025, WEB-DL 1080p]'),
            T('Атака титанов / Сезон: 1 / Серии: 1-25 из 25 [2013, WEB-DL 1080p]')
        ]
        let u = AnimeUnits.analyze(res, tmdb(4), TITLES)
        expect(u).not.toBeNull()
        expect(u.extraSeasons).toEqual([5])
    })

    it('одинокая «Часть 1» без прочих частей — НЕ структура (null)', () => {
        let res = [T('Атака титанов ТВ-2 (Часть 1) / Attack on Titan [2017, WEBRip]')]
        expect(AnimeUnits.analyze(res, tmdb(4), TITLES)).toBeNull()
    })

    it('чужие раздачи (низкая релевантность) не участвуют в анализе', () => {
        let res = [
            T('Совсем другое шоу ТВ-7 (Часть 1) [2020]'),
            T('Совсем другое шоу ТВ-7 (Часть 2) [2021]')
        ]
        expect(AnimeUnits.analyze(res, tmdb(2), TITLES)).toBeNull()
    })

    it('многосезонные сборники (1-3 сезоны) игнорируются', () => {
        let res = [T('Атака титанов / Сезоны: 1-3 / Серии: 1-59 [2013-2019, BDRip] полный пак')]
        expect(AnimeUnits.analyze(res, tmdb(4), TITLES)).toBeNull()
    })
})
