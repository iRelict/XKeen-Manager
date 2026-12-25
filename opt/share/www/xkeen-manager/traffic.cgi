#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin

DATA=/opt/etc/xkeen-manager/traffic.json

header() {
    printf 'Status: %s\r\n' "$1"
    # Saved totals remain useful offline. Signal the gap separately from a true zero.
    if [ -f /opt/var/log/xkeen-manager-traffic.log ] &&
       grep -qx XKM_STATS_UNREACHABLE /opt/var/log/xkeen-manager-traffic.log; then
        printf 'X-XKeen-Stats: offline\r\n'
    fi
    printf 'Content-Type: application/json\r\nCache-Control: no-store\r\n\r\n'
}

if [ "$REMOTE_USER" != admin ] ||
   [ "$HTTP_X_XKEEN_MANAGER" != 1 ] ||
   [ -z "${XKM_ALLOWED_HOST:-}" ] || [ "${HTTP_HOST:-}" != "$XKM_ALLOWED_HOST" ]; then
    header "403 Forbidden"
    echo '{"error":"Forbidden"}'
    exit
fi

# MANUAL_TRAFFIC_UPDATE
case "$REQUEST_METHOD" in
    GET) ;;
    POST)
        exec 9>/opt/var/run/xkeen-manager.flock || exit 1
        flock -n 9 || {
            header "409 Conflict"
            echo "{\"error\":\"Busy\"}"
            exit
        }
        /opt/etc/xkeen-manager/traffic.sh --locked >/opt/var/log/xkeen-manager-traffic.log 2>&1 || {
            code=$?
            if [ "$code" = 75 ]; then
                header "503 Service Unavailable"
                echo '{"error":"stats_unreachable"}'
            else
                header "500 Internal Server Error"
                echo '{"error":"Update failed"}'
            fi
            exit 0
        }
        flock -u 9
        ;;
    *)
        header "405 Method Not Allowed"
        echo "{}"
        exit
        ;;
esac

if [ ! -f "$DATA" ]; then
    header "200 OK"
    echo '{"profiles":{}}'
    exit
fi

result=$(jq -ce \
    --arg today "$(date +%Y-%m-%d)" \
    --arg month "$(date +%Y-%m)" '
    def zero: {up:0,down:0};

    {
        profiles: ((.profiles // {}) | map_values({
            today: (.days[$today] // zero),
            month: (
                reduce (
                    (.days // {}) | to_entries[] |
                    select(.key | startswith($month + "-"))
                ) as $d (zero;
                    .up += ($d.value.up // 0) |
                    .down += ($d.value.down // 0)
                )
            ),
            total: (.total // zero)
        }))
    }
' "$DATA") || {
    header "500 Internal Server Error"
    echo '{"error":"Statistics unavailable"}'
    exit
}

header "200 OK"
printf '%s\n' "$result"
