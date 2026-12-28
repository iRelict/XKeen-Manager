#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager
META="$DIR/meta.json"
LOCK=/opt/var/run/xkeen-manager.flock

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

[ "$CONTENT_LENGTH" -le 32768 ] ||
    reply "413 Payload Too Large" "Запрос слишком большой"

body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)

printf '%s' "$body" | jq -es 'length == 1 and (.[0]|type == "object")' >/dev/null 2>&1 ||
    reply "400 Bad Request" "Некорректный JSON"

action=$(printf '%s' "$body" | jq -r '.action')

case "$action" in
    set)
        name=$(printf '%s' "$body" | jq -r '.name')
        case "$name" in
            ''|before_*|*[!a-zA-Z0-9_-]*)
                reply "400 Bad Request" "Некорректный профиль" ;;
        esac

        [ -f "/opt/etc/xray/04_outbounds_${name}.bak" ] ||
            reply "404 Not Found" "Профиль не найден"

        printf '%s' "$body" | jq -e '
            ((.field == "title" or .field == "comment") and
                (.value | type == "string" and length <= 1000)) or
            (.field == "reconnect" and (.value | IN("off","normal","persistent")))
        ' >/dev/null 2>&1 ||
            reply "400 Bad Request" "Некорректное значение"
        ;;
    order)
        printf '%s' "$body" | jq -e '
            .order |
            type == "array" and length <= 200 and
            all(.[]; type == "string") and
            (length == (unique | length))
        ' >/dev/null 2>&1 ||
            reply "400 Bad Request" "Некорректный порядок"
        ;;
    *)
        reply "400 Bad Request" "Неизвестное действие"
        ;;
esac

exec 9>"$LOCK" || reply "500 Internal Server Error" "Ошибка блокировки"
flock -n 9 ||
    reply "409 Conflict" "Другая операция уже выполняется"

if [ "$action" = set ]; then
    [ -f "/opt/etc/xray/04_outbounds_${name}.bak" ] && [ ! -L "/opt/etc/xray/04_outbounds_${name}.bak" ] ||
        reply "404 Not Found" "Профиль не найден"
fi
tmp=""
trap '[ -z "$tmp" ] || rm -f "$tmp"' EXIT

tmp=$(mktemp "$DIR/.meta.XXXXXX") ||
    reply "500 Internal Server Error" "Ошибка создания файла"

case "$action" in
    set)
        jq --argjson req "$body" \
          '.profiles[$req.name][$req.field] = $req.value' "$META" > "$tmp"
        ;;
    order)
        jq --argjson req "$body" \
          '.order = $req.order' "$META" > "$tmp"
        ;;
esac || reply "500 Internal Server Error" "Ошибка сохранения"

mv -f "$tmp" "$META" ||
    reply "500 Internal Server Error" "Ошибка записи"

state=/opt/var/run/xkm-reconnect.json
if [ "$action" = set ] && [ -f "$state" ] &&
   jq -e --argjson req "$body" '$req.field=="reconnect" and .name==$req.name and .mode!=$req.value' "$state" >/dev/null; then
    rm -f "$state"
fi
reply "200 OK" "Сохранено"
