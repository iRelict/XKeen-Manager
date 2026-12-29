#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
set -f

WEB=/opt/share/www/xkeen-manager

exec 8>/opt/var/run/xkeen-manager-autocheck.flock || exit 1
flock -n 8 || exit 0

# The minute job starts at :00. Give it the first half of each minute and
# start each profile at :30. Retries release the probe lock between attempts.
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

        if [ -n "$monitored" ]; then
            seconds=$(date +%s) || exit 1
            delay=$(((90 - seconds % 60) % 60))
            [ "$delay" = 0 ] || sleep "$delay" || exit 1
            [ -f /opt/etc/xkeen-manager/autocheck.enabled ] || exit 0
        fi
        token=''
        for attempt in 0 1 2; do
            case "$attempt" in
                1) sleep 3 || exit 1 ;;
                2) sleep 5 || exit 1 ;;
            esac
            if [ "$attempt" != 0 ] && [ ! -f /opt/etc/xkeen-manager/autocheck.enabled ]; then exit 0; fi
            body=$(jq -cn --arg name "$name" --arg t "$token" '{name:$name,series:true,retryToken:$t}')
            response=$(printf '%s' "$body" | env \
                REMOTE_USER=admin REQUEST_METHOD=POST HTTP_X_XKEEN_MANAGER=1 \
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
                        echo "$name: занято, повтор через 75 с после обхода"
                    else
                        echo "$name: занято, пропуск до следующего запуска"
                    fi ;;
                *) echo "$name: ошибка проверки" ;;
            esac
            break
        done
        sleep 1
    done
}

# One delayed pass only for initial lock conflicts. Keep the batch lock, but no VPN probe lock.
retry=''
check_profiles first $names
if [ -n "$retry" ]; then
    sleep 75 || exit 1
    [ -f /opt/etc/xkeen-manager/autocheck.enabled ] || exit 0
    check_profiles retry $retry
fi
