#!/bin/sh
# Invoked by the authenticated CGI, control.cgi and the NDM/startup hooks.
set -eu
umask 077
export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
base=/opt/etc/xkeen-manager
state=$base/killswitch.json
proxy=/opt/etc/ndm/netfilter.d/proxy.sh
hook=/opt/etc/ndm/netfilter.d/xkm-guard.sh
boot=/opt/etc/init.d/S04xkmguard
active=/opt/etc/xray/configs/04_outbounds.json
chain=XKM_GUARD
exec 8>/opt/var/run/xkm-guard.lock
timeout 8 flock 8
mode=off
marks=
if [ -e "$state" ]; then
    mode=$(jq -er '.mode | select(.=="strict" or .=="selective")' "$state")
    marks=$(jq -er '.marks | select(length>0 and all(.[];type=="string" and startswith("0x") and length>=3 and length<=10 and
        (.[2:] | explode | all(.[]; (.>=48 and .<=57) or (.>=65 and .<=70) or (.>=97 and .<=102))))) | join(" ")' "$state")
fi

# Never source the generated proxy hook. Unknown policy formats are unsupported.
current_marks() {
    [ -s "$proxy" ] || return 1
    grep -Eq "^mode_proxy='(Hybrid|TProxy|Redirect)'$" "$proxy" || return 1
    grep -q "^user_policies=''" "$proxy" || return 1
    sed -nE "s/^policy_mark(_full)?='(0x[0-9a-fA-F]{1,8})'$/\\2/p" "$proxy" |
        jq -Rrs 'split("\n")|map(select(length>0))|unique|join(" ")'
}

# Redirected traffic terminates locally. FORWARD only sees packets
# attempting to pass through the router without the transparent proxy.
rules() {
    echo '*filter'
    echo ":$chain - [0:0]"
    echo "-F $chain"
    for net in $nets; do echo "-A $chain -d $net -j RETURN"; done
    for mark in $marks; do
        echo "-A $chain -m conntrack --ctdir ORIGINAL -m connmark --mark $mark -j DROP"
    done
    echo COMMIT
}

