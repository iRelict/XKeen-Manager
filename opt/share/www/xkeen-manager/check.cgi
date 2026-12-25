#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager
RESULTS="$DIR/results.json"
LOCK=/opt/var/run/xkeen-manager.flock
PROBE_LOCK=/opt/var/run/xkeen-manager-probe.flock

reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
    jq -n --arg message "$2" '{message:$message}'
    exit
}

[ "$REMOTE_USER" = admin ] &&
[ "$REQUEST_METHOD" = POST ] &&
[ "$HTTP_X_XKEEN_MANAGER" = 1 ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply "403 Forbidden" "Недопустимый запрос"

case "$CONTENT_LENGTH" in
    ''|*[!0-9]*) reply "400 Bad Request" "Некорректный запрос" ;;
esac

[ "$CONTENT_LENGTH" -le 1024 ] ||
    reply "413 Payload Too Large" "Запрос слишком большой"

body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)
name=$(printf '%s' "$body" | jq -r '.name' 2>/dev/null)

case "$name" in
    ''|before_*|*[!a-zA-Z0-9_-]*)
        reply "400 Bad Request" "Некорректный профиль" ;;
esac

file="/opt/etc/xray/04_outbounds_${name}.bak"

# Only the scheduled failover job may wait. A probe takes up to 30 s,
# while the statistics writer has an 8 s Xray timeout. Keep manual checks fast.
acquire() {
    flock -n "$1" || { [ "${XKM_PROBE_PRIORITY:-}" = failover ] && timeout "$2" flock "$1"; }
}

exec 8>"$PROBE_LOCK" || reply "500 Internal Server Error" "Ошибка блокировки проверки"
acquire 8 30 || reply "409 Conflict" "Проверка VPN уже выполняется"

dir=""
probe_pid=""
tmp=""

cleanup() {
    if [ -n "$probe_pid" ]; then
        kill "$probe_pid" 2>/dev/null
        wait "$probe_pid" 2>/dev/null
    fi

    if [ -n "$dir" ]; then
        rm -f "$dir/test.json" "$dir/probe.log" "$dir/xkm-probe"
        rmdir "$dir"
    fi

    [ -z "$tmp" ] || rm -f "$tmp"

}

trap cleanup EXIT
trap 'exit 1' HUP INT TERM

if netstat -lnt | grep -q ':18081[[:space:]]'; then
    reply "409 Conflict" "Тестовый порт занят"
fi

dir=$(mktemp -d /opt/tmp/xkeen-probe.XXXXXX) ||
    reply "500 Internal Server Error" "Ошибка создания каталога"

# Protect the snapshot against concurrent profile changes.
exec 9>"$LOCK" || reply "500 Internal Server Error" "Ошибка блокировки"
acquire 9 10 || reply "409 Conflict" "Другая операция уже выполняется"

[ -f "$file" ] && [ ! -L "$file" ] ||
    reply "404 Not Found" "Профиль не найден"

fingerprint=$(md5sum "$file") ||
    reply "500 Internal Server Error" "Ошибка чтения профиля"
fingerprint=${fingerprint%% *}

. /opt/etc/xkeen-manager/v140/backend/vpn-probe.sh
probe_config "$file" ||
    reply "400 Bad Request" "Некорректный конфиг"

# The independent probe must not block profile switching.
exec 9>&-

jq -e '
    (.outbounds | length == 1) and
    (.outbounds[0].protocol == "vless") and
    (.outbounds[0].proxySettings == null) and
    (.outbounds[0].streamSettings.sockopt.dialerProxy == null)
' "$dir/test.json" >/dev/null 2>&1 ||
    reply "400 Bad Request" "Независимая проверка не поддерживается"

probe_vpn || reply "500 Internal Server Error" "Не удалось выполнить проверку VPN"

# Serialize the result update with profile changes and pruning.
exec 9>"$LOCK" || reply "500 Internal Server Error" "Ошибка блокировки"
acquire 9 10 ||
    reply "409 Conflict" "Другая операция уже выполняется, результат проверки пропущен"

[ -f "$file" ] && [ ! -L "$file" ] &&
    current_fingerprint=$(md5sum "$file" 2>/dev/null) &&
    [ "$fingerprint" = "${current_fingerprint%% *}" ] ||
    reply "409 Conflict" "Профиль изменён во время проверки, результат пропущен"

tmp=$(mktemp "$DIR/.results.XXXXXX") ||
    reply "500 Internal Server Error" "Ошибка создания файла"

jq --arg name "$name" \
   --arg fingerprint "$fingerprint" \
   --argjson available "$available" \
   --argjson latency "$latency" \
   --argjson checked_at "$(date +%s)" \
   '.[$name] = {
       available:$available,
       latency:$latency,
       checked_at:$checked_at,
       fingerprint:$fingerprint
   }' "$RESULTS" > "$tmp" &&
mv -f "$tmp" "$RESULTS" ||
    reply "500 Internal Server Error" "Ошибка сохранения результата"

printf 'Status: 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n'
jq -n --argjson available "$available" --arg fingerprint "$fingerprint" \
   '{message:"Проверка завершена",available:$available,fingerprint:$fingerprint}'
