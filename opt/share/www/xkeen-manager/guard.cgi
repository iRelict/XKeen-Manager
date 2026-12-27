#!/bin/sh
set -eu
umask 077
export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n%s\n' "$1" "$2"
    exit 0
}
[ "${REMOTE_USER:-}" = admin ] || reply '403 Forbidden' '{}'
case "${REQUEST_METHOD:-}" in
    GET) mode=status ;;
    POST)
        [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] && [ -n "${XKM_ALLOWED_HOST:-}" ] &&
        [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] || reply '403 Forbidden' '{}'
        case "${CONTENT_LENGTH:-}" in ''|*[!0-9]*) reply '400 Bad Request' '{}' ;; esac
        [ "$CONTENT_LENGTH" -le 128 ] || reply '413 Payload Too Large' '{}'
        mode=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null | jq -er '.mode') || reply '400 Bad Request' '{}'
        case "$mode" in selective|strict|off) ;; *) reply '400 Bad Request' '{}' ;; esac
        exec 9>/opt/var/run/xkeen-manager.flock
        timeout 3 flock 9 || reply '409 Conflict' '{}' ;;
    *) reply '405 Method Not Allowed' '{}' ;;
esac
out=$(/opt/etc/xkeen-manager/guard.sh "$mode") || reply '503 Service Unavailable' '{"code":"guard_error"}'
reply '200 OK' "$out"