family() {
    case "$1" in
        iptables) nets='10.0.0.0/8 172.16.0.0/12 192.168.0.0/16' ;;
        ip6tables) nets='fc00::/7 fe80::/10' ;;
    esac
    tool=$1
}
verify() {
    first=$("$tool" -w -S FORWARD | awk '$1=="-A"{print;exit}')
    [ "$first" = "-A FORWARD -j $chain" ] || return 1
    for mark in $marks; do
        "$tool" -w -C "$chain" -m conntrack --ctdir ORIGINAL -m connmark --mark "$mark" -j DROP || return 1
    done
    count=$("$tool" -w -S "$chain" | grep -c '^-A ') || return 1
    set -- $marks $nets
    [ "$count" = "$#" ] || return 1
    for net in $nets; do "$tool" -w -C "$chain" -d "$net" -j RETURN || return 1; done
}
ensure() {
    for fw in iptables ip6tables; do
        family "$fw"
        if ! verify 2>/dev/null; then
            rules | "$fw-restore" --noflush
            first=$("$fw" -w -S FORWARD | awk '$1=="-A"{print;exit}')
            if [ "$first" != "-A FORWARD -j $chain" ]; then
                "$fw" -w -I FORWARD 1 -j "$chain"
            fi
            verify
        fi
    done
}
remove_rules() {
    for fw in iptables ip6tables; do
        "$fw" -w -S FORWARD >/dev/null
        while "$fw" -w -C FORWARD -j "$chain" 2>/dev/null; do
            "$fw" -w -D FORWARD -j "$chain"
        done
        if "$fw" -w -S "$chain" >/dev/null 2>&1; then
            "$fw" -w -F "$chain"
            "$fw" -w -X "$chain"
        fi
    done
}
write_hook() {
    tmp=$(mktemp "$1.XXXXXX")
    printf '%s\n' '#!/bin/sh' '# XKeen Manager guard' 'case "${1:-}" in stop) exit 0;; esac' \
        'exec /opt/etc/xkeen-manager/guard.sh restore' >"$tmp"
    chmod 755 "$tmp"
    mv -f "$tmp" "$1"
}
# A forwarded packet can become local INPUT after REDIRECT or TPROXY.
# When strict protection trips, stop it before the transparent proxy.
# Some Keenetic kernels accept addrtype in restore --test but reject
# the actual commit. Use individual router addresses, never WAN subnets.
local_addresses() {
    case "$tool" in
        iptables) version=-4; kind=inet ;;
        ip6tables) version=-6; kind=inet6 ;;
    esac
    addresses=$(ip "$version" addr show) || return 1
    locals=$(printf '%s\n' "$addresses" | awk -v kind="$kind" '
        $1==kind {split($2,a,"/"); if(a[1] ~ /^[0-9A-Fa-f:.]+$/ && !seen[a[1]]++) print a[1]}')
    [ "$tool" != iptables ] || [ -n "$locals" ]
}
trip_rules() {
    echo '*mangle'
    echo ':XKM_OFFLINE - [0:0]'
    echo '-F XKM_OFFLINE'
    for addr in $locals; do echo "-A XKM_OFFLINE -d $addr -j RETURN"; done
    for net in $nets; do echo "-A XKM_OFFLINE -d $net -j RETURN"; done
    for mark in $marks; do
        echo "-A XKM_OFFLINE -m conntrack --ctdir ORIGINAL -m connmark --mark $mark -j DROP"
    done
    echo COMMIT
}
tripped=false
health() {
    tripped=false
    [ "$mode" = strict ] || return 0
    tripped=true
    pidof xray >/dev/null 2>&1 || return 0
    hash=$(md5sum "$active") || return 0
    # Match the exact active config. Neither a backup probe nor an older
    # successful sample can release the block after a failed check.
    if jq -e --arg h "${hash%% *}" --argjson t "$(date +%s)" '
        [.[] | select(.fingerprint==$h)] | max_by(.checked_at) |
        .available==true and .checked_at<=$t and .checked_at>($t-100)
    ' "$base/results.json" >/dev/null 2>&1; then tripped=false; fi
}
trip_ok() {
    first=$("$tool" -w -t mangle -S PREROUTING | awk '$1=="-A"{print;exit}')
    [ "$first" = "-A PREROUTING -j XKM_OFFLINE" ] || return 1
    for addr in $locals $nets; do
        "$tool" -w -t mangle -C XKM_OFFLINE -d "$addr" -j RETURN || return 1
    done
    count=$("$tool" -w -t mangle -S XKM_OFFLINE | grep -c '^-A ') || return 1
    set -- $locals $nets $marks
    [ "$count" = "$#" ] || return 1
    for mark in $marks; do
        "$tool" -w -t mangle -C XKM_OFFLINE -m conntrack --ctdir ORIGINAL -m connmark --mark "$mark" -j DROP || return 1
    done
}
sync_trip() {
    health
    for fw in iptables ip6tables; do
        family "$fw"
        if [ "$tripped" = true ]; then
            local_addresses
            if ! trip_ok 2>/dev/null; then
                trip_rules | "$fw-restore" --noflush
                if [ "$first" != "-A PREROUTING -j XKM_OFFLINE" ]; then
                    "$fw" -w -t mangle -I PREROUTING 1 -j XKM_OFFLINE
                fi
                trip_ok
            fi
        else
            "$fw" -w -t mangle -S PREROUTING >/dev/null
            while "$fw" -w -t mangle -C PREROUTING -j XKM_OFFLINE 2>/dev/null; do
                "$fw" -w -t mangle -D PREROUTING -j XKM_OFFLINE
            done
            if "$fw" -w -t mangle -S XKM_OFFLINE >/dev/null 2>&1; then
                "$fw" -w -t mangle -F XKM_OFFLINE
                "$fw" -w -t mangle -X XKM_OFFLINE
            fi
        fi
    done
}
paused=false
if [ "$mode" != off ] && [ -s "$active" ] && jq -e '.outbounds[]|select(.tag=="vless-reality" and .protocol=="blackhole")' "$active" >/dev/null; then
    paused=true
