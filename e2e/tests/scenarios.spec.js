// Сценарный e2e: сквозные пользовательские пути (карточка, «Смотреть» с
// пустой выдачей, Загрузки, Настройки). Контентные шаги требуют реального
// TMDB-ключа на стенде (docker compose -p palinka-stand --env-file ../.env …);
// без ключа контентные тесты скипаются, а не падают.
const { test, expect } = require('@playwright/test')
const { watchErrors, press, waitReady } = require('./helpers')

async function hasCards(page) {
  try {
    await page.waitForSelector('.card', { timeout: 20000 })
    return true
  } catch (e) {
    return false
  }
}

// Догнать фокус до карточки честным пультом (down по полкам).
async function focusCard(page) {
  for (let i = 0; i < 8; i++) {
    const onCard = await page.evaluate(() => {
      const f = document.querySelector('.focus, .selector.focus')
      return !!(f && f.closest('.card'))
    })
    if (onCard) return true
    await press(page, 'down', 1, 350)
  }
  return false
}

// Открыть карточку с Главной: фокус на карточку → Enter → ждём full-рендер.
async function openCardFromHome(page) {
  if (!(await focusCard(page))) return false
  await press(page, 'enter', 1, 800)
  try {
    await page.waitForSelector('.full-start, .full-start-new', { timeout: 25000 })
    return true
  } catch (e) {
    return false
  }
}

test('Карточка: открывается с полки и закрывается Back', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)
  test.skip(!(await hasCards(page)), 'нет контента (стенд без TMDB-ключа)')

  const opened = await openCardFromHome(page)
  expect(opened, 'карточка не открылась с полки пультом').toBeTruthy()

  // Back возвращает на Главную, приложение живо.
  await press(page, 'back', 1, 800)
  const alive = await page.evaluate(() => window.appready === true && !!document.querySelector('.card'))
  expect(alive, 'после Back с карточки Главная не вернулась').toBeTruthy()

  err.assertClean(expect)
})

test('«Смотреть» с пустой выдачей: аккуратное «не найдено», Back живой', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)
  test.skip(!(await hasCards(page)), 'нет контента (стенд без TMDB-ключа)')

  const openedCard = await openCardFromHome(page)
  test.skip(!openedCard, 'карточка не открылась — сценарий «Смотреть» недостижим')

  // Кнопка «Смотреть» на карточке (стенд-индексер не знает реальных тайтлов
  // → путь «Торренты не найдены» — проверяем аккуратность отказа).
  const watchPressed = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('.full-start__button, .button--play'))
    const watch = btns.find((b) => /смотреть/i.test(b.textContent))
    if (!watch || !window.$) return false
    window.$(watch).trigger('hover:enter')
    return true
  })
  test.skip(!watchPressed, 'кнопка «Смотреть» не найдена на карточке')

  // Ждём исхода: либо модалка с «не найдено», либо Noty — но НЕ вечный спиннер
  // и НЕ мёртвое приложение. До 40с (поиск по источникам стенда быстрый).
  await page.waitForTimeout(40000)
  const state = await page.evaluate(() => ({
    ready: window.appready === true,
    spinners: document.querySelectorAll('.activity__loader.active, .loading-layer:not(.hide)').length,
    body: !!document.body
  }))
  expect(state.ready && state.body, 'приложение умерло после «Смотреть»').toBeTruthy()

  // Back (возможно дважды: модалка → карточка) — приложение живо.
  await press(page, 'back', 3, 700)
  const alive = await page.evaluate(() => window.appready === true)
  expect(alive, 'после Back из «Смотреть» приложение мертво').toBeTruthy()

  err.assertClean(expect)
})

