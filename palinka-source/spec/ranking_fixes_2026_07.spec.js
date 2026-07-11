// Регрессии AUDIT-2026-07-09 R1–R4 — детекторы и score ранжирования
// (охраняемая зона; процедура: vitest → detector-parity.mjs → search-validate).
import Release from '../src/interaction/torrents_modal/release.js'
import {expect, suite, test} from 'vitest'

suite('R1: «5.1 x264» — это аудио+кодек, а не сезон-эпизод', () => {
    test('тех-хвост DTS 5.1 x264 не превращает сезонник в «серию 264»', () => {
        let t = 'Дом Дракона (2 сезон: 1-8 серии из 8) / House of the Dragon / 2024 / ПМ / WEB-DL (1080p) DTS 5.1 x264'
        let se = Release.parseSeasonEpisode(t)
        // Сезон обязан распознаться веткой «N сезон», а не «1x264».
        expect(se.season && se.season.from).toBe(2)
        expect(se.episode && se.episode.from).not.toBe(264)
        expect(Release.isSingleEpisode(t)).toBe(false)
    })

    test('AAC2.0 x265 тоже не эпизод', () => {
        let se = Release.parseSeasonEpisode('Сёгун / Shogun [2024, 10 из 10] AAC2.0 x265')
        expect(se.episode && se.episode.from).not.toBe(265)
    })

    test('настоящий NxMM-формат по-прежнему парсится', () => {
        let se = Release.parseSeasonEpisode('Breaking Bad 3x07 WEB-DL')
        expect(se.season.from).toBe(3)
        expect(se.episode.from).toBe(7)
    })
})

suite('R2: предлог «по» — не авторская озвучка', () => {
    test('«Идущий по грани» без озвучко-меток не получает avo/hasRus', () => {
        expect(Release.voices('Идущий по грани / Edge Walker (2024) WEB-DL 1080p')).not.toContain('avo')
    })

    test('настоящее АВО распознаётся как раньше', () => {
        expect(Release.voices('Фильм / Movie / 2020 / АВО (Сербин) / BDRip')).toContain('avo')
        expect(Release.voices('Фильм / Movie / 2020 / АП (Живов) / BDRip')).toContain('avo')
    })
})

suite('R3: score тяжёлых монотонен по сидерам (нет клиффа 4↔5)', () => {
    const REMUX = 'Фильм / Movie (2023) BDRemux 2160p Dub'
    const at = (seeders) => Release.score(REMUX, {seeders, sizeBytes: 60 * 1073741824, runtimeMin: 120})

    test('больше сидеров — не хуже балл (3 ≤ 4 ≤ 5 ≤ 10 ≤ 30)', () => {
        let s3 = at(3), s4 = at(4), s5 = at(5), s10 = at(10), s30 = at(30)
        expect(s4).toBeGreaterThanOrEqual(s3)
        expect(s5).toBeGreaterThanOrEqual(s4)   // раньше s5 ПРОВАЛИВАЛСЯ ниже s4 на ~33
        expect(s10).toBeGreaterThanOrEqual(s5)
        expect(s30).toBeGreaterThanOrEqual(s10)
    })
})

suite('R7: сцен-имя BluRay + программный энкодер = рип, не диск', () => {
    test('1080p BluRay x264-GROUP не выкидывается как образ', () => {
        expect(Release.isDiscImage('Оппенгеймер / Oppenheimer (2023) 1080p BluRay x264-SPARKS')).toBe(false)
        expect(Release.isDiscImage('Movie (2022) 2160p BluRay x265 10bit')).toBe(false)
    })
    test('этикетка полного диска с HEVC остаётся диском', () => {
        expect(Release.isDiscImage('Дюна / 2024 / 4K HEVC HDR / Blu-Ray (2160p)')).toBe(true)
    })
})

