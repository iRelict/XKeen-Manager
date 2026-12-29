#!/bin/sh
# Entware pidof also reports xkm-probe when its executable is a symlink.
service_pids() {
    found=
    for candidate in $(pidof xray 2>/dev/null); do
        case "$candidate" in ''|*[!0-9]*) continue;; esac
        comm=
        if [ -r "/proc/$candidate/comm" ]; then
            read -r comm < "/proc/$candidate/comm" || continue
        fi
        [ "$comm" != xkm-probe ] || continue
        found="${found:+$found }$candidate"
    done
    [ -n "$found" ] || return 1
    echo "$found"
}

export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n%s\n' "$1" "$2"
    exit
}
[ "$REMOTE_USER" = admin ] && [ -n "$XKM_ALLOWED_HOST" ] && [ "$HTTP_HOST" = "$XKM_ALLOWED_HOST" ] &&
    [ "$HTTP_X_XKEEN_MANAGER" = 1 ] || reply '403 Forbidden' '{}'
active=/opt/etc/xray/configs/04_outbounds.json
wan=$(ip -4 route show default 2>/dev/null | awk '$1=="default"{for(i=1;i<NF;i++)if($i=="dev"){print $(i+1);exit}}')
case "$wan" in *[!a-zA-Z0-9._-]*|lo|tun*|wg*|nwg*|xray*) wan=;; esac
public_ip() {
    curl -q -4 --proto '=https' --silent --fail --connect-timeout 4 --max-time 8 --max-filesize 64 "$@" https://api.ipify.org
}
probe() (
    active=/opt/etc/xray/configs/04_outbounds.json
    vpn="$work/vpn"
    mkdir "$vpn" || exit 20
    exec 9>>/opt/var/run/xkeen-manager.flock
    flock -n 9 || timeout 5 flock 9 || exit 20
    service=$(service_pids) || exit 20
    [ -n "$service" ] || exit 20
    sha256sum "$active" > "$work/active.sha" || exit 20
    if grep -q 'xkm-health-' /opt/etc/xray/configs/05_routing.json 2>/dev/null; then
        . /opt/etc/xkeen-manager/v140/backend/live.sh
        live_ready && session=$(live_identity) || exit 20
        exec 9>&-
        ip=$(public_ip --noproxy '*' --connect-to '::127.0.0.1:18088') || exit 20
        sha256sum -c "$work/active.sha" >/dev/null 2>&1 &&
            live_ready && [ "$session" = "$(live_identity)" ] || exit 20
        printf '%s' "$ip"
        exit 0
    fi
    jq -ce '{
        log:{loglevel:"none"},
        inbounds:[{listen:"127.0.0.1",port:18086,protocol:"socks",settings:{auth:"noauth",udp:false}}],
        outbounds:[.outbounds[] | select(.tag=="vless-reality")]
    } | select((.outbounds|length)==1 and (.outbounds[0].protocol | IN("vless","hysteria")) and
        .outbounds[0].proxySettings==null and .outbounds[0].streamSettings.sockopt.dialerProxy==null)
    ' "$active" > "$vpn/out.json" 2>/dev/null || exit 20
    exec 9>&-

    if netstat -lnt | grep -q ':18086[[:space:]]'; then exit 20; fi
    ln -s /opt/sbin/xray "$vpn/xkm-probe" || exit 20
    XRAY_LOCATION_ASSET=/opt/etc/xray/dat XRAY_LOCATION_CONFDIR="$vpn" \
        "$vpn/xkm-probe" run 8>&- >/dev/null 2>&1 &
    child=$!
    trap 'kill "$child" 2>/dev/null || :; wait "$child" 2>/dev/null || :' EXIT
    trap 'exit 20' HUP INT TERM
    sleep 2
    kill -0 "$child" 2>/dev/null || exit 20
    netstat -lntp 2>/dev/null | awk -v p="$child" '
        $4=="127.0.0.1:18086" && index($7,p"/")==1 {found=1} END{exit !found}' || exit 20
    sha256sum -c "$work/active.sha" >/dev/null 2>&1 || exit 20
    kill -0 "$service" 2>/dev/null || exit 20
    public_ip --noproxy '' --proxy socks5h://127.0.0.1:18086
)
if [ "$REQUEST_METHOD" = POST ]; then
    case "${CONTENT_LENGTH:-0}" in ''|*[!0-9]*) reply '400 Invalid' '{}';; esac
    [ "${CONTENT_LENGTH:-0}" -le 64 ] || reply '413 Too Large' '{}'
    if [ "${CONTENT_LENGTH:-0}" -gt 0 ]; then head -c "$CONTENT_LENGTH" >/dev/null; fi
    case "$QUERY_STRING" in
      wan) [ -n "$wan" ] || reply '503 Unavailable' '{}'
           address=$(public_ip --noproxy '*' --interface "if!$wan") || reply '503 Unavailable' '{}';;
      vpn)
           exec 8>/opt/var/run/xkm-ip.flock || reply '503 Unavailable' '{}'
           flock -n 8 || reply '409 Conflict' '{}'
           work=$(mktemp -d /tmp/xkm-ip.XXXXXX) || reply '503 Unavailable' '{}'
           trap 'rm -rf "$work"' EXIT
           address=$(probe) || reply '503 Unavailable' '{}';;
      *) reply '400 Invalid' '{}';;
    esac
    data=$(jq -cen --arg ip "$address" '$ip|split(".")|select(length==4 and all(.[];length>=1 and length<=3 and all(explode[]; .>=48 and .<=57) and tonumber<=255))|{ip:$ip}') || reply '503 Unavailable' '{}'
    reply '200 OK' "$data"
