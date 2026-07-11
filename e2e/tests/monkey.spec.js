// «Обезьяний тест»: случайные нажатия пульта. Инварианты каждый шаг:
// нет JS-ошибок в консоли, приложение не умерло (appready), фокус не пропал
// навсегда. Длина прогона — MONKEY_STEPS (дефолт 300 для CI, 2000 для `npm
// run monkey`). Псевдослучайность детерминирована сидом MONKEY_SEED.
const { test, expect } = require('@playwright/test')
const { watchErrors, press, waitReady, focusInfo } = require('./helpers')

const STEPS = parseInt(process.env.MONKEY_STEPS || '300', 10)
const SEED = parseInt(process.env.MONKEY_SEED || '1', 10)

// Детерминированный ГПСЧ (mulberry32) — воспроизводимые падения.
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test(`Обезьяний тест: ${STEPS} случайных нажатий`, async ({ page }) => {
  test.setTimeout(STEPS * 500 + 120000)
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)

  // Back реже (иначе тест быстро упирается в диалог выхода), навигация чаще.
  const keys = ['down', 'down', 'up', 'up', 'left', 'right', 'right', 'enter', 'enter', 'back']
  const rand = rng(SEED)

  let noFocusStreak = 0
  let deadAt = -1
  for (let i = 0; i < STEPS; i++) {
    const k = keys[Math.floor(rand() * keys.length)]
    await press(page, k, 1, 60)

    if (i % 25 === 0 || i === STEPS - 1) {
      const alive = await page.evaluate(() => window.appready === true && !!document.body)
      if (!alive) { deadAt = i; break }
      const f = await focusInfo(page)
      noFocusStreak = f ? 0 : noFocusStreak + 1
      // Долгая потеря фокуса = ловушка навигации (пульт «повис»).
      expect(noFocusStreak, `фокус потерян на ${noFocusStreak} проверок подряд (шаг ${i})`).toBeLessThan(6)
      // Ошибки проверяем по ходу — падаем на первой, с точным шагом.
      expect(err.errors, `JS-ошибка на шаге ${i}:\n${err.errors.join('\n')}`).toHaveLength(0)
    }
  }
  expect(deadAt, `приложение умерло на шаге ${deadAt}`).toBe(-1)
  err.assertClean(expect)
})
