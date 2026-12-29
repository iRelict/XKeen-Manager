#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
set -f

WEB=/opt/share/www/xkeen-manager
DIR=/opt/etc/xkeen-manager
[ -f "$DIR/autocheck.enabled" ] || exit 0

# Only the managed cron tick uses the interval. A direct run remains a one-off sweep.
if [ "${1:-}" = --tick ]; then
    period=60
    anchor=0
    if [ -f "$DIR/autocheck.interval" ]; then
        read -r period anchor < "$DIR/autocheck.interval" || exit 1
        case "$period" in ''|0*|*[!0-9]*) exit 1;; esac
        case "$anchor" in ''|0[0-9]*|*[!0-9]*) exit 1;; esac
        [ "$period" -ge 5 ] && [ "$period" -le 1440 ] && [ "$anchor" -ge 0 ] || exit 1
    fi
    if [ $((60 % period)) -eq 0 ]; then
        # Preserve the local top of hour, including half-hour time zones.
        minute=$(date +%M) || exit 1
        minute=$((1$minute - 100))
    else
        now=$(date +%s) || exit 1
        minute=$((now / 60 - anchor))
        [ "$minute" -gt 0 ] || exit 0
    fi
    [ $((minute % period)) -eq 0 ] || exit 0
fi

exec 8>/opt/var/run/xkeen-manager-autocheck.flock || exit 1
flock -n 8 || exit 0

# Serial fresh probes can run alongside the minute job on the live listeners.
monitored=''
if [ -f /opt/etc/xkeen-manager/failover.json ]; then
    monitored=$(jq -er 'select(.enabled == true) | .primary' /opt/etc/xkeen-manager/failover.json) || monitored=''
fi
names=$("$WEB/profiles.cgi" | sed '1,3d' | jq -er --arg monitored "$monitored" '
    map(select(.name != $monitored or .check.checked_at == null or
        .check.checked_at > now or now - .check.checked_at >= 120) | .name) | join("\n")') || exit 1

check_profiles() {
    pass=$1
    shift
    for name in "$@"; do
        case "$name" in
            ''|before_*|*[!a-zA-Z0-9_-]*) continue ;;
        esac

        [ -f /opt/etc/xkeen-manager/autocheck.enabled ] || exit 0
        token=''
        for attempt in 0 1 2; do
            case "$attempt" in
                1) sleep 3 || exit 1 ;;
                2) sleep 5 || exit 1 ;;
            esac
            if [ "$attempt" != 0 ] && [ ! -f /opt/etc/xkeen-manager/autocheck.enabled ]; then exit 0; fi
            body=$(jq -cn --arg name "$name" --arg t "$token" '{name:$name,series:true,retryToken:$t}')
            response=$(printf '%s' "$body" | env \
                XKM_HOURLY=1 REMOTE_USER=admin REQUEST_METHOD=POST HTTP_X_XKEEN_MANAGER=1 \
                XKM_ALLOWED_HOST=localhost HTTP_HOST=localhost CONTENT_LENGTH="${#body}" \
                "$WEB/check.cgi" 8>&-)
            case "$response" in
                "Status: 200 OK"*)
                    token=$(printf '%s\n' "$response" | sed '1,/^[[:space:]]*$/d' |
                        jq -er '.retryToken | strings | select(length>0)' 2>/dev/null) || token=''
                    [ -n "$token" ] && continue
                    echo "$name: OK" ;;
                "Status: 409 Conflict"*)
                    if [ "$pass" = first ] && [ "$attempt" = 0 ]; then
                        retry="$retry $name"
                        echo "$name: занято, повтор через 3 с после обхода"
                    else
                        echo "$name: занято, пропуск до следующего запуска"
                    fi ;;
                *) echo "$name: ошибка проверки" ;;
            esac
            break
        done
    done
}

# One delayed pass only for initial lock conflicts. Keep the batch lock, but no VPN probe lock.
retry=''
check_profiles first $names
if [ -n "$retry" ]; then
    sleep 3 || exit 1
    [ -f /opt/etc/xkeen-manager/autocheck.enabled ] || exit 0
    check_profiles retry $retry
fi
