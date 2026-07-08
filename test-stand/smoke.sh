#!/usr/bin/env bash
# Смоук герметичного стенда: поиск → добавление → докачка с локального
# сидера → Range-перемотка → HLS-склейка ext-озвучки.
# Использование: ./smoke.sh [--down]   (--down — погасить стенд в конце)
set -uo pipefail
cd "$(dirname "$0")"

BASE=http://localhost:8097
COMPOSE=(docker compose -p palinka-stand -f docker-compose.yml)
FAILS=0

need() { command -v "$1" >/dev/null || { echo "нужен $1"; exit 2; }; }
need jq; need curl; need docker

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok()   { printf '   ✅ %s\n' "$*"; }
fail() { printf '   ❌ %s\n' "$*"; FAILS=$((FAILS+1)); }
budget() { # budget <метка> <факт-секунды> <лимит-секунды>
  if awk "BEGIN{exit !($2 <= $3)}"; then ok "$1: ${2}s ≤ ${3}s"; else fail "$1: ${2}s > ${3}s (бюджет)"; fi
}

step "Поднимаю стенд"
"${COMPOSE[@]}" up -d --build || { echo "compose up упал"; exit 1; }

step "Жду готовности PalinkaCore (/echo)"
for _ in $(seq 1 60); do
  curl -fsS "$BASE/echo" >/dev/null 2>&1 && break
  sleep 2
done
curl -fsS "$BASE/echo" >/dev/null || { fail "/echo не отвечает"; exit 1; }
ok "/echo отвечает"

step "Направляю поиск на fake-indexer"
# enable_downloader/file_storage_path НЕ задаём намеренно: проверяем, что
# дефолты «из коробки» рабочие (BUGS №1 исправлен — downloader вкл, /downloads).
PATCH='{"search_sources":[{"id":"stand","type":"jacred","url":"http://172.28.0.50:9119","enabled":true}]}'
CODE=$(curl -s -o /tmp/stand_patch.out -w '%{http_code}' -X PATCH "$BASE/api/v1/settings" \
  -H 'Content-Type: application/json' -d "$PATCH")
[ "$CODE" = "204" ] && ok "настройки применены" || fail "PATCH settings → $CODE: $(cat /tmp/stand_patch.out)"
# PATCH настроек перезапускает HTTP-сервер PalinkaCore — ждём, пока вернётся.
sleep 2
for _ in $(seq 1 30); do curl -fsS "$BASE/echo" >/dev/null 2>&1 && break; sleep 1; done

step "Поиск: stand movie"
SEARCH=$(curl -fsS "$BASE/api/v1/search?query=stand%20movie")
N=$(jq '.results | length' <<<"$SEARCH")
[ "$N" -ge 4 ] && ok "выдача: $N результатов" || fail "ожидал ≥4 результата, получил $N: $SEARCH"

MAGNET=$(jq -r '.results[] | select(.title | test("WEB-DL")) | .magnet' <<<"$SEARCH" | head -1)
[ -n "$MAGNET" ] && ok "магнит WEB-DL найден" || { fail "нет магнита WEB-DL"; exit 1; }
HASH=$(sed -E 's/.*btih:([0-9A-Fa-f]{40}).*/\1/' <<<"$MAGNET" | tr 'A-F' 'a-f')

step "Добавляю раздачу (category=online) и жду метаданных"
curl -fsS -X POST "$BASE/api/v2/torrents/add" \
  -F "urls=$MAGNET" -F "category=online" >/dev/null \
  && ok "add принят" || fail "add упал"

FILES="[]"
for _ in $(seq 1 30); do
  FILES=$(curl -fsS "$BASE/api/v2/torrents/files?hash=$HASH" 2>/dev/null || echo '[]')
  [ "$(jq 'length' <<<"$FILES")" -gt 0 ] && break
  sleep 2
done
[ "$(jq 'length' <<<"$FILES")" -gt 0 ] && ok "метаданные получены (файлов: $(jq length <<<"$FILES"))" \
  || fail "метаданные не пришли за 60с (магнит → сидер не сработал?)"

# Как фронт: пометить файл активным (голова загрузки, снимает паузу).
curl -fsS -X POST "$BASE/api/v2/torrents/active" -F "hash=$HASH" -F "id=0" >/dev/null \
  && ok "файл 0 активен" || fail "active упал"

