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
paused=false
if [ "$mode" != off ] && [ -s "$active" ] && jq -e '.outbounds[]|select(.tag=="vless-reality" and .protocol=="blackhole")' "$active" >/dev/null; then
    paused=true
fi
case "$1" in
    restore)
        [ "$mode" != off ] || exit 0
        ensure
        exit 0 ;;
    prepare)
        [ "$mode" != off ] || exit 1
        [ "$(current_marks)" = "$marks" ] || exit 1
        ensure
        echo "$mode"
        exit 0 ;;
    selective|strict)
        [ "$paused" = false ] || exit 1
        pidof xray >/dev/null
        jq -e '(.outbounds|length)==2 and
            any(.outbounds[];.tag=="vless-reality" and .protocol=="vless") and
            any(.outbounds[];.tag=="direct" and .protocol=="freedom")' "$active" >/dev/null
        fresh=$(current_marks)
        [ -n "$fresh" ] || exit 1
        for f in "$hook" "$boot"; do
            [ ! -L "$f" ] && { [ ! -e "$f" ] || grep -qx '# XKeen Manager guard' "$f"; } || exit 1
        done
        if [ "$mode" = off ]; then
            for fw in iptables ip6tables; do
                "$fw" -w -S FORWARD >/dev/null
                if "$fw" -w -S "$chain" >/dev/null 2>&1; then exit 1; fi
            done
        fi
        # Test both families before writing persistent state or changing any rules.
        marks=$fresh
        for fw in iptables ip6tables; do
            family "$fw"
            rules | "$fw-restore" --test --noflush
        done
        mode=$1
        tmp=$(mktemp "$base/.guard.XXXXXX")
        jq -n --arg m "$mode" --arg s "$marks" '{mode:$m,marks:($s|split(" "))}' >"$tmp"
        mv -f "$tmp" "$state"
        write_hook "$hook"
        write_hook "$boot"
        ensure ;;
    off)
        if [ "$mode" != off ]; then
            if [ "$paused" = true ]; then
                XKEEN_FOREGROUND=1 /opt/sbin/xkeen -stop 8>&- 9>&- >/dev/null 2>&1
                if pidof xray >/dev/null; then exit 1; fi
            fi
            for f in "$hook" "$boot"; do
                if [ -f "$f" ]; then grep -qx '# XKeen Manager guard' "$f" && rm -f "$f" || exit 1; fi
            done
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
jq -cn --arg mode "$mode" --argjson ready "$ready" --argjson paused "$paused" \
    '{mode:$mode,ready:$ready,paused:($paused and $mode!="off")}'
