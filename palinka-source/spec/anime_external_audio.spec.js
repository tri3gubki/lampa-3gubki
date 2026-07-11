// Regression: ANIME releases with EXTERNAL Russian audio ("[RUS(ext), JAP+Sub]" —
// dub shipped as separate .mka files next to the video) must be KEPT, because the
// server now muxes that external track into a single HLS stream (PalinkaCore /hls,
// track selection, Russian default) so the dub actually plays. Non-anime keeps the
// old behaviour (ext dropped). Earlier these were filtered everywhere because the
// player only got the video file (Japanese-only) — now they're playable.
//
// shared.js imports Storage from the engine, so we load it the diag-star way:
// read the source, strip imports/export, inject Release + a Storage stub.
import Release from '../src/interaction/torrents_modal/release.js'
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {expect, suite, test} from 'vitest'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../src/interaction/torrents_modal')
const PROFILE = {torr_profile_hdr: 'hdr10plus', torr_profile_voice: 'dub', torr_profile_priority: 'balance', torr_autoplay_quality: 'ask'}
const StorageStub = {field: k => PROFILE[k], cache: (n, m, e) => e, get: (k, d) => d, set: () => {}}

function loadShared(){
    let s = readFileSync(join(SRC, 'shared.js'), 'utf8')
        .replace(/export\s+default/, 'return').replace(/^\s*import\s.*$/gm, '')
    return new Function('Release', 'Storage', s)(Release, StorageStub)
}
const Shared = loadShared()

const EXT  = {Title: 'Доктор Стоун: Научное будущее (ТВ-4, часть 1) / Dr. Stone: Science Future [TV] [12 из 12] [RUS(ext), JAP+Sub] / WEB-DL 1080p', Tracker: 'rutracker', Size: 16.6 * 1073741824, Seeders: 43, VideoBitrate: 0}
const CTRL = {Title: 'Доктор Стоун: Научное будущее (ТВ-4, часть 1) / Dr. Stone: Science Future [TV] [12 из 12] [Дубляж] / WEB-DL 1080p', Tracker: 'rutracker', Size: 16.6 * 1073741824, Seeders: 30, VideoBitrate: 0}
const TITLES = ['Доктор Стоун', 'Dr. Stone: Science Future']
const has = (arr, it) => arr.some(x => x.Title === it.Title)

suite('anime external-audio (RUS(ext)) is kept — now playable via server HLS mux', () => {
    test('isExternalAudio still flags RUS(ext) — the detector is intact', () => {
        expect(Release.isExternalAudio(EXT.Title)).toBe(true)
        expect(Release.isExternalAudio(CTRL.Title)).toBe(false)
    })

    test('filterSeries KEEPS the RUS(ext) anime release when opts.anim', () => {
        expect(has(Shared.filterSeries([EXT], 4, 0, TITLES, {anim: true, jp: true}), EXT)).toBe(true)
    })

    test('filterSeries still DROPS RUS(ext) when not anime (only opts.anim flips)', () => {
        expect(has(Shared.filterSeries([EXT], 4, 0, TITLES, {anim: false, jp: true}), EXT)).toBe(false)
    })

    test('a normal (non-ext) anime release survives regardless', () => {
        expect(has(Shared.filterSeries([CTRL], 4, 0, TITLES, {anim: true, jp: true}), CTRL)).toBe(true)
        expect(has(Shared.filterSeries([CTRL], 4, 0, TITLES, {anim: false, jp: true}), CTRL)).toBe(true)
    })
})