fi
case "$1" in
    restore)
        [ "$mode" != off ] || exit 0
        ensure
        sync_trip
        exit 0 ;;
    prepare)
        [ "$mode" != off ] || exit 1
        [ "$(current_marks)" = "$marks" ] || exit 1
        ensure
        sync_trip
        echo "$mode"
        exit 0 ;;
    selective|strict)
        [ "$paused" = false ] || exit 1
        pidof xray >/dev/null
        jq -e '(.outbounds|length)==2 and
            any(.outbounds[];.tag=="vless-reality" and (.protocol | IN("vless","hysteria"))) and
            any(.outbounds[];.tag=="direct" and .protocol=="freedom")' "$active" >/dev/null
        fresh=$(current_marks)
        [ -n "$fresh" ] || exit 1
        for f in "$hook" "$boot"; do
            [ ! -L "$f" ] && { [ ! -e "$f" ] || grep -qx '# XKeen Manager guard' "$f"; } || exit 1
        done
        if [ "$mode" = off ]; then
            for fw in iptables ip6tables; do
                "$fw" -w -S FORWARD >/dev/null
                if "$fw" -w -t mangle -S XKM_OFFLINE >/dev/null 2>&1; then exit 1; fi
                if "$fw" -w -S "$chain" >/dev/null 2>&1; then exit 1; fi
            done
        fi
        # Test both families before writing persistent state or changing any rules.
        marks=$fresh
        for fw in iptables ip6tables; do
            family "$fw"
            rules | "$fw-restore" --test --noflush
            if [ "$1" = strict ]; then local_addresses; trip_rules | "$fw-restore" --test --noflush; fi
        done
        mode=$1
        tmp=$(mktemp "$base/.guard.XXXXXX")
        jq -n --arg m "$mode" --arg s "$marks" '{mode:$m,marks:($s|split(" "))}' >"$tmp"
        mv -f "$tmp" "$state"
        write_hook "$hook"
        write_hook "$boot"
        ensure
        sync_trip ;;
    off)
        if [ "$mode" != off ]; then
            if [ "$paused" = true ]; then
                XKEEN_FOREGROUND=1 /opt/sbin/xkeen -stop 8>&- 9>&- >/dev/null 2>&1
                if pidof xray >/dev/null; then exit 1; fi
            fi
            for f in "$hook" "$boot"; do
                if [ -f "$f" ]; then grep -qx '# XKeen Manager guard' "$f" && rm -f "$f" || exit 1; fi
            done
            mode=off
            sync_trip
            remove_rules
            rm -f "$state"
            mode=off
        fi ;;
    status) ;;
    *) exit 1 ;;
esac
ready=false
if [ "$mode" != off ] && [ -x "$hook" ] && [ -x "$boot" ] && [ "$(current_marks)" = "$marks" ]; then
    family iptables
    if verify 2>/dev/null; then
        family ip6tables
        if verify 2>/dev/null; then ready=true; fi
    fi
fi
if [ "$mode" = strict ]; then
    health
    for fw in iptables ip6tables; do
        family "$fw"
        if [ "$tripped" = true ]; then
            local_addresses && trip_ok 2>/dev/null || ready=false
        elif "$fw" -w -t mangle -C PREROUTING -j XKM_OFFLINE 2>/dev/null; then
            ready=false
        fi
    done
fi
jq -cn --argjson tripped "$tripped" --arg mode "$mode" --argjson ready "$ready" --argjson paused "$paused" \
    '{mode:$mode,tripped:$tripped,ready:$ready,paused:($paused and $mode!="off")}'
