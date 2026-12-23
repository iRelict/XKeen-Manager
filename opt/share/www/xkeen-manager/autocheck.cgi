#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

FLAG=/opt/etc/xkeen-manager/autocheck.enabled

reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
    printf '{"enabled":%s}\n' "$2"
    exit
}

[ "$REMOTE_USER" = admin ] &&
[ "$HTTP_X_XKEEN_MANAGER" = 1 ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply "403 Forbidden" false

case "$REQUEST_METHOD" in
    GET) ;;
    POST)
        [ "$CONTENT_LENGTH" = 1 ] ||
            reply "400 Bad Request" false
        value=$(dd bs=1 count=1 2>/dev/null)
        case "$value" in
            1) touch "$FLAG" || reply "500 Internal Server Error" false ;;
            0) rm -f "$FLAG" || reply "500 Internal Server Error" false ;;
            *) reply "400 Bad Request" false ;;
        esac
        ;;
    *) reply "405 Method Not Allowed" false ;;
esac

if [ -f "$FLAG" ]; then
    reply "200 OK" true
else
    reply "200 OK" false
fi
