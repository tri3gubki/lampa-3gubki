// Хелперы e2e: эмуляция пульта + инвариант «ноль ошибок консоли».
// Коды клавиш Лампы (core/keypad.js): 37/38/39/40 стрелки, 13 Enter,
// 27/8 Back. Playwright шлёт настоящие keydown в document, как ТВ-браузер.

const KEY = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  enter: 'Enter',
  back: 'Escape'
}

/**
 * Подписаться на ошибки страницы. Возвращает { errors, assertClean() }.
 * Инвариант всех тестов: ноль pageerror и ноль console.error за прогон.
 * Известный шум (пустой TMDB-ключ на стенде) фильтруется по подстрокам.
 */
function watchErrors(page) {
  const errors = []
  const IGNORE = [
    'the server responded with a status of', // сетевые 4xx/5xx полок TMDB
    'Failed to load resource',
    'net::ERR_',
    'ERR_NETWORK',
    '/api/v1/home',   // серверная Главная без ключа
    '/api/v1/card',
    'api.themoviedb.org',
    'image.tmdb.org'
  ]
  const keep = (t) => !IGNORE.some((s) => t.includes(s))

  page.on('pageerror', (e) => {
    const t = String(e && e.message || e)
    if (keep(t)) errors.push('pageerror: ' + t)
  })
  page.on('console', (m) => {
    const t = m.text()
    // Движок глотает ошибки построения карточек в try/catch и печатает их
    // console.warn'ом — полка молча пустеет (кейс VIDEO_RE 2026-07-04).
    // Такие warn'ы — полноценные ошибки для инварианта.
    if (m.type() === 'warning' && /onCreateAndAppend error|ReferenceError|TypeError/.test(t)) {
      if (keep(t)) errors.push('console.warn: ' + t)
      return
    }
    if (m.type() !== 'error') return
    if (keep(t)) errors.push('console.error: ' + t)
  })
  return {
    errors,
    assertClean(expect) {
      expect(errors, 'ошибки в консоли:\n' + errors.join('\n')).toHaveLength(0)
    }
  }
}

/** Нажать клавишу пульта (по имени из KEY) и подождать реакцию UI. */
async function press(page, name, times = 1, pause = 180) {
  const key = KEY[name]
  if (!key) throw new Error('неизвестная клавиша: ' + name)
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key)
    await page.waitForTimeout(pause)
  }
}

/** Дождаться, пока Лампа поднимется (appready + видимый .selector/.focus). */
async function waitReady(page) {
  await page.waitForFunction(() => window.appready === true, { timeout: 60000 })
  await page.waitForTimeout(1500)
}

/** Текущий сфокусированный элемент (для проверки, что фокус не потерян). */
async function focusInfo(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.focus, .selector.focus, .traverse--focus')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { cls: el.className, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
  })
}

module.exports = { KEY, watchErrors, press, waitReady, focusInfo }