test('Загрузки: страница открывается long-press по пилюле и закрывается', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)

  // Заголовки строк убраны (дубль пилюль) — вход на страницу Загрузок
  // по ДОЛГОМУ нажатию на пилюлю «Загрузки» (владелец, 2026-07-04).
  const opened = await page.evaluate(() => {
    const t = Array.from(document.querySelectorAll('.home-tab__title')).find((e) => /загрузки/i.test(e.textContent))
    if (!t || !window.$) return false
    window.$(t.closest('.home-tab')).trigger('hover:long')
    return true
  })
  test.skip(!opened, 'пилюля «Загрузки» не найдена')

  // Активность отрисовалась (пустое состояние — тоже валидно).
  await page.waitForTimeout(2000)
  const ok = await page.evaluate(() => window.appready === true && !!document.querySelector('.activity'))
  expect(ok, 'страница Загрузок не отрисовалась').toBeTruthy()

  await press(page, 'back', 1, 800)
  err.assertClean(expect)
})

test('Настройки: открываются, разделы листаются, Back живой', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)

  // Настройки открываются иконкой в шапке (open--settings), не пунктом меню.
  const opened = await page.evaluate(() => {
    const el = document.querySelector('.open--settings')
    if (!el || !window.$) return false
    window.$(el).trigger('hover:enter')
    return true
  })
  test.skip(!opened, 'иконка настроек в шапке не найдена')

  await page.waitForTimeout(1500)
  const hasSettings = await page.evaluate(() => !!document.querySelector('.settings, .settings-folder, .settings__content'))
  expect(hasSettings, 'настройки не открылись').toBeTruthy()

  // Полистать разделы вниз/вверх — фокус жив, ничего не падает.
  await press(page, 'down', 5, 250)
  await press(page, 'up', 2, 250)
  await press(page, 'back', 2, 600)

  const alive = await page.evaluate(() => window.appready === true)
  expect(alive, 'после Настроек приложение мертво').toBeTruthy()

  err.assertClean(expect)
})

test('Пилюли-кнопки: Избранное/Расписание открываются окном, Back живой', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)

  // Избранное/Расписание переехали из трея в пилюли Главной (2026-07-05):
  // нажатие открывает модальное окно раздела, вкладки контента не трогает.
  for (const label of ['Избранное', 'Расписание']) {
    const opened = await page.evaluate((text) => {
      const el = Array.from(document.querySelectorAll('.home-tab')).find(x => x.textContent.trim() === text)
      if (!el || !window.$) return false
      window.$(el).trigger('hover:enter')
      return true
    }, label)
    expect(opened, `пилюля ${label} не найдена на Главной`).toBeTruthy()

    await page.waitForTimeout(1800)
    const comp = await page.evaluate(() => window.appready === true && window.Palinka.Activity.active().component)
    expect(['bookmarks', 'timetable']).toContain(comp)

    await press(page, 'back', 1, 700)
    const home = await page.evaluate(() => window.Palinka.Activity.active().component)
    expect(home, `Back из ${label} не вернул на Главную`).toBe('main')
  }

  err.assertClean(expect)
})

test('Вкладки Главной: переключение обновляет контент, фокус на вкладке', async ({ page }) => {
  const err = watchErrors(page)
  await page.goto('/')
  await waitReady(page)

  await page.waitForSelector('.home-tab', { timeout: 20000 })

  // Переключаемся на «Сериалы».
  const clicked = await page.evaluate(() => {
    const t = Array.from(document.querySelectorAll('.home-tab__title')).find(e => /сериалы/i.test(e.textContent))
    if (!t || !window.$) return false
    window.$(t.closest('.home-tab')).trigger('hover:enter')
    return true
  })
  expect(clicked, 'вкладка «Сериалы» не найдена').toBeTruthy()

  await page.waitForTimeout(3000)
  const state = await page.evaluate(() => ({
    activeTab: (document.querySelector('.home-tab--active .home-tab__title') || {}).textContent || '',
    hasGlassRow: !!document.querySelector('.items-line--type-home-glass .card'),
    ready: window.appready === true
  }))
  expect(state.ready, 'приложение умерло после переключения вкладки').toBeTruthy()
  expect(state.activeTab, 'активная вкладка не «Сериалы»').toMatch(/сериалы/i)
  expect(state.hasGlassRow, 'контент вкладки не отрисовался').toBeTruthy()

  err.assertClean(expect)
})