suite('R12: ext-фильтр — только русская внешняя дорожка', () => {
    test('RUS(int) + ENG(ext) играбелен — не режется', () => {
        expect(Release.isExternalAudio('Фильм / Movie (2020) BDRip 1080p RUS(int), ENG(ext) + Sub')).toBe(false)
    })
    test('RUS(ext) по-прежнему детектится', () => {
        expect(Release.isExternalAudio('Аниме / Anime [RUS(ext), JAP+Sub] WEB-DL 1080p')).toBe(true)
    })
})

async function loadSharedStub(){
    let {readFileSync} = await import('fs')
    let {fileURLToPath} = await import('url')
    let {dirname, join} = await import('path')
    let SRC = join(dirname(fileURLToPath(import.meta.url)), '../src/interaction/torrents_modal')
    const PROFILE = {torr_profile_hdr: 'sdr', torr_profile_voice: 'dub', torr_profile_priority: 'balance', torr_autoplay_quality: 'ask'}
    const StorageStub = {field: k => PROFILE[k], cache: (n, m, e) => e, get: (k, d) => d, set: () => {}}
    let s = readFileSync(join(SRC, 'shared.js'), 'utf8')
        .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    return new Function('Release', 'Storage', s)(Release, StorageStub)
}

suite('R6: SD прячется только за ЖИВЫМ HD (симметрично 720)', () => {
    test('полумёртвый 1080 не скрывает 100-сидовый SD', async () => {
        let Shared = await loadSharedStub()
        let deadHD = {Title: 'Сериал / Show (2005) WEB-DL 1080p', Tracker: 'rutracker', Seeders: 2, Size: 30 * 1073741824, VideoBitrate: 0}
        let liveSD = {Title: 'Сериал / Show (2005) DVDRip', Tracker: 'rutracker', Seeders: 120, Size: 4 * 1073741824, VideoBitrate: 0}
        let keys = Shared.bucketize([deadHD, liveSD], 10).map(b => b.key)
        expect(keys).toContain('sd')
    })

    test('живой 1080 по-прежнему скрывает SD', async () => {
        let Shared = await loadSharedStub()
        let liveHD = {Title: 'Сериал / Show (2005) WEB-DL 1080p', Tracker: 'rutracker', Seeders: 60, Size: 30 * 1073741824, VideoBitrate: 0}
        let sd     = {Title: 'Сериал / Show (2005) DVDRip', Tracker: 'rutracker', Seeders: 120, Size: 4 * 1073741824, VideoBitrate: 0}
        let keys = Shared.bucketize([liveHD, sd], 10).map(b => b.key)
        expect(keys).not.toContain('sd')
    })
})

suite('R8: _best сбрасывается по всему бакету, не только по топ-срезу', () => {
    test('повторный bucketize не оставляет вторую ★ за пределами топа', async () => {
        let Shared = await loadSharedStub()
        let items = []
        for(let i = 0; i < 6; i++){
            items.push({Title: 'Фильм / Movie (2023) WEB-DL 1080p Dub #' + i, Tracker: 'rutracker', Seeders: 50 - i, Size: 8 * 1073741824, VideoBitrate: 0})
        }
        // Первый прогон: ★ на лидере. Симулируем «залипание» — руками ставим
        // _best хвостовому элементу (как от прошлого bucketize с другим сортом).
        Shared.bucketize(items, 3)
        items[5]._best = true
        let buckets = Shared.bucketize(items, 3)
        let all = buckets.find(b => b.key === '1080').all || buckets.find(b => b.key === '1080').items
        expect(all.filter(it => it._best).length).toBe(1)
    })
})

