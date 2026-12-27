#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/bin:/sbin
umask 077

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
[ "$CONTENT_LENGTH" -le 32768 ] ||
    reply "400 Bad Request" "Некорректный размер запроса"

body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)

data=$(printf '%s' "$body" | jq -sce '
    select(length == 1) | .[0] |
    select(type == "object") |
    select(.action == "edit" or .action == "remove" or .action == "remove-linked") |
    select(.action != "remove-linked" or
        (.confirmed == true and (.owners | type=="array" and length>0 and length<=50) and
         all(.owners[]; (.id|type=="string") and (.name|type=="string")))) |
    select((.ref | type) == "string") |
    select((.ref | length) <= 256) |
    select((.name // "" | type) == "string") |
    select((.description // "" | type) == "string") |
    {action,ref,name:(.name // ""),description:(.description // "")} |
    select(all(.[]; explode | all(.[]; . >= 32 and . != 127)))
') || reply "400 Bad Request" "Некорректные данные"

action=$(printf '%s' "$data" | jq -r '.action')
ref=$(printf '%s' "$data" | jq -r '.ref')
name=$(printf '%s' "$data" | jq -r '.name')
description=$(printf '%s' "$data" | jq -r '.description')

owners='[]'
if [ "$action" = remove-linked ]; then
    owners=$(printf '%s' "$body" | jq -ce '.owners | map({id,name})') ||
        reply "400 Bad Request" "Некорректный список профилей"
fi

if result=$(
    /opt/etc/xkeen-manager/v140/backend/routing-catalog-edit.sh \
        "$action" "$ref" "$name" "$description" "$owners" 2>&1
); then

    if [ "$action" = edit ]; then
        reply "200 OK" "Категория обновлена"
    else
        reply "200 OK" "Категория удалена из каталога"
    fi

else
    code=$?

    case "$code" in
        2)
            reply "409 Conflict" "Категория защищена или не найдена"
            ;;
        3)
            reply "400 Bad Request" "Недопустимое название или описание"
            ;;
        4)
            case "$result" in
                "Profile list changed")
                    reply "409 Conflict" "Список профилей изменился. Обновите источники и повторите удаление."
                    ;;
                "Category is used in active routing"|"Category is assigned in routing")
                    reply "409 Conflict" "Категория используется в действующей маршрутизации"
                    ;;
                "Category is used in saved profiles")
                    reply "409 Conflict" "Категория используется в сохранённых профилях"
                    ;;
                *)
                    reply "409 Conflict" "Выполняется другая операция"
                    ;;
            esac
            ;;
        *)
            reply "500 Internal Server Error" "Ошибка изменения каталога"
            ;;
    esac
fi
