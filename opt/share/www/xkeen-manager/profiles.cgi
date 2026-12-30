#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin

META=/opt/etc/xkeen-manager/meta.json
RESULTS=/opt/etc/xkeen-manager/results.json

printf 'Content-Type: application/json\r\n'
printf 'Cache-Control: no-store\r\n\r\n'

# Failover monitors the primary, even when the reserve is in use.
primary=''
if [ -f /opt/etc/xkeen-manager/failover.json ]; then
    primary=$(jq -er 'if .enabled == false then ""
        elif .enabled == true and (.primary | type == "string") and .primary != ""
        then .primary else error("invalid failover") end' /opt/etc/xkeen-manager/failover.json 2>/dev/null) || primary='*'
fi

recovery=null
if [ -f /opt/var/run/xkm-reconnect.json ]; then
    recovery=$(jq -ce 'select(.at > now-180 and .at <= now+2)' /opt/var/run/xkm-reconnect.json 2>/dev/null) || recovery=null
fi
# A recent successful check can belong to a previous start of the same profile.
. /opt/etc/xkeen-manager/v140/backend/live.sh
running=false
if xkm_service_pids >/dev/null; then running=true; fi
session=""
if grep -q 'xkm-health-' /opt/etc/xray/configs/05_routing.json 2>/dev/null; then
    session=$(live_identity) || session=unavailable
fi
stability=/opt/var/run/xkm-stability.json
[ -s "$stability" ] || stability=/dev/null
progress={}
if [ -s /opt/var/run/xkm-check-retries.json ]; then
    progress=$(cat /opt/var/run/xkm-check-retries.json 2>/dev/null) || progress={}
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

    if [ "$running" = true ] &&
       cmp -s "$file" /opt/etc/xray/configs/04_outbounds.json; then
        active=true
    fi

    fingerprint=$(md5sum "$file" | cut -d' ' -f1)

    jq -Rs --arg name "$name" \
        --argjson active "$active" \
        --arg fingerprint "$fingerprint" \
        '
        # Return only known labels from the managed outbound. Never expose its settings.
        def tags:
            first(.outbounds[] | select(.tag=="vless-reality")) |
            (.streamSettings // {}) as $s |
            if .protocol=="hysteria" and (.settings.version // $s.hysteriaSettings.version)==2 then
                {protocol:"Hysteria 2",transport:"QUIC",
                 security:(if $s.security=="tls" then "TLS" else null end),
                 salamander:any($s.finalmask.udp[]?; .type=="salamander")}
            elif .protocol=="vless" then
                {protocol:"VLESS",
                 transport:({raw:"TCP",tcp:"TCP",ws:"WS",grpc:"gRPC",xhttp:"XHTTP",
                             splithttp:"XHTTP",httpupgrade:"HTTPUpgrade",kcp:"mKCP",
                             http:"HTTP",h2:"HTTP/2",quic:"QUIC"}[$s.network // "tcp"]),
                 security:({reality:"REALITY",tls:"TLS"}[$s.security // ""])}
            else null end;
        {name:$name,active:$active,fingerprint:$fingerprint,
         tags:((try (fromjson | tags) catch null) // null)}
        ' < "$file"

done | jq -s --slurpfile stability "$stability" --argjson progress "$progress" --arg session "$session" --argjson recovery "$recovery" --arg primary "$primary" --slurpfile meta "$META" --slurpfile results "$RESULTS" '
    $meta[0] as $m |
    $results[0] as $r |
    map(. as $p | . + {
        title: ($m.profiles[.name].title // .name),
        comment: ($m.profiles[.name].comment // ""),
        reconnect: ($m.profiles[.name].reconnect // "off"),
        recovery: (if .active and $recovery.name==.name and $recovery.mode==$m.profiles[.name].reconnect
            and $recovery.hash==.fingerprint then ($recovery | {status,attempt,next,at}) else null end),
        retry: ($progress[$p.name] | if .hash==$p.fingerprint and .until>now and .until<=now+65 and
            (if .id|startswith("live/") then $p.active and .id==("live/"+$session)
             elif .id=="fresh/idle" then ($p.active|not) else true end)
            then .step else null end),
        stability: ($stability[0][$p.name].last |
            if .hash==$p.fingerprint then {hits,at,latency,retries,hourly,rounds,issues,history:($stability[0][$p.name].history // [{hits,at}])} else null end),
        check: (
            if $r[$p.name].fingerprint == $p.fingerprint and
                (($p.active | not) or $session == "" or
                 ($session != "unavailable" and $r[$p.name].scope == "live" and $r[$p.name].session == $session))
            then $r[$p.name]
            else null
            end
        )
    } | del(.fingerprint, .check.fingerprint) |
    if .active then . + {dashboardProbeAllowed:($primary != "*" and $primary != .name), serverTime:(now | floor)} else . end) |
    sort_by([
        (.name as $id | ($m.order | index($id)) // 99999),
        .name
    ])
'