suite('«Голые» однофамильцы не лезут в сезонную выдачу (валидация 2026-07-10)', () => {
    const GB = 1073741824
    async function filterS1(items, titles){
        let Shared = await loadSharedStub()
        return Shared.filterSeries(items, 1, 0, titles, {})
    }

    test('фильм-однофамилец без признаков сериальности режется (Кокаиновый медведь у «Медведя»)', async () => {
        let out = await filterS1([
            {Title: 'Кокаиновый медведь / Cocaine Bear (Элизабет Бэнкс) [2023, США, триллер, WEB-DL 2160p HDR] Dub', Tracker: 'rutracker', Seeders: 16, Size: 18.7 * GB, VideoBitrate: 0},
            {Title: 'Мои друзья / Amici miei / My Friends (Марио Моничелли) [1975, Италия, комедия, BDRemux 1080p] AVO', Tracker: 'rutracker', Seeders: 9, Size: 18.4 * GB, VideoBitrate: 0},
        ], ['Медведь', 'The Bear'])
        expect(out.length).toBe(0)
    })

    test('легитимный season-less С СЕРИЯМИ проходит («1-8 серии из 8»)', async () => {
        let out = await filterS1([
            {Title: 'Медведь (1-8 серии из 8) / The Bear / 2022 / ПМ / WEB-DL (1080p)', Tracker: 'kinozal', Seeders: 30, Size: 12 * GB, VideoBitrate: 0},
        ], ['Медведь', 'The Bear'])
        expect(out.length).toBe(1)
    })

    test('голый season-less с ПОЧТИ ТОЧНЫМ именем проходит (rel ≥ 0.9)', async () => {
        let out = await filterS1([
            {Title: 'Медведь / The Bear / 2022 / ПМ / WEB-DL (1080p)', Tracker: 'kinozal', Seeders: 30, Size: 12 * GB, VideoBitrate: 0},
        ], ['Медведь', 'The Bear'])
        expect(out.length).toBe(1)
    })
})

suite('Swarm-share и tor_status в score (решение владельца 2026-07-10)', () => {
    const T = 'Фильм / Movie (2023) WEB-DL 1080p Dub'
    const base = {sizeBytes: 8 * 1073741824, runtimeMin: 120}

    test('перегруженный рой штрафуется, свободный — премируется (малый вес ±3)', () => {
        let crowded = Release.score(T, {...base, seeders: 30, leechers: 300})
        let free    = Release.score(T, {...base, seeders: 30, leechers: 5})
        let unknown = Release.score(T, {...base, seeders: 30, leechers: 0})
        expect(free).toBeGreaterThan(crowded)
        expect(free - crowded).toBeLessThan(7)          // малый вес, не ломает калибровку
        expect(unknown).toBeGreaterThan(crowded)         // неизвестно ≈ нейтрально
        expect(unknown).toBeLessThan(free + 0.01)
    })

    test('tor_status: проверено (2/10) и неизвестно (0) — нейтрально; прочее — штраф', () => {
        let ok      = Release.score(T, {...base, seeders: 30, torStatus: 2})
        let ok10    = Release.score(T, {...base, seeders: 30, torStatus: 10})
        let none    = Release.score(T, {...base, seeders: 30})
        let dubious = Release.score(T, {...base, seeders: 30, torStatus: 8})
        expect(ok).toBe(none)
        expect(ok10).toBe(none)
        expect(none - dubious).toBeCloseTo(6, 1)
    })
})

suite('Rus-first: релиз с русской дорожкой всегда выше (решение владельца 2026-07-10)', () => {
    const GB = 1073741824
    test('сидовый релиз без русской не забирает ★ у дубляжа', async () => {
        let Shared = await loadSharedStub()
        let noRus = {Title: 'Дикий робот / The Wild Robot (2024) BDRip 1080p 2xUkr 2xEng | Sub Eng', Tracker: 'rutracker', Seeders: 300, Size: 12 * GB, VideoBitrate: 0}
        let rus   = {Title: 'Дикий робот / The Wild Robot / 2024 / ДБ, СТ / BDRip (1080p)', Tracker: 'kinozal', Seeders: 40, Size: 11 * GB, VideoBitrate: 0}
        let clean = Shared.filterMovies([noRus, rus], {titles: ['Дикий робот', 'The Wild Robot'], year: 2024, runtime: 100})
        let b = Shared.bucketize(clean, 10).find(x => x.key === '1080')
        expect(b.items[0].Tracker).toBe('kinozal')
        expect(b.items[0]._best).toBe(true)
    })

    test('аниме не помечается — сидовый саб-релиз ранжируется как раньше', async () => {
        let Shared = await loadSharedStub()
        let sub = {Title: 'Аниме / Anime Movie (2024) BDRip 1080p JAP + Sub', Tracker: 'rutracker', Seeders: 300, Size: 8 * GB, VideoBitrate: 0}
        let dub = {Title: 'Аниме / Anime Movie / 2024 / ДБ / BDRip (1080p)', Tracker: 'kinozal', Seeders: 40, Size: 8 * GB, VideoBitrate: 0}
        let clean = Shared.filterMovies([sub, dub], {titles: ['Аниме', 'Anime Movie'], year: 2024, runtime: 100, anim: true})
        expect(clean.every(it => !it._noRus)).toBe(true)   // ступень выключена для аниме
    })
})

