#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/bin:/sbin

respond() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json; charset=utf-8\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    printf '%s\n' "$2"
    exit 0
}

if [ "${REMOTE_USER:-}" != "admin" ] ||
   [ -z "${XKM_ALLOWED_HOST:-}" ] || [ "${HTTP_HOST:-}" != "$XKM_ALLOWED_HOST" ]; then
    respond "403 Forbidden" '{"message":"Доступ запрещён"}'
fi

[ "${REQUEST_METHOD:-}" = "GET" ] ||
    respond "405 Method Not Allowed" '{"message":"Метод запрещён"}'

case "${QUERY_STRING:-}" in
    file=*) file="${QUERY_STRING#file=}" ;;
    *) respond "400 Bad Request" '{"message":"Не указана база"}' ;;
esac

case "$file" in
    *[!a-zA-Z0-9._-]*)
        respond "400 Bad Request" '{"message":"Недопустимое имя файла"}'
        ;;
esac

case "$file" in
    geoip_*.dat|geosite_*.dat) ;;
    *) respond "400 Bad Request" '{"message":"Неизвестный тип базы"}' ;;
esac

if [ ! -f "/opt/etc/xray/dat/$file" ] ||
   [ -L "/opt/etc/xray/dat/$file" ]; then
    respond "404 Not Found" '{"message":"База не найдена"}'
fi

if categories=$(sh /opt/etc/xkeen-manager/v140/dat-category-cache.sh "$file" 2>/dev/null); then
    result=$(printf '%s\n' "$categories" | jq -Rsc '
        split("\n") |
        map(select(length > 0)) |
        {categories: ., count: length}
    ') || respond "500 Internal Server Error" '{"message":"Ошибка JSON"}'

    respond "200 OK" "$result"
else
    respond "422 Unprocessable Entity" '{"message":"Не удалось прочитать категории базы"}'
fi
