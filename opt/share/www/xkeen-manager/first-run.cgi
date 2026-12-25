#!/bin/sh
# Only a dedicated, authenticated HTTPS panel created by install.sh auto can bootstrap.
set -eu
umask 077
export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
M=/opt/etc/xkeen-manager
B=$M/v140/backend
W=/opt/share/www/xkeen-manager
X=/opt/etc/xray
C=$X/configs
pending=$M/first-run.pending
out=04_outbounds.json
route=05_routing.json
saved=$M/first-run.backup

reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
    jq -n --arg status "$1" --arg message "$2" '{ok: ($status=="200 OK"),message:$message}'
    exit 0
}
deny() { reply '409 Conflict' 'Состояние изменилось. Обновите страницу. При ручных изменениях проверьте файлы Xray по SSH.'; }
fail() { reply '500 Internal Server Error' "$1"; }
[ "${HTTPS:-}" = on ] && [ "${REMOTE_USER:-}" = admin ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] &&
[ -f /opt/etc/xkm-web/managed ] || reply '403 Forbidden' 'Нужен вход admin по HTTPS.'
if [ "${REQUEST_METHOD:-}" = GET ]; then
    if [ "${QUERY_STRING:-}" = profiles ] && [ -f "$pending" ]; then
        . "$B/first-run.sh"
        printf 'Content-Type: application/json\r\nCache-Control: no-store\r\n\r\n'
        xkm_saved "$X" | jq -Rs 'split("\n") | map(select(length>0))'
        exit 0
    fi
    printf 'Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n'
    if [ ! -e "$pending" ]; then
        printf '\r\n'
        cat "$W/index.html"
    else
        printf "Content-Security-Policy: default-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n\r\n"
        cat "$W/first-run.html"
    fi
    exit 0
fi
[ "${REQUEST_METHOD:-}" = POST ] && [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] ||
    reply '403 Forbidden' 'Недопустимый запрос'
[ -f "$pending" ] && [ ! -L "$pending" ] || deny
case "${CONTENT_LENGTH:-}" in ''|*[!0-9]*|???????*) reply '400 Bad Request' 'Некорректная длина запроса';; esac
[ "$CONTENT_LENGTH" -gt 0 ] && [ "$CONTENT_LENGTH" -le 131072 ] || reply '413 Payload Too Large' 'Проверьте размер профиля.'
. "$B/first-apply.sh"