suite('R9b: полосы от лидера — Δ внутри TIE не разваливается на границе сетки', () => {
    // Репро «Prada 2» (2026-07-10): kinozal 205s с ИЗМЕРЕННЫМ битрейтом
    // (+8 баллов) и rutracker 334s без замера (mytracker битрейт не меряет)
    // попадали в соседние полосы фикс-сетки → сидерное правило молчало.
    test('334s без замера битрейта бьёт 205s с замером (Δ≈8 ≤ TIE)', async () => {
        let Shared = await loadSharedStub()
        let kinozal = {Title: 'Фильм / Movie / 2026 / ДБ / 4K, HEVC, HDR / WEB-DL (2160p)',
            Tracker: 'kinozal', Seeders: 205, Size: 21.95 * 1073741824, VideoBitrate: 24900}
        let rutracker = {Title: 'Фильм / Movie (Режиссёр) [2026, США, WEB-DL 2160p, HDR10, HEVC] Dub + Original Eng',
            Tracker: 'rutracker', Seeders: 334, Size: 21.84 * 1073741824, VideoBitrate: 0}
        let buckets = Shared.bucketize([kinozal, rutracker], 10)
        let b = buckets.find(x => x.key === '4khdr') || buckets[0]
        expect(b.items[0].Tracker).toBe('rutracker')
        expect(b.items[0]._best).toBe(true)
    })
})

suite('R4: живость альтернативы в жёстком ★-гейте — SINGLE_OK, не 1 сидер', () => {
    // Проверяем через bucketize (shared.js): 19-сидовый BDRip против 6-сидового
    // WEB-DL — гейт НЕ должен отдавать ★ полуживой «лёгкой альтернативе».
    test('BDRip 19с не проигрывает ★ WEB-DL 6с', async () => {
        let {readFileSync} = await import('fs')
        let {fileURLToPath} = await import('url')
        let {dirname, join} = await import('path')
        let SRC = join(dirname(fileURLToPath(import.meta.url)), '../src/interaction/torrents_modal')
        const PROFILE = {torr_profile_hdr: 'sdr', torr_profile_voice: 'dub', torr_profile_priority: 'balance', torr_autoplay_quality: 'ask'}
        const StorageStub = {field: k => PROFILE[k], cache: (n, m, e) => e, get: (k, d) => d, set: () => {}}
        let s = readFileSync(join(SRC, 'shared.js'), 'utf8')
            .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
        let Shared = new Function('Release', 'Storage', s)(Release, StorageStub)

        let bdrip = {Title: 'Фильм / Movie (2023) BDRip 1080p Dub', Tracker: 'rutracker', Seeders: 19, Size: 12 * 1073741824, VideoBitrate: 0}
        let webdl = {Title: 'Фильм / Movie (2023) WEB-DL 1080p Dub', Tracker: 'rutracker', Seeders: 6, Size: 8 * 1073741824, VideoBitrate: 0}
        let buckets = Shared.bucketize([bdrip, webdl], 10)
        let b1080 = buckets.find(b => b.key === '1080')
        expect(b1080).toBeTruthy()
        expect(b1080.items[0].Title).toBe(bdrip.Title)
        expect(b1080.items[0]._best).toBe(true)
    })
})
