#!/bin/sh
set -eu
export PATH=/opt/bin:/opt/sbin:/usr/bin:/bin
reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n%s\n' "$1" "$2"
    exit 0
}
[ "${REMOTE_USER:-}" = admin ] && [ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply '403 Forbidden' '{}'
case "${REQUEST_METHOD:-}" in
    GET) ;;
    POST)
        [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] || reply '403 Forbidden' '{}'
        case "${CONTENT_TYPE:-}" in application/json|application/json\;*) ;; *) reply '415 Unsupported Media Type' '{}';; esac
        case "${CONTENT_LENGTH:-}" in ''|*[!0-9]*|????*) reply '400 Bad Request' '{}';; esac
        [ "$CONTENT_LENGTH" -gt 0 ] && [ "$CONTENT_LENGTH" -le 96 ] || reply '400 Bad Request' '{}'
        action=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null | jq -ser '
            select(length==1) | .[0] | select(keys==["reset","since"] and .reset==true) |
            .since | select(type=="number" and .>0 and .==floor and .<1e15)') || reply '400 Bad Request' '{}'
        sh /opt/etc/xkeen-manager/v140/backend/ad-stats.sh reset "$action" >/dev/null 2>&1 || {
            case "$?" in
                2) reply '409 Conflict' '{}' ;;
                *) reply '503 Service Unavailable' '{}' ;;
            esac
        }
        ;;
    *) reply '405 Method Not Allowed' '{}';;
esac
offline() { reply '200 OK' '{"active":false}'; }
run=/tmp/xkm-adstats-v2
state=/opt/etc/xkeen-manager/ad-stats.total
active=false
if [ -s "$run/since" ] && [ -f "$run/count" ]; then
    [ ! -L "$run" ] && [ "$(ls -nd "$run" | awk '{print $1,$3}')" = "drwx------ 0" ] || offline
    read -r since offset < "$run/since" || offline
    offset=${offset:-0}
    read -r hits < "$run/count" || read -r hits < "$run/count" || offline
    case "$hits:$offset" in *[!0-9:]*|:*|*:|*:*:*) offline;; esac
    [ "${#hits}" -le 15 ] && [ "${#offset}" -le 15 ] && [ "$hits" -ge "$offset" ] || offline
    hits=$((hits - offset))
    if [ -s "$run/reader" ] && read -r reader < "$run/reader"; then
        case "$reader" in ''|*[!0-9]*) offline;; esac
        if [ "$(readlink "/proc/$reader/fd/0" 2>/dev/null || :)" = "$run/events" ]; then
            for pid in $(pidof xray 2>/dev/null || :); do
                if tr '\000' '\n' < "/proc/$pid/environ" 2>/dev/null |
                   grep -Fxq "XRAY_LOCATION_CONFDIR=$run/conf"; then
                    active=true
                    break
                fi
            done
        fi
    fi
elif [ -s "$state" ]; then
    read -r hits since < "$state" || offline
else
    offline
fi
case "$hits:$since" in *[!0-9:]*|:*|*:|0[0-9]*:*|*:0[0-9]*|*:*:*) offline;; esac
reply '200 OK' "{\"active\":$active,\"hits\":$hits,\"since\":$since}"
