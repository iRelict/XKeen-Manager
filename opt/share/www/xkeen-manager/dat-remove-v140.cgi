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
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] &&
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
            case "$result" in
                "Default Xray database")
                    reply "409 Conflict" "Это стандартная база Xray для правил geoip или geosite"
                    ;;
                "XKeen update database")
                    reply "409 Conflict" "Имя базы зарезервировано штатной установкой и обновлением XKeen"
                    ;;
                *)
                    reply "409 Conflict" "Файл базы отсутствует"
                    ;;
            esac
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
                "Source is referenced in a VPN profile")
                    reply "409 Conflict" "Источник используется в сохранённом VPN-профиле"
                    ;;
                "Source is referenced in saved category assignments")
                    reply "409 Conflict" "Источник используется в сохранённых назначениях категорий"
                    ;;
                "Source is referenced in the base routing")
                    reply "409 Conflict" "Источник используется в базовых правилах маршрутизации"
                    ;;
                "Source is referenced in active Xray configuration")
                    reply "409 Conflict" "Источник используется в действующей конфигурации Xray"
                    ;;
                "Source is configured for XKeen updates"|"Source is referenced in the update schedule")
                    reply "409 Conflict" "Источник указан в обновлениях XKeen или в расписании"
                    ;;
                "Source is a filesystem alias"|"Source has a filesystem alias")
                    reply "409 Conflict" "Источник имеет файловый псевдоним"
                    ;;
                "Source was modified outside manager")
                    reply "409 Conflict" "Файл был изменён вне менеджера"
                    ;;
                "Source is being read")
                    reply "409 Conflict" "Список категорий этой базы сейчас читается"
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
