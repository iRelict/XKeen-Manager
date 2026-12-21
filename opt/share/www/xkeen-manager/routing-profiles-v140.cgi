#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin

umask 077

DIR=/opt/etc/xkeen-manager
DB="$DIR/routing-profiles.json"
LIVE=/opt/etc/xray/configs/05_routing.json

reply() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    jq -n --arg message "$2" '{message:$message}'
    exit
}

[ "$REMOTE_USER" = admin ] ||
    reply "403 Forbidden" "Нет авторизации"

[ "$HTTP_HOST" = "192.168.1.1:8080" ] ||
    reply "403 Forbidden" "Недопустимый адрес"

if [ "$REQUEST_METHOD" = GET ]; then
    data=$(jq -ce 'select(.profiles | type == "array")' "$DB") ||
        reply "500 Internal Server Error" "Ошибка чтения профилей"

    printf 'Status: 200 OK\r\n'
    printf 'Content-Type: application/json\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    printf '%s\n' "$data"
    exit
fi

[ "$REQUEST_METHOD" = POST ] ||
    reply "405 Method Not Allowed" "Требуется POST"

[ "$HTTP_X_XKEEN_MANAGER" = 1 ] ||
    reply "403 Forbidden" "Недопустимый запрос"

case "$CONTENT_LENGTH" in
    ''|*[!0-9]*)
        reply "400 Bad Request" "Некорректный запрос"
        ;;
esac

[ "$CONTENT_LENGTH" -le 4096 ] ||
    reply "413 Payload Too Large" "Запрос слишком большой"

body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)

action=$(printf '%s' "$body" | jq -er '.action | strings') ||
    reply "400 Bad Request" "Некорректное действие"

id=$(printf '%s' "$body" | jq -r '.id // ""')

case "$action" in
    save|rename)
        name=$(printf '%s' "$body" | jq -er '
            .name |
            select(type == "string") |
            select(length > 0 and length <= 60) |
            select(all(explode[]; . >= 32 and . != 127))
        ') || reply "400 Bad Request" "Некорректное название"
        ;;
    delete) ;;
    *) reply "400 Bad Request" "Неизвестное действие" ;;
esac

exec 9>/opt/var/run/xkeen-manager.flock ||
    reply "500 Internal Server Error" "Ошибка блокировки"

flock -n 9 ||
    reply "409 Conflict" "Другая операция уже выполняется"

tmp=$(mktemp "$DIR/.routing-profiles.XXXXXX") ||
    reply "500 Internal Server Error" "Ошибка создания файла"

trap 'rm -f "$tmp"' EXIT

if [ "$action" = save ]; then

    count=$(jq '.profiles | length' "$DB")

    [ "$count" -lt 50 ] ||
        reply "409 Conflict" "Достигнут лимит профилей"

    enabled=$(jq -ce '[
        .routing.rules[] |
        select(.outboundTag == "vless-reality") |
        ((.domain // []) + (.ip // []))[] |
        select(startswith("ext:"))
    ]' "$LIVE") ||
        reply "500 Internal Server Error" "Ошибка чтения маршрутизации"

    custom=$(jq -ce -f "/opt/etc/xkeen-manager/v140/backend/routing-custom-read.jq" "$LIVE") ||
        reply "500 Internal Server Error" "Ошибка чтения правил"

    options=$(jq -ce -f "/opt/etc/xkeen-manager/v140/backend/routing-options-read.jq" "$LIVE") ||
        reply "500 Internal Server Error" "Ошибка чтения режима"

    if ! jq --arg id "$(date +%s)-$$" \
        --arg name "$name" \
        --argjson enabled "$enabled" \
        --argjson custom "$custom" \
        --argjson options "$options" '
        if any(.profiles[]; .name == $name) then
            error("Duplicate profile")
        else
            .profiles += [{
                id:$id,
                name:$name,
                enabled:$enabled,
                custom:$custom,
                options:$options
            }]
        end
    ' "$DB" > "$tmp"; then
        reply "409 Conflict" "Профиль с таким названием уже существует"
    fi

    message="Профиль сохранён"

else

    jq -e --arg id "$id" '
        any(.profiles[]; .id == $id)
    ' "$DB" >/dev/null ||
        reply "404 Not Found" "Профиль не найден"

    if [ "$action" = rename ]; then

        jq --arg id "$id" --arg name "$name" '
            if any(.profiles[]; .name == $name and .id != $id) then
                error("Duplicate profile")
            else
                (.profiles[] | select(.id == $id) | .name) = $name
            end
        ' "$DB" > "$tmp" ||
            reply "409 Conflict" "Название уже используется"

        message="Профиль переименован"
    else
        jq --arg id "$id" '
            .profiles |= map(select(.id != $id))
        ' "$DB" > "$tmp" ||
            reply "500 Internal Server Error" "Ошибка удаления"

        message="Профиль удалён"
    fi
fi

mv -f "$tmp" "$DB" ||
    reply "500 Internal Server Error" "Ошибка сохранения"

reply "200 OK" "$message"
