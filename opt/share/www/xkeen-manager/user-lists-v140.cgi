#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140

response() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json; charset=utf-8\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    printf '%s\n' "$2"
    exit 0
}

error() {
    response "$1" "$(jq -nc --arg message "$2" '{message:$message}')"
}

[ "${REMOTE_USER:-}" = admin ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    error "403 Forbidden" "Доступ запрещён"

case "${REQUEST_METHOD:-}" in
    GET)
        result=$("$DIR/user-lists.sh" get) ||
            error "500 Internal Server Error" "Не удалось получить списки"

        response "200 OK" "$result"
        ;;

    POST)
        [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] ||
            error "403 Forbidden" "Доступ запрещён"
        ;;

    *)
        error "405 Method Not Allowed" "Метод не поддерживается"
        ;;
esac

case "${CONTENT_LENGTH:-}" in
    ''|*[!0-9]*)
        error "400 Bad Request" "Некорректный запрос"
        ;;
esac

[ "$CONTENT_LENGTH" -gt 0 ] &&
[ "$CONTENT_LENGTH" -le 65536 ] ||
    error "400 Bad Request" "Превышен допустимый размер запроса"

work=$(mktemp -d "$DIR/user-lists-api.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

head -c "$CONTENT_LENGTH" > "$work/request.json"

[ "$(wc -c < "$work/request.json")" -eq "$CONTENT_LENGTH" ] ||
    error "400 Bad Request" "Неполный запрос"

jq -es '
    length == 1 and (.[0] | type == "object")
' "$work/request.json" >/dev/null 2>&1 ||
    error "400 Bad Request" "Некорректный JSON"

action=$(jq -er '.action | select(type == "string")' \
    "$work/request.json") ||
    error "400 Bad Request" "Не указано действие"

case "$action" in
    save|delete) ;;
    *) error "400 Bad Request" "Неизвестное действие" ;;
esac

if result=$("$DIR/user-lists.sh" "$action" \
    "$work/request.json" 2>"$work/error.log")
then
    response "200 OK" "$result"

else
    rc=$?

    case "$rc" in
        2) error "404 Not Found" "Список не найден" ;;
        3) error "422 Unprocessable Entity" "Некорректные параметры, домены или IP-адреса" ;;
        4) error "409 Conflict" "Имя списка занято или выполняется другая операция" ;;
        *) error "500 Internal Server Error" "Не удалось сохранить изменения" ;;
    esac
fi