step "Жду полной докачки с локального сидера"
PROG=0
for _ in $(seq 1 60); do
  PROG=$(curl -fsS "$BASE/api/v2/torrents/info" | jq -r ".[] | select(.hash==\"$HASH\") | .progress")
  [ "$PROG" = "1" ] && break
  sleep 2
done
[ "$PROG" = "1" ] && ok "прогресс 100%" || fail "прогресс застрял на $PROG"

step "Range-перемотка по /stream"
CODE=$(curl -s -o /dev/null -w '%{http_code}' -H "Range: bytes=1000000-1999999" \
  "$BASE/stream?link=$HASH&index=1&play")
if [ "$CODE" = "206" ] || [ "$CODE" = "200" ]; then ok "/stream Range → $CODE"; else fail "/stream Range → $CODE"; fi

step "Преload-стат (файл меньше 96МБ окна — проверка клампа)"
STAT=$(curl -fsS "$BASE/stream?link=$HASH&index=1&stat" || echo '{}')
echo "   stat: $(jq -c . <<<"$STAT" 2>/dev/null | head -c 300)"

step "HLS: аниме с внешней озвучкой"
ASEARCH=$(curl -fsS "$BASE/api/v1/search?query=stand%20anime")
AMAGNET=$(jq -r '.results[0].magnet' <<<"$ASEARCH")
AHASH=$(sed -E 's/.*btih:([0-9A-Fa-f]{40}).*/\1/' <<<"$AMAGNET" | tr 'A-F' 'a-f')
curl -fsS -X POST "$BASE/api/v2/torrents/add" \
  -F "urls=$AMAGNET" -F "category=online" >/dev/null
AFILES="[]"
for _ in $(seq 1 30); do
  AFILES=$(curl -fsS "$BASE/api/v2/torrents/files?hash=$AHASH" 2>/dev/null || echo '[]')
  [ "$(jq 'length' <<<"$AFILES")" -gt 0 ] && break
  sleep 2
done
VIDX=$(jq -r 'to_entries[] | select(.value.name | test("\\.mkv$")) | .key' <<<"$AFILES" | head -1)
MIDX=$(jq -r 'to_entries[] | select(.value.name | test("\\.mka$")) | .key' <<<"$AFILES" | head -1)
[ -n "$VIDX" ] && ok "видео-файл index=$VIDX, аудио index=$MIDX" || fail "не нашёл .mkv в раздаче"
curl -fsS -X POST "$BASE/api/v2/torrents/active" -F "hash=$AHASH" -F "id=$VIDX" >/dev/null
# Аудио-сосед тоже нужен (фронт качает и его для HLS) — приоритет файла.
[ -n "$MIDX" ] && curl -fsS -X POST "$BASE/api/v2/torrents/filePrio" \
  -F "hash=$AHASH" -F "id=$MIDX" -F "priority=1" >/dev/null
APROG=0
for _ in $(seq 1 60); do
  APROG=$(curl -fsS "$BASE/api/v2/torrents/info" | jq -r ".[] | select(.hash==\"$AHASH\") | .progress" 2>/dev/null)
  [ "$APROG" = "1" ] && break
  sleep 2
done
[ "$APROG" = "1" ] && ok "аниме докачано" || fail "аниме застряло на $APROG"

M3U=$(curl -fsS "$BASE/hls/$AHASH/$VIDX/master.m3u8" || echo "")
if grep -q "#EXTM3U" <<<"$M3U"; then ok "master.m3u8 отдан"; else fail "master.m3u8 не отдан: $(head -c 200 <<<"$M3U")"; fi
if grep -qi "EXT-X-MEDIA.*AUDIO" <<<"$M3U"; then ok "внешняя аудио-дорожка в мастере"; else fail "нет аудио-дорожки в мастере"; fi

