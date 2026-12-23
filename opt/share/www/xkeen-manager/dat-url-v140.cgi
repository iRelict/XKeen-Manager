#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
DAT=/opt/etc/xray/dat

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
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] &&
[ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] ||
    error "403 Forbidden" "Доступ запрещён"

[ "${REQUEST_METHOD:-}" = POST ] ||
    error "405 Method Not Allowed" "Метод не поддерживается"

case "${CONTENT_LENGTH:-}" in
    ''|*[!0-9]*)
        error "400 Bad Request" "Некорректный запрос"
        ;;
esac

[ "$CONTENT_LENGTH" -gt 0 ] &&
[ "$CONTENT_LENGTH" -le 8192 ] ||
    error "400 Bad Request" "Некорректный размер запроса"

work=$(mktemp -d "$DIR/url-api.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

head -c "$CONTENT_LENGTH" > "$work/request.json"

[ "$(wc -c < "$work/request.json")" -eq "$CONTENT_LENGTH" ] ||
    error "400 Bad Request" "Неполный запрос"

jq -e -f "$DIR/dat-url-request.jq" "$work/request.json" >/dev/null 2>&1 ||
    error "400 Bad Request" "Некорректные параметры источника"

url=$(jq -r '.url' "$work/request.json")
slug=$(jq -r '.slug' "$work/request.json")
description=$(jq -r '.description' "$work/request.json")
sha=$(jq -r '.sha256' "$work/request.json")

exec 7>"$DIR/repository-download.lock"

flock -n 7 ||
    error "409 Conflict" "Уже выполняется загрузка"

for file in \
    "$DAT/geosite_xkm_$slug.dat" \
    "$DAT/geoip_xkm_$slug.dat"
do
    if [ -e "$file" ] || [ -L "$file" ]; then
        error "409 Conflict" "Имя источника уже занято"
    fi
done

if result=$("$DIR/dat-url-install.sh" install \
    "$url" "$slug" "$description" "$sha" \
    2>"$work/error.log")
then
    response "201 Created" "$result"

else
    rc=$?

    cp "$work/error.log" "$DIR/url-last-error.log" || :

    case "$rc" in
        3) error "422 Unprocessable Entity" "База или контрольная сумма не прошла проверку" ;;
        4) error "409 Conflict" "Источник существует или выполняется другая операция" ;;
        *) error "502 Bad Gateway" "Не удалось безопасно загрузить источник" ;;
    esac
fi
