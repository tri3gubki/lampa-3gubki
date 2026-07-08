// Базовый e2e: Лампа стартует на стенде, навигация пультом работает,
// консоль чистая. Не зависит от TMDB (контент-полки могут быть пусты).
const { test, expect } = require('@playwright/test')
const { watchErrors, press, waitReady, focusInfo } = require('./helpers')

test('Лампа загружается без ошибок консоли', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)

  // Что-то на экране есть (меню/тело приложения отрендерились).
  const bodyCount = await page.locator('.menu, .navigation-tabs, body > #app, .activity').count()
  expect(bodyCount, 'корневые контейнеры Лампы не отрендерились').toBeGreaterThan(0)

  err.assertClean(expect)
})

test('Навигация пультом двигает фокус и не застревает', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)

  // Пройтись стрелками — фокус должен существовать и меняться.
  const seen = new Set()
  const dirs = ['down', 'down', 'right', 'right', 'up', 'left', 'down', 'right']
  let hadFocus = false
  for (const d of dirs) {
    await press(page, d)
    const f = await focusInfo(page)
    if (f) {
      hadFocus = true
      seen.add(`${f.x},${f.y}`)
    }
  }
  expect(hadFocus, 'фокус ни разу не появился при навигации').toBeTruthy()
  expect(seen.size, 'фокус не сдвинулся ни разу (застрял)').toBeGreaterThan(1)

  err.assertClean(expect)
})

test('Back с главного экрана не роняет приложение', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)

  // Несколько Back подряд (возможен диалог выхода) — приложение живо.
  await press(page, 'back', 3, 400)
  const alive = await page.evaluate(() => window.appready === true && !!document.body)
  expect(alive, 'после Back приложение мертво').toBeTruthy()

  err.assertClean(expect)
})