step "Сериал: переключение серий двигает голову загрузки"
SSEARCH=$(curl -fsS "$BASE/api/v1/search?query=stand%20series")
# Чистый старт шага: пак мог остаться докачанным с прошлого прогона (тома
# стенда переиспользуются) — сравнение «активная качается первой» без
# удаления даёт ложный провал (ep1=ep2=100%).
SPREHASH=$(jq -r '.results[0].magnet' <<<"$SSEARCH" | sed -E 's/.*btih:([0-9A-Fa-f]{40}).*/\1/' | tr 'A-F' 'a-f')
curl -fsS -X POST "$BASE/api/v2/torrents/delete" -F "hashes=$SPREHASH" -F "deleteFiles=true" >/dev/null 2>&1 || true
sleep 2
SMAGNET=$(jq -r '.results[0].magnet' <<<"$SSEARCH")
SHASH=$(sed -E 's/.*btih:([0-9A-Fa-f]{40}).*/\1/' <<<"$SMAGNET" | tr 'A-F' 'a-f')
curl -fsS -X POST "$BASE/api/v2/torrents/add" -F "urls=$SMAGNET" -F "category=online" >/dev/null
SFILES="[]"
for _ in $(seq 1 30); do
  SFILES=$(curl -fsS "$BASE/api/v2/torrents/files?hash=$SHASH" 2>/dev/null || echo '[]')
  [ "$(jq 'length' <<<"$SFILES")" -ge 2 ] && break
  sleep 2
done
[ "$(jq 'length' <<<"$SFILES")" -ge 2 ] && ok "пак из $(jq length <<<"$SFILES") серий" || fail "пак серий не пришёл"
# Активируем СЕРИЮ 2 — она должна докачаться раньше первой (голова = active).
curl -fsS -X POST "$BASE/api/v2/torrents/active" -F "hash=$SHASH" -F "id=1" >/dev/null
EP2=0
for _ in $(seq 1 40); do
  EP2=$(curl -fsS "$BASE/api/v2/torrents/files?hash=$SHASH" | jq -r '.[1].progress')
  awk "BEGIN{exit !($EP2 >= 0.999)}" && break
  sleep 2
done
EP1=$(curl -fsS "$BASE/api/v2/torrents/files?hash=$SHASH" | jq -r '.[0].progress')
if awk "BEGIN{exit !($EP2 >= 0.999 && $EP1 < $EP2)}"; then
  ok "активная серия 2 докачана первой (ep2=$EP2 > ep1=$EP1)"
else
  fail "переключение серий: ep2=$EP2 ep1=$EP1 (активная должна качаться первой)"
fi

step "Перемотка в холодную середину (playhead-якорь закачки)"
# Свежая копия фильма (ничего не скачано) → Range сразу на ~70% файла.
# Окно закачки обязано якориться на точку чтения: первый байт из холодной
# середины должен прийти быстро (локальный сидер), а не после последователь-
# ной догрузки от начала файла.
curl -fsS -X POST "$BASE/api/v2/torrents/delete" -F "hashes=$HASH" -F "deleteFiles=true" >/dev/null 2>&1 || true
sleep 2
curl -fsS -X POST "$BASE/api/v2/torrents/add" -F "urls=$MAGNET" -F "category=online" >/dev/null
CFILES="[]"
for _ in $(seq 1 30); do
  CFILES=$(curl -fsS "$BASE/api/v2/torrents/files?hash=$HASH" 2>/dev/null || echo '[]')
  [ "$(jq 'length' <<<"$CFILES")" -gt 0 ] && break
  sleep 2
done
FLEN=$(jq -r '[.[] | select(.name | test("\\.(mkv|mp4)$"))][0].size' <<<"$CFILES")
if [ -z "$FLEN" ] || [ "$FLEN" = "null" ]; then
  fail "не получил размер видеофайла для cold-seek"
else
  COLD_OFF=$((FLEN * 7 / 10))
  T_COLD=$(curl -s -o /dev/null -w '%{time_total}' --max-time 30 \
    -H "Range: bytes=$COLD_OFF-$((COLD_OFF + 999999))" \
    "$BASE/stream?link=$HASH&index=1&play")
  CCODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 \
    -H "Range: bytes=$COLD_OFF-$((COLD_OFF + 999999))" \
    "$BASE/stream?link=$HASH&index=1&play")
  if [ "$CCODE" = "206" ] || [ "$CCODE" = "200" ]; then
    ok "холодный seek на 70%: $CCODE за ${T_COLD}s"
  else
    fail "холодный seek на 70% → $CCODE"
  fi
  budget "первый мегабайт холодной середины" "$T_COLD" 15.0
fi

