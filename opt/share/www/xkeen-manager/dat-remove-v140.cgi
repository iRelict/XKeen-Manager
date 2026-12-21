#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/bin:/sbin

reply() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json; charset=utf-8\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    jq -n --arg message "$2" '{message:$message}'
    exit 0
}

[ "${REMOTE_USER:-}" = admin ] &&
[ "${HTTP_HOST:-}" = "192.168.1.1:8080" ] &&
[ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] ||
    reply "403 Forbidden" "Доступ запрещён"

[ "${REQUEST_METHOD:-}" = POST ] ||
    reply "405 Method Not Allowed" "Метод запрещён"

case "${CONTENT_LENGTH:-}" in
    ''|*[!0-9]*)
        reply "400 Bad Request" "Некорректный запрос"
        ;;
esac

[ "$CONTENT_LENGTH" -gt 0 ] &&
[ "$CONTENT_LENGTH" -le 1024 ] ||
    reply "400 Bad Request" "Некорректный размер запроса"

body=$(head -c "$CONTENT_LENGTH")

file=$(printf '%s' "$body" | jq -ser '
    select(length == 1) | .[0] |
    select(type == "object") |
    .file |
    select(type == "string") |
    select(length > 0 and length <= 128) |
    select(explode | all(.[]; . >= 32 and . != 127))
') || reply "400 Bad Request" "Некорректное имя источника"

if result=$(
    /opt/etc/xkeen-manager/v140/dat-remove.sh remove "$file" 2>&1
); then
    reply "200 OK" "Источник удалён"
else
    code=$?

    case "$code" in
        2)
            reply "409 Conflict" "Источник защищён или установлен не менеджером"
            ;;
        3)
            reply "400 Bad Request" "Некорректное имя источника"
            ;;
        4)
            case "$result" in
                "Source is referenced in routing-catalog.json")
                    reply "409 Conflict" "Сначала удалите зарегистрированные категории этой базы"
                    ;;
                "Source is referenced in routing-profiles.json")
                    reply "409 Conflict" "Источник используется в сохранённых профилях"
                    ;;
                "Source is referenced in "*)
                    reply "409 Conflict" "Источник используется в конфигурации Xray"
                    ;;
                "Source has a filesystem alias")
                    reply "409 Conflict" "Источник имеет файловый псевдоним"
                    ;;
                "Source was modified outside manager")
                    reply "409 Conflict" "Файл был изменён вне менеджера"
                    ;;
                *)
                    reply "409 Conflict" "Выполняется другая операция"
                    ;;
            esac
            ;;
        *)
            reply "500 Internal Server Error" "Не удалось безопасно удалить источник"
            ;;
    esac
fi
