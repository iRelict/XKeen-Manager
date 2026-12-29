#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

FLAG=/opt/etc/xkeen-manager/autocheck.enabled
INTERVAL=/opt/etc/xkeen-manager/autocheck.interval
managed=false
period=60

reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
    printf '{"enabled":%s,"interval":%s,"managed":%s}\n' "$2" "$period" "$managed"
    exit
}

[ "$REMOTE_USER" = admin ] &&
[ "$HTTP_X_XKEEN_MANAGER" = 1 ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply "403 Forbidden" false

if grep -Fqx '* * * * * /opt/etc/xkeen-manager/autocheck.sh --tick >/dev/null 2>&1 # xkm-auto' /opt/var/spool/cron/crontabs/root 2>/dev/null; then
    managed=true
fi
if [ -f "$INTERVAL" ] && read -r saved anchor < "$INTERVAL"; then
    case "$saved" in ''|0*|*[!0-9]*) ;;
        *) if [ "$saved" -ge 5 ] && [ "$saved" -le 1440 ]; then period=$saved; fi ;;
    esac
fi
case "$REQUEST_METHOD" in
    GET) ;;
    POST)
        case "$CONTENT_LENGTH" in ''|*[!0-9]*|????*) reply "400 Bad Request" false;; esac
        [ "$CONTENT_LENGTH" -le 64 ] || reply "400 Bad Request" false
        value=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)
        [ "${#value}" -eq "$CONTENT_LENGTH" ] || reply "400 Bad Request" false
        case "$value" in
            1) touch "$FLAG" || reply "500 Internal Server Error" false ;;
            0) rm -f "$FLAG" || reply "500 Internal Server Error" false ;;
            *)
                minutes=$(printf '%s' "$value" | jq -ers '
                    select(length==1) | .[0] | select(type=="object" and keys==["interval"]) |
                    .interval | select(type=="number" and .>=5 and .<=1440 and .==floor) | . + 0
                ' 2>/dev/null) || reply "400 Bad Request" false
                [ "$managed" = true ] || reply "409 Conflict" false
                now=$(date +%s) || reply "500 Internal Server Error" false
                tmp=$(mktemp "$INTERVAL.XXXXXX") || reply "500 Internal Server Error" false
                trap 'rm -f "$tmp"' EXIT
                printf '%s %s\n' "$minutes" "$((now / 60))" > "$tmp" &&
                    mv -f "$tmp" "$INTERVAL" || reply "500 Internal Server Error" false
                trap - EXIT
                period=$minutes ;;
        esac
        ;;
    *) reply "405 Method Not Allowed" false ;;
esac

if [ -f "$FLAG" ]; then
    reply "200 OK" true
else
    reply "200 OK" false
fi