fi
[ "$REQUEST_METHOD" = GET ] || reply '405 Method Not Allowed' '{}'
up=$(cut -d. -f1 /proc/uptime)
pid=$(service_pids 2>/dev/null)
case "$pid" in ''|*[!0-9]*) pid=;; esac
started=
server=
protocol=
counters=null
if [ -n "$pid" ] && [ -r "$active" ]; then
    started=$(awk '{print $22}' "/proc/$pid/stat")
    protocol=$(jq -r '.outbounds[]|select(.tag=="vless-reality")|.protocol|strings' "$active" 2>/dev/null)
    server=$(jq -r '.outbounds[]|select(.tag=="vless-reality")|.settings|(.vnext[0] // .)|
        select((.address|type)=="string" and (.address|length)>0 and (.address|length)<=255 and
               (.address|explode|all(.[]; .>32 and .!=64 and .!=47 and .!=63 and .!=35)) and
               (.port|type)=="number" and .port>0 and .port<=65535)|
        (if (.address|contains(":")) then "["+.address+"]" else .address end)+":"+(.port|tostring)' "$active" 2>/dev/null)
    counters=$(timeout 3 /opt/sbin/xray api statsquery --server=127.0.0.1:10085 -pattern 'outbound>>>vless-reality>>>traffic>>>' 2>/dev/null |
        jq -ce 'def count($k): [.stat[]|select(.name==("outbound>>>vless-reality>>>traffic>>>"+$k))|(.value//0|tonumber)]|select(length==1)|.[0]; {up:count("uplink"),down:count("downlink")}') || counters=null
    [ "$(service_pids)" = "$pid" ] || reply '409 Conflict' '{}'
fi
model=
if [ "$QUERY_STRING" = info ]; then
    model=$(tr -d '\000' < /proc/device-tree/model 2>/dev/null | head -c 100)
    [ -n "$model" ] || model=$(awk -F': ' '/^machine[[:space:]]*:/{print $2;exit}' /proc/cpuinfo)
    case "$model" in [Uu]nknown*) model=;; esac
    if [ -z "$model" ] && command -v ndmc >/dev/null; then
        model=$(timeout 2 ndmc -c 'show version' 2>/dev/null | awk '/^[ \t]*model:/{sub(/^.*model:[ \t]*/,"");print;exit}')
    fi
fi
progress={}
if [ -s /opt/var/run/xkm-check-retries.json ]; then
    progress=$(cat /opt/var/run/xkm-check-retries.json 2>/dev/null) || progress={}
fi
data=$(jq -cn --argjson progress "$progress" --arg model "$model" --arg wan "$wan" --arg server "$server" --arg protocol "$protocol" --arg up "$up" --arg start "$started" --arg pid "$pid" --argjson counters "$counters" '
 {retrying:([$progress[]|select(.until>now and .until<=now+65)|.step]|add // 0),
 server:$server,model:$model,wan:$wan,protocol:$protocol,uptime:($up|tonumber),session:($pid+":"+$start),
 age:(if $start=="" then null else [0,(($up|tonumber)-($start|tonumber)/100|floor)]|max end),counters:$counters}') || reply '503 Unavailable' '{}'
reply '200 OK' "$data"
