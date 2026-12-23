#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager/v140/backend

reply() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'

    jq -cn --arg message "$2" '{message:$message}'
    exit 0
}

[ "$REMOTE_USER" = admin ] ||
    reply "403 Forbidden" "Нет авторизации"

[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply "403 Forbidden" "Недопустимый адрес"

[ "$REQUEST_METHOD" = POST ] ||
    reply "405 Method Not Allowed" "Недопустимый метод"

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

printf '%s' "$body" | jq -e '
    type == "object" and

    all(
        .file, .category, .name, .description;
        type == "string" and
        all(explode[]; . >= 32 and . != 127)
    )
' >/dev/null 2>&1 ||
    reply "400 Bad Request" "Некорректные данные"

file=$(printf '%s' "$body" | jq -r '.file')
category=$(printf '%s' "$body" | jq -r '.category')
name=$(printf '%s' "$body" | jq -r '.name')
description=$(printf '%s' "$body" | jq -r '.description')

if result=$("$DIR/routing-catalog-add.sh" \
    "$file" "$category" "$name" "$description" 2>&1)
then
    reply "200 OK" "Категория добавлена"
fi

case "$result" in
    *"Category already registered"*)
        reply "409 Conflict" "Категория уже зарегистрирована"
        ;;
    *"Another operation is running"*)
        reply "409 Conflict" "Другая операция уже выполняется"
        ;;
    *"Xray configuration changed"*)
        reply "409 Conflict" "Конфигурация изменена вручную"
        ;;
    *"Category validation failed"*)
        reply "422 Unprocessable Entity" "Xray не подтвердил категорию"
        ;;
    *"Invalid"*|*"Database not found"*|*"Unknown database type"*)
        reply "400 Bad Request" "Некорректные параметры категории"
        ;;
    *)
        reply "500 Internal Server Error" "Ошибка добавления категории"
        ;;
esac
