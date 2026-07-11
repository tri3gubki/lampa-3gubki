# e2e — Playwright-тесты Лампы (эмуляция пульта)

Гоняют настоящий фронт Лампы (контейнер palinka-web стенда, :8096) через
headless-браузер, эмулируя пульт (стрелки/Enter/Back = keydown). Главный
инвариант всюду — **ноль ошибок консоли** (pageerror + console.error).

Это НЕ отменяет ручные проверки владельца на реальном ТВ (webOS/Android TV,
IINA/ViMu) — headless-браузер ловит навигацию/JS-ошибки/фокус, но не
воспроизведение видео на конкретной платформе.

## Запуск

```bash
# 1) поднять стенд (фронт :8096 + бэк :8097 + сидер/индексер)
cd ../test-stand && docker compose -p palinka-stand -f docker-compose.yml up -d --build
# 2) тесты
cd ../e2e && npm install && npx playwright install chromium
npx playwright test              # smoke + monkey (300 шагов)
npm run monkey                   # длинный обезьяний прогон (2000 шагов)
MONKEY_STEPS=1000 MONKEY_SEED=7 npx playwright test tests/monkey.spec.js
```

## Что есть

- `tests/smoke.spec.js` — загрузка без ошибок, навигация двигает фокус,
  Back не роняет приложение.
- `tests/monkey.spec.js` — случайные нажатия (детерминированы MONKEY_SEED);
  инварианты по ходу: нет JS-ошибок, приложение живо (appready), фокус не
  теряется дольше 5 проверок подряд (ловушка навигации).
- `tests/helpers.js` — пульт (KEY-коды из core/keypad.js) + watchErrors.

Известный шум консоли (пустой TMDB-ключ на стенде: 4xx полок Главной)
фильтруется в helpers.js по подстрокам — реальные JS-ошибки проходят.

## Найдено стендом

BUGS №4 (CSP без worker-src ломал hls.js-плеер) — первый же прогон smoke.
