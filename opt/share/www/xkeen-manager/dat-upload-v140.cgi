#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/bin:/sbin
umask 077

DIR=/opt/etc/xkeen-manager/v140
INSTALLER="$DIR/dat-install.sh"

reply() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json; charset=utf-8\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    printf '%s\n' "$2"
    exit 0
}

[ "${REMOTE_USER:-}" = admin ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] &&
[ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] ||
    reply "403 Forbidden" '{"message":"Доступ запрещён"}'

[ "${REQUEST_METHOD:-}" = POST ] ||
    reply "405 Method Not Allowed" '{"message":"Метод запрещён"}'

[ "${CONTENT_TYPE:-}" = "application/octet-stream" ] ||
    reply "415 Unsupported Media Type" '{"message":"Ожидается бинарный DAT-файл"}'

case "${CONTENT_LENGTH:-}" in
    ''|*[!0-9]*)
        reply "400 Bad Request" '{"message":"Некорректный размер файла"}'
        ;;
esac

[ "${#CONTENT_LENGTH}" -le 8 ] &&
[ "$CONTENT_LENGTH" -gt 0 ] &&
[ "$CONTENT_LENGTH" -le 33554432 ] ||
    reply "413 Payload Too Large" '{"message":"Максимальный размер файла — 32 МБ"}'

metadata="${HTTP_X_XKEEN_SOURCE:-}"

[ -n "$metadata" ] && [ "${#metadata}" -le 4096 ] ||
    reply "400 Bad Request" '{"message":"Не указаны параметры источника"}'

data=$(printf '%s' "$metadata" | base64 -d 2>/dev/null) ||
    reply "400 Bad Request" '{"message":"Некорректные параметры"}'

data=$(printf '%s' "$data" | jq -sce '
    select(length == 1) | .[0] |
    select(type == "object") |
    select((.slug | type) == "string") |
    select((.description // "" | type) == "string") |
    {slug,description:(.description // "")} |
    select(all(.[]; explode | all(.[]; . >= 32 and . != 127)))
') || reply "400 Bad Request" '{"message":"Некорректные параметры"}'

slug=$(printf '%s' "$data" | jq -r '.slug')
description=$(printf '%s' "$data" | jq -r '.description')

exec 7>"$DIR/dat-upload.lock"
flock -n 7 ||
    reply "409 Conflict" '{"message":"Выполняется другая загрузка"}'

work=$(mktemp -d "$DIR/upload.XXXXXX") ||
    reply "500 Internal Server Error" '{"message":"Ошибка временного каталога"}'

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

head -c "$CONTENT_LENGTH" > "$work/upload.dat" ||
    reply "400 Bad Request" '{"message":"Ошибка получения файла"}'

received=$(wc -c < "$work/upload.dat")

[ "$received" -eq "$CONTENT_LENGTH" ] ||
    reply "400 Bad Request" '{"message":"Файл получен не полностью"}'

if result=$(
    "$INSTALLER" "$work/upload.dat" "$slug" "$description" \
        2>"$work/error.log"
); then
    reply "201 Created" "$result"
else
    code=$?

    case "$code" in
        3)
            reply "422 Unprocessable Entity" '{"message":"Некорректный DAT-файл или параметры источника"}'
            ;;
        4)
            reply "409 Conflict" '{"message":"Источник уже существует или выполняется другая операция"}'
            ;;
        *)
            reply "500 Internal Server Error" '{"message":"Ошибка установки источника"}'
            ;;
    esac
fi