step "Битый кэш: усечённый файл лечится сам (VerifyData → перекачка)"
# Докачиваем фильм целиком, усекаем файл на диске до половины (piece
# completion при этом врёт «всё готово»), читаем усечённую область: первый
# запрос ловит ошибку чтения → самолечение помечает куски → перекачка с
# локального сидера → повторный запрос отдаёт данные.
curl -fsS -X POST "$BASE/api/v2/torrents/active" -F "hash=$HASH" -F "id=0" >/dev/null
HPROG=0
for _ in $(seq 1 60); do
  HPROG=$(curl -fsS "$BASE/api/v2/torrents/info" | jq -r ".[] | select(.hash==\"$HASH\") | .progress")
  [ "$HPROG" = "1" ] && break
  sleep 2
done
if [ "$HPROG" != "1" ]; then
  fail "фильм не докачался перед тестом усечения"
else
  LCONT=$(docker ps --format '{{.Names}}' | grep 'palinka-stand.*palinkacore' | head -1)
  VPATH=$(docker exec "$LCONT" sh -c 'find /downloads -name "*.mkv" -o -name "*.mp4" | head -1')
  if [ -z "$VPATH" ]; then
    fail "не нашёл видеофайл в /downloads контейнера"
  else
    HALF=$((FLEN / 2))
    docker exec "$LCONT" truncate -s "$HALF" "$VPATH" \
      && ok "файл усечён до $HALF байт (piece completion теперь врёт)" \
      || fail "truncate в контейнере не сработал"
    TR_OFF=$((FLEN * 8 / 10))
    # Первый запрос: допускаем и обрыв, и ошибку — главное, что он запускает
    # самолечение (ошибка чтения → VerifyData затронутых кусков).
    curl -s -o /dev/null --max-time 20 \
      -H "Range: bytes=$TR_OFF-$((TR_OFF + 999999))" \
      "$BASE/stream?link=$HASH&index=1&play" || true
    # Даём самолечению пометить куски и перекачать их с локального сидера.
    HEALED=0
    for _ in $(seq 1 20); do
      sleep 3
      HCODE=$(curl -s -o /tmp/stand_heal.bin -w '%{http_code}' --max-time 20 \
        -H "Range: bytes=$TR_OFF-$((TR_OFF + 999999))" \
        "$BASE/stream?link=$HASH&index=1&play")
      HSIZE=$(stat -f%z /tmp/stand_heal.bin 2>/dev/null || stat -c%s /tmp/stand_heal.bin 2>/dev/null)
      if { [ "$HCODE" = "206" ] || [ "$HCODE" = "200" ]; } && [ "${HSIZE:-0}" -ge 1000000 ]; then
        HEALED=1
        break
      fi
    done
    [ "$HEALED" = "1" ] && ok "усечённая область восстановлена и отдаётся ($HCODE, ${HSIZE} байт)" \
      || fail "самолечение не восстановило усечённую область (последний код $HCODE, ${HSIZE:-0} байт)"
  fi
fi

step "Негатив: мёртвая раздача не виснет вечно (ограниченный таймаут)"
DEAD='magnet:?xt=urn:btih:00000000000000000000000000000000000000bb&dn=Stand.Dead'
curl -fsS -X POST "$BASE/api/v2/torrents/add" -F "urls=$DEAD" -F "category=online" >/dev/null
DCODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 40 \
  "$BASE/stream?link=00000000000000000000000000000000000000bb&index=1&stat")
[ "$DCODE" = "504" ] && ok "мёртвый /stream?stat → 504 (не бесконечное ожидание)" \
  || fail "мёртвый /stream?stat → $DCODE (ожидали 504)"

step "Бюджеты производительности (грубые, ловят деградацию в разы)"
T_ECHO=$(curl -s -o /dev/null -w '%{time_total}' "$BASE/echo")
budget "отклик /echo" "$T_ECHO" 0.5
T_SEARCH=$(curl -s -o /dev/null -w '%{time_total}' "$BASE/api/v1/search?query=stand%20movie")
budget "поиск (тёплый кэш)" "$T_SEARCH" 3.0
T_FB=$(curl -s -o /dev/null -w '%{time_starttransfer}' -H "Range: bytes=0-999999" \
  "$BASE/stream?link=$HASH&index=1&play")
budget "первый байт стрима (скачанный файл)" "$T_FB" 2.0

step "Итог"
if [ "$FAILS" -eq 0 ]; then
  echo "✅ СМОУК ПРОШЁЛ ПОЛНОСТЬЮ"
else
  echo "❌ Провалено проверок: $FAILS"
fi

if [ "${1-}" = "--down" ]; then
  "${COMPOSE[@]}" down -v
fi
exit "$FAILS"
