#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin

DATA=/opt/etc/xkeen-manager/traffic.json

header() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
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
            header "500 Internal Server Error"
            echo "{\"error\":\"Update failed\"}"
            exit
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

full=false
[ "$QUERY_STRING" != history ] || full=true
result=$(jq -ce --argjson full "$full" \
    --arg today "$(date +%Y-%m-%d)" \
    --arg month "$(date +%Y-%m)" '
    . as $db | def zero: {up:0,down:0};

    def usage_since($start):
        reduce ((.days // {}) | to_entries[] | select(.key >= $start and .key <= $today))
            as $d (zero; .up += ($d.value.up // 0) | .down += ($d.value.down // 0));
    ($today+"T00:00:00Z"|fromdateiso8601) as $midnight |
    ($midnight | . - (((gmtime[6] + 6) % 7) * 86400)|todateiso8601|.[0:10]) as $week |
    ($midnight - 6 * 86400 | todateiso8601 | .[0:10]) as $last7 |
    ($midnight - 29 * 86400 | todateiso8601 | .[0:10]) as $last30 |
    {
        date:$today,weekStart:$week,last7Start:$last7,last30Start:$last30,
        hours:(if $full and $db.hourDate==$today then
            reduce ($db.profiles[] | (.hours // {}) | to_entries[]) as $h
            ({}; .[$h.key].up += $h.value.up | .[$h.key].down += $h.value.down) else {} end),
        days:(if $full then reduce (($db.profiles // {})[] | (.days // {}) | to_entries[]) as $d
          ({}; .[$d.key].up += ($d.value.up // 0) | .[$d.key].down += ($d.value.down // 0)) else null end),
        profiles: ((.profiles // {}) | map_values({
            hours:(if $full and $db.hourDate==$today then (.hours // {}) else {} end),
            days:(if $full then (.days // {}) else null end),
            today: (.days[$today] // zero),
            week: usage_since($week),
            last7: usage_since($last7),
            last30: usage_since($last30),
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
