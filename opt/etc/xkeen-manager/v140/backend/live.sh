# Entware pidof follows the xkm-probe symlink back to xray. Ignore only
# confirmed probes. Keep unknown PIDs so ambiguous service snapshots fail closed.
xkm_service_pids() (
    found=
    for candidate in $(pidof xray 2>/dev/null); do
        case "$candidate" in ''|*[!0-9]*) continue ;; esac
        comm=
        if [ -r "/proc/$candidate/comm" ]; then
            read -r comm < "/proc/$candidate/comm" || :
        fi
        [ "$comm" != xkm-probe ] || continue
        found="${found:+$found }$candidate"
    done
    [ -n "$found" ] || return 1
    printf '%s\n' "$found"
)

# Xray must own BOTH fixed loopback listeners throughout a check.
# Never count a listener collision or service restart as an outage.
live_identity() (
    netstat -lntp 2>/dev/null | awk '
        $4=="127.0.0.1:18087"{a=$7}
        $4=="127.0.0.1:18088"{b=$7}
        END{if(a==b && a~/^[1-9][0-9]*\/xray$/){split(a,x,"/");print x[1]}else exit 1}' |
    {
        read -r n || exit 1
        [ "$(cat "/proc/$n/comm" 2>/dev/null)" = xray ] || exit 1
        awk '{print $1 ":" $22}' "/proc/$n/stat"
    }
)
live_ready() {
    jq -e -L /opt/etc/xkeen-manager/v140/backend 'include "live"; live_enabled' \
        /opt/etc/xray/configs/05_routing.json >/dev/null 2>&1
}

# Only received VPN payload counts. A missing counter cannot authorize a restart.
live_downlink() (
    raw=$(timeout 4 /opt/sbin/xray api statsquery --server=127.0.0.1:10085 \
        -pattern 'outbound>>>vless-reality>>>traffic>>>' 9>&- 2>/dev/null) || exit 1
    printf '%s' "$raw" | jq -er '
        [.stat[] | select(.name=="outbound>>>vless-reality>>>traffic>>>downlink")] |
        select(length==1) | .[0] | (.value // 0) | tonumber | select(.>=0 and floor==.)'
)
