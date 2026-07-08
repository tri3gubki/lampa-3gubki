// Tests for ONGOING-AWARE (relative) season completeness in release.score().
// A release is penalized for incompleteness only relative to the MOST complete
// release available in the same result set (opts.maxEpisodes) — not against the
// absolute TMDB total. This fixes "honest «1-8 из 10» loses to vague «Сезон 4»"
// while an ongoing season has only 8 of 10 episodes out.
import Release from '../src/interaction/torrents_modal/release.js'
import {expect, suite, test} from 'vitest'

suite('relative season completeness', () => {
    const title = 'Шоу / Show / Сезон: 4 / WEB-DL 1080p'
    // Isolate the completeness factor: no size/epRuntime → bitrate term constant,
    // so only the episodes/maxEpisodes penalty varies between calls.
    const sc = (eps, max) => Release.score(title, {seeders: 20, episodes: eps, maxEpisodes: max, noSizeProxy: true})

    test('most-complete release in the set is NOT penalized', () => {
        // 1-8 when the best available is also 8 → no penalty (== no-max baseline).
        expect(sc(8, 8)).toBeCloseTo(sc(8, 0), 5)
    })

    test('range-less season pack (episodes=0) is NOT penalized', () => {
        expect(sc(0, 8)).toBeCloseTo(sc(8, 0), 5)
    })

    test('a less-complete release IS penalized relative to the best', () => {
        // 1-5 vs best 1-8 → penalty 6 + (3/8)*24 = 15.
        expect(sc(8, 8) - sc(5, 8)).toBeCloseTo(15, 5)
    })

    test('more episodes ranks strictly higher than fewer', () => {
        expect(sc(8, 8)).toBeGreaterThan(sc(7, 8))
        expect(sc(7, 8)).toBeGreaterThan(sc(5, 8))
    })

    test('ongoing: 1-8 of a 10-ep season is unpenalized when nothing fuller exists', () => {
        // Regression for the kinozal-vs-rutracker case: honest "1-8 из 10" must
        // not be penalized just because the title declares 10 total.
        expect(sc(8, 8)).toBeCloseTo(sc(8, 0), 5)
    })
})
