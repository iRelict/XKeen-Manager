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

# The isolated transfer test includes the primary even if its live probe just ran.
names=$("$WEB/profiles.cgi" | sed '1,3d' | jq -er 'map(.name) | join("\n")') || exit 1

started=$(date +%s) || exit 1
manual=/opt/var/run/xkm-stability-manual

# Wait outside all probe and configuration locks. The browser refreshes the
# timestamp between rounds. During a long round the transfer lock suffices.
yield_to_manual() {
    remaining=190
    while [ -s "$manual" ] && [ "$remaining" -gt 0 ]; do
        read -r stamp < "$manual" || break
        case "$stamp" in ''|*[!0-9]*) break;; esac
        now=$(date +%s) || break
        if [ "$stamp" -gt "$now" ] || [ "$((now - stamp))" -ge 4 ]; then
            (exec 7>>/opt/var/run/xkeen-manager-probe-stability.flock && flock -n 7) && break
        fi
        [ -f "$DIR/autocheck.enabled" ] || exit 0
        sleep 1 || exit 1
        remaining=$((remaining - 1))
    done
}

# A complete manual result during this sweep supersedes the scheduled test
# of the same revision, including any rounds started before the interruption.
manual_completed() {
    [ -f "$manual" ] && [ -s /opt/var/run/xkm-stability.json ] || return 1
    hash=$(md5sum "/opt/etc/xray/04_outbounds_${name}.bak" 2>/dev/null) || return 1
    jq -e --arg name "$name" --arg hash "${hash%% *}" --argjson start "$started" '
        .[$name].last | .hourly==false and .hash==$hash and .at>=$start and .at<=now
    ' /opt/var/run/xkm-stability.json >/dev/null
}

check_profiles() {
    pass=$1
    shift
    for name in "$@"; do
        case "$name" in
            ''|before_*|*[!a-zA-Z0-9_-]*) continue ;;
        esac

        [ -f /opt/etc/xkeen-manager/autocheck.enabled ] || exit 0
        run=''
        for round in 1 2 3; do
            if [ "$round" = 1 ] || [ -s "$manual" ]; then
                yield_to_manual
                if manual_completed; then
                    echo "$name: проверено вручную"
                    break
                fi
            fi
            [ -f "$DIR/autocheck.enabled" ] || exit 0
            body=$(jq -cn --arg name "$name" --arg run "$run" --argjson round "$round" \
                '{name:$name,diagnostic:"stability",run:$run,round:$round}') || exit 1
            response=$(printf '%s' "$body" | env \
                XKM_HOURLY=1 REMOTE_USER=admin REQUEST_METHOD=POST HTTP_X_XKEEN_MANAGER=1 \
                XKM_ALLOWED_HOST=localhost HTTP_HOST=localhost CONTENT_LENGTH="${#body}" \
                "$WEB/check.cgi" 8>&-)
            case "$response" in
                "Status: 200 OK"*)
                    run=$(printf '%s\n' "$response" | sed '1,/^[[:space:]]*$/d' |
                        jq -er 'select(.scope=="stability" and (.targets|length)==3) | .run | strings | select(length>0)') ||
                        { echo "$name: invalid response"; break; }
                    [ "$round" = 3 ] || continue
                    echo "$name: OK" ;;
                "Status: 409 Conflict"*)
                    if [ "$pass" = first ] && [ "$round" = 1 ]; then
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
