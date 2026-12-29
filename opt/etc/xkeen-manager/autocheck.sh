#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
set -f

WEB=/opt/share/www/xkeen-manager

exec 8>/opt/var/run/xkeen-manager-autocheck.flock || exit 1
flock -n 8 || exit 0

# The minute job starts at :00. Give it the first half of each minute and
# start at most one hourly probe at :30 (two 12-second requests plus startup).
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
    for item in "$@"; do
        retry_at=''
        name=$item
        if [ "$pass" = retry ]; then
            case "$item" in *:*) name=${item%%:*}; retry_at=${item#*:} ;; esac
        fi
        case "$name" in
            ''|before_*|*[!a-zA-Z0-9_-]*) continue ;;
        esac

        if [ -n "$monitored" ]; then
            seconds=$(date +%s) || exit 1
            delay=$(((90 - seconds % 60) % 60))
            [ "$delay" = 0 ] || sleep "$delay" || exit 1
            [ -f /opt/etc/xkeen-manager/autocheck.enabled ] || exit 0
        fi
        body=$(jq -cn --arg name "$name" '{name:$name}')

        response=$(printf '%s' "$body" | env \
            REMOTE_USER=admin \
            REQUEST_METHOD=POST \
            HTTP_X_XKEEN_MANAGER=1 \
            XKM_ALLOWED_HOST=localhost HTTP_HOST=localhost \
            CONTENT_LENGTH="${#body}" \
            XKM_HOURLY_PASS="$pass" XKM_RETRY_AT="$retry_at" \
            "$WEB/check.cgi" 8>&-)

        case "$response" in
            "Status: 200 OK"*)
                again=$(printf '%s\n' "$response" | sed '1,/^[[:space:]]*$/d' |
                    jq -er '.retryAt | numbers' 2>/dev/null) || again=''
                case "$pass:$again" in
                    first:[0-9]*) retry="$retry $name:$again"; echo "$name: повтор после обхода" ;;
                    *) echo "$name: OK" ;;
                esac
                ;;
            "Status: 409 Conflict"*)
                if [ "$pass" = first ]; then
                    retry="$retry $name"
                    echo "$name: занято, повтор через 75 с после обхода"
                else
                    echo "$name: занято, пропуск до следующего запуска"
                fi
                ;;
            *) echo "$name: ошибка проверки" ;;
        esac

        sleep 1
    done
}

# One delayed pass for conflicts and failed checks of idle recovery profiles. Keep the batch lock, but no VPN probe lock.
retry=''
check_profiles first $names
if [ -n "$retry" ]; then
    sleep 75 || exit 1
    [ -f /opt/etc/xkeen-manager/autocheck.enabled ] || exit 0
    check_profiles retry $retry
fi
