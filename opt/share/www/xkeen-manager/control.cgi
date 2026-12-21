#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

BASE=/opt/etc/xray
ACTIVE="$BASE/configs/04_outbounds.json"
LOCK=/opt/var/run/xkeen-manager.flock

reply() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    jq -n --arg message "$2" '{message:$message}'
    exit
}

[ "$REMOTE_USER" = admin ] ||
    reply "403 Forbidden" "Нет авторизации"

[ "$REQUEST_METHOD" = POST ] ||
    reply "405 Method Not Allowed" "Требуется POST"

[ "$HTTP_X_XKEEN_MANAGER" = 1 ] ||
    reply "403 Forbidden" "Недопустимый запрос"

[ "$HTTP_HOST" = "192.168.1.1:8080" ] ||
    reply "403 Forbidden" "Недопустимый адрес"

case "$CONTENT_LENGTH" in
    ''|*[!0-9]*) reply "400 Bad Request" "Некорректный запрос" ;;
esac

[ "$CONTENT_LENGTH" -le 1024 ] ||
    reply "413 Payload Too Large" "Запрос слишком большой"

body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)
action=$(printf '%s' "$body" | jq -er '.action' 2>/dev/null)
name=$(printf '%s' "$body" | jq -er '.name' 2>/dev/null)

[ "$action" = connect ] || [ "$action" = disconnect ] ||
    reply "400 Bad Request" "Неизвестное действие"

case "$name" in
    ''|before_*|*[!a-zA-Z0-9_-]*)
        reply "400 Bad Request" "Некорректное имя профиля" ;;
esac

file="$BASE/04_outbounds_${name}.bak"

[ -f "$file" ] && [ ! -L "$file" ] ||
    reply "404 Not Found" "Профиль не найден"

exec 9>"$LOCK" || reply "500 Internal Server Error" "Ошибка блокировки"
flock -n 9 || timeout 2 flock 9 ||
    reply "409 Conflict" "Другая операция XKeen ещё выполняется. Повторите переключение"

dir=""
candidate=""

cleanup() {
    if [ -n "$dir" ]; then
        rm -rf "$dir"
    fi
    [ -z "$candidate" ] || rm -f "$candidate"
}

trap cleanup EXIT

if [ "$action" = disconnect ]; then
    cmp -s "$file" "$ACTIVE" ||
        reply "409 Conflict" "Профиль больше не активен"
    /opt/etc/xkeen-manager/traffic.sh --locked >/opt/var/log/xkeen-manager-traffic.log 2>&1 || : # XKM_TRAFFIC_HOOK
    if XKEEN_FOREGROUND=1 /opt/sbin/xkeen -stop 9>&- >/opt/var/log/xkeen-manager-control.log 2>&1 && ! pidof xray >/dev/null 2>&1; then
        reply "200 OK" "XKeen остановлен"
    else
        reply "500 Internal Server Error" "Не удалось остановить XKeen"
    fi
fi

dir=$(mktemp -d /opt/tmp/xkeen-test.XXXXXX) ||
    reply "500 Internal Server Error" "Ошибка создания каталога"

helper=/opt/etc/xkeen-manager/v140/backend/xray-config-snapshot.sh
[ -r "$helper" ] || reply "500 Internal Server Error" "Ошибка проверки"
. "$helper"
original="$dir/.original-outbounds"
copy_xray_config_snapshot "$BASE/configs" "$dir" 04_outbounds.json "$original" &&
cp "$file" "$dir/04_outbounds.json" ||
    reply "500 Internal Server Error" "Ошибка копирования"

if ! XRAY_LOCATION_ASSET="$BASE/dat" \
     /opt/sbin/xray run -test -confdir "$dir" >/dev/null 2>&1; then
    reply "400 Bad Request" "Конфигурация Xray не прошла проверку"
fi

/opt/etc/xkeen-manager/traffic.sh --locked >/opt/var/log/xkeen-manager-traffic.log 2>&1 || : # XKM_TRAFFIC_HOOK
candidate=$(mktemp "$BASE/configs/.xkeen-manager.XXXXXX") ||
    reply "500 Internal Server Error" "Ошибка создания файла"

xray_config_snapshot_matches "$BASE/configs" "$dir" 04_outbounds.json "$original" ||
    reply "409 Conflict" "Конфигурация изменена вручную"

cp "$dir/04_outbounds.json" "$candidate" &&
chmod 600 "$candidate" &&
mv -f "$candidate" "$ACTIVE" ||
    reply "500 Internal Server Error" "Ошибка применения профиля"

old_pid=$(pidof xray 2>/dev/null)
if XKEEN_FOREGROUND=1 /opt/sbin/xkeen -restart 9>&- >/opt/var/log/xkeen-manager-control.log 2>&1; then
    new_pid=$(pidof xray 2>/dev/null)
    [ -n "$new_pid" ] && [ "$new_pid" != "$old_pid" ] ||
        reply "500 Internal Server Error" "Перезапуск Xray не подтверждён"
    reply "200 OK" "Перезапуск XKeen завершён"
else
    reply "500 Internal Server Error" "Ошибка перезапуска XKeen"
fi
