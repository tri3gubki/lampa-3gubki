#!/usr/bin/env bash
# Единая точка прогона всех тестов Лампы (миссия v2, фаза 1).
# Уровни (можно выбрать аргументами, по умолчанию все):
#   unit    — Go-тесты бэка + vitest фронта (быстро, без docker)
#   stand   — герметичный стенд: полный стрим-цикл (docker, ~2-3 мин 1й раз)
#   e2e     — Playwright с эмуляцией пульта поверх стенда (нужен stand)
#   monkey  — обезьяний тест (нужен stand)
#
# Примеры:
#   ./run-tests.sh              # всё
#   ./run-tests.sh unit         # только быстрые юнит-тесты
#   ./run-tests.sh stand e2e    # стенд + браузерные
set -uo pipefail
cd "$(dirname "$0")"
ROOT=$(pwd)
LEVELS=("${@:-unit stand e2e monkey}")
LEVELS=(${LEVELS[@]})
FAILS=0
run() { echo; echo "▶ $*"; "$@" || { echo "  ✗ упало: $*"; FAILS=$((FAILS+1)); }; }
has() { for l in "${LEVELS[@]}"; do [ "$l" = "$1" ] && return 0; done; return 1; }

if has unit; then
  echo "═══ UNIT: бэкенд (go test) ═══"
  ( cd ../palinkacore && go build ./... && go test ./... ) || FAILS=$((FAILS+1))
  echo "═══ UNIT: фронт (vitest) ═══"
  ( cd palinka-source && npx vitest run ) || FAILS=$((FAILS+1))
fi

STAND=(docker compose -p palinka-stand -f test-stand/docker-compose.yml)
if has stand || has e2e || has monkey; then
  echo "═══ STAND: поднимаю ═══"
  "${STAND[@]}" up -d --build >/dev/null 2>&1 || { echo "  ✗ стенд не поднялся"; exit 1; }
fi

if has stand; then
  echo "═══ STAND: смоук стрим-цикла ═══"
  ./test-stand/smoke.sh || FAILS=$((FAILS+1))
fi

if has e2e || has monkey; then
  ( cd e2e && [ -d node_modules ] || npm install --silent )
fi
if has e2e; then
  echo "═══ E2E: Playwright (пульт) ═══"
  ( cd e2e && npx playwright test tests/smoke.spec.js ) || FAILS=$((FAILS+1))
fi
if has monkey; then
  echo "═══ MONKEY: обезьяний тест ═══"
  ( cd e2e && MONKEY_STEPS="${MONKEY_STEPS:-300}" npx playwright test tests/monkey.spec.js ) || FAILS=$((FAILS+1))
fi

echo
if [ "$FAILS" -eq 0 ]; then echo "✅ ВСЕ УРОВНИ ЗЕЛЁНЫЕ"; else echo "❌ провалено уровней: $FAILS"; fi
echo "(стенд оставлен поднятым; погасить: ${STAND[*]} down -v)"
exit "$FAILS"
