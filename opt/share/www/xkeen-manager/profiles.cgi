#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin

META=/opt/etc/xkeen-manager/meta.json
RESULTS=/opt/etc/xkeen-manager/results.json

printf 'Content-Type: application/json\r\n'
printf 'Cache-Control: no-store\r\n\r\n'

# The dashboard may initiate probes only when failover is explicitly off.
failover=false
if [ -f /opt/etc/xkeen-manager/failover.json ]; then
    jq -e '.enabled == false' /opt/etc/xkeen-manager/failover.json >/dev/null 2>&1 || failover=true
fi

for file in /opt/etc/xray/04_outbounds_*.bak; do
    [ -f "$file" ] || continue

    name="${file##*/}"
    name="${name#04_outbounds_}"
    name="${name%.bak}"

    case "$name" in
        before_*) continue ;;
    esac

    active=false

    if pidof xray >/dev/null 2>&1 &&
       cmp -s "$file" /opt/etc/xray/configs/04_outbounds.json; then
        active=true
    fi

    fingerprint=$(md5sum "$file" | cut -d' ' -f1)

    jq -n --arg name "$name" \
        --argjson active "$active" \
        --arg fingerprint "$fingerprint" \
        '{name:$name,active:$active,fingerprint:$fingerprint}'

done | jq -s --argjson failover "$failover" --slurpfile meta "$META" --slurpfile results "$RESULTS" '
    $meta[0] as $m |
    $results[0] as $r |
    map(. as $p | . + {
        title: ($m.profiles[.name].title // .name),
        comment: ($m.profiles[.name].comment // ""),
        check: (
            if $r[$p.name].fingerprint == $p.fingerprint
            then $r[$p.name]
            else null
            end
        )
    } | del(.fingerprint, .check.fingerprint) |
    if .active then . + {failoverEnabled:$failover, serverTime:(now | floor)} else . end) |
    sort_by([
        (.name as $id | ($m.order | index($id)) // 99999),
        .name
    ])
'
