#!/bin/sh
# Optional Entware collector. The normal Xray config is always the fallback.
set -eu
umask 077
export PATH=/opt/sbin:/opt/bin:/opt/usr/bin:/sbin:/bin:/usr/sbin:/usr/bin
run=/tmp/xkm-adstats-v2
state=/opt/etc/xkeen-manager/ad-stats.total
script=/opt/etc/xkeen-manager/v140/backend/ad-stats.sh
service=/opt/etc/init.d/S05xkeen
fail() { echo "$*" >&2; exit 1; }

valid() {
    case "$1" in ''|*[!0-9]*) return 1;; esac
    [ "${#1}" -le 15 ]
}

# A reset moves the baseline. The running awk process owns the raw number and
# never needs a signal, a replacement FIFO or an Xray restart.
lock_state() {
    exec 7>>/opt/var/run/xkm-adstats.lock
    flock -w 2 7 || exit 1
}

decimal() {
    valid "$1" && case "$1" in 0[0-9]*) return 1;; *) return 0;; esac
}

private_run() {
    [ ! -L "$run" ] && [ "$(ls -nd "$run" | awk '{print $1,$3}')" = "drwx------ 0" ]
}

snapshot() {
    read -r raw < "$run/count" || read -r raw < "$run/count" || exit 1
    read -r since offset < "$run/since" || exit 1
    offset=${offset:-0}
    decimal "$since" && decimal "$raw" && decimal "$offset" && [ "$raw" -ge "$offset" ] || exit 1
    hits=$((raw - offset))
}

write_total() (
    tmp=$(mktemp "$state.XXXXXX")
    trap 'rm -f "$tmp"' EXIT
    printf '%s %s\n' "$1" "$2" > "$tmp"
    mv -f "$tmp" "$state"
)

save() (
    [ -s "$run/count" ] || exit 0
    private_run || exit 1
    lock_state
    snapshot
    if [ -f "$state" ]; then
        read -r previous epoch < "$state" || exit 1
        decimal "$previous" && [ "$epoch" = "$since" ] || exit 1
        [ "$hits" -gt "$previous" ] || exit 0
    fi
    write_total "$hits" "$since"
)

reset() (
    lock_state
    decimal "$1" || exit 1
    now=$(date +%s)
    decimal "$now" && [ "$now" -gt 0 ] || exit 1
    if [ -d "$run" ]; then
        private_run || exit 1
        snapshot
        [ "$since" = "$1" ] || exit 2
        tmp=$(mktemp "$run/reset.XXXXXX")
        trap 'rm -f "$tmp"' EXIT
        printf '%s %s\n' "$now" "$raw" > "$tmp"
        write_total 0 "$now"
        mv -f "$tmp" "$run/since"
    else
        read -r previous epoch < "$state" || exit 1
        [ "$epoch" = "$1" ] || exit 2
        write_total 0 "$now"
    fi
)

# Only import the existing trial once, after its Xray writer has exited.
seed() (
    lock_state
    if [ -f "$state" ]; then
        read -r n since < "$state"
    elif [ ! -L /tmp/xkm-adstats ] && [ -s /tmp/xkm-adstats/session ] && [ "$(ls -nd /tmp/xkm-adstats | awk '{print $1,$3}')" = "drwx------ 0" ]; then
        read -r old old_reader since < /tmp/xkm-adstats/session
        read -r n < /tmp/xkm-adstats/count
    else
        since=$(date +%s)
        n=0
    fi
    valid "$n" && valid "$since" || fail 'Invalid counter data'
    echo "$since" > "$run/since"
    echo "$n" > "$run/count"
    [ -s "$state" ] || write_total "$n" "$since"
)

collect() {
    cd "$run"
    read -r n < count
    valid "$n" && [ -p events ] || exit 1
    # Open O_RDWR across idle log rotations. Xray writes via /proc/PID/fd/0:
    # if this reader disappears, no named pipe can block a future startup.
    exec awk -v n="$n" -v flush="sh $script save" '
      BEGIN {last=systime()}
      /\[(redirect|tproxy) (->|>>) xkm-ads-only\]$/ {
          printf "%.0f\n", ++n > "count"
          close("count")
          now=systime()
          if (now-last >= 900 || now < last) {
              system(flush)
              last=now
          }
      }' <> events
}

ensure_reader() {
    if [ -f "$run/reader" ]; then
        read -r reader < "$run/reader" || reader=''
        if valid "$reader" && [ "$(readlink "/proc/$reader/fd/0" || :)" = "$run/events" ]; then
            return
        fi
    fi
    if [ ! -p "$run/events" ]; then mkfifo "$run/events"; fi
    nohup sh "$script" collect </dev/null >/dev/null 2>&1 3>&- 4>&- 5>&- 6>&- 7>&- 8>&- 9>&- &
    reader=$!
    for t in 1 2 3 4 5 6 7 8 9 10; do
        if [ "$(readlink "/proc/$reader/fd/0" || :)" = "$run/events" ]; then
            echo "$reader" > "$run/reader"
            return
        fi
        usleep 100000
    done
    kill "$reader" 2>/dev/null || :
    fail 'No collector'
}

prepare() {
    cfg=$1
    [ "$cfg" = /opt/etc/xray/configs ] || exit 1
    log=01_log.json
    rules=05_routing.json
    tail=99_xkm-category-tail.json
    # Only stock, disabled logging can be redirected. Never change user rules.
    jq -e '.log.loglevel == "none" and (.log.logLevel // "none")=="none"' "$cfg/$log" >/dev/null
    jq -e '[.routing.rules[]|select(.ruleTag=="xkm-category-ads-domain")]|length==1 and
        .[0].outboundTag=="xkm-category-block" and (.[0].domain|length)>0' "$cfg/$rules" >/dev/null
    jq -e '.outbounds==[{tag:"xkm-category-block",protocol:"blackhole",settings:{response:{type:"none"}}}]' "$cfg/$tail" >/dev/null
    if [ ! -d "$run" ]; then mkdir "$run"; fi
    private_run || exit 1
    exec 7>"$run/start.lock"
    flock -n 7 || exit 1
    if [ ! -s "$run/count" ] || [ ! -s "$run/since" ]; then seed; fi
    ensure_reader
    next=$(mktemp -d "$run/stage.XXXXXX")
    trap 'rm -rf "$next"' EXIT
    for f in "$cfg"/* "$cfg"/.*; do
        name=${f##*/}
        case "$name" in ._*|"$log"|"$rules"|"$tail") continue;; *.json|*.jsonc|*.yaml|*.yml|*.toml) ;; *) continue;; esac
        [ -f "$f" ] || exit 1
        ln -s "$f" "$next/$name" || exit 1
    done
    jq --arg path "/proc/$reader/fd/0" '.log={access:$path,error:"none",dnsLog:false,loglevel:"warning"}' "$cfg/$log" > "$next/$log"
    jq '(.routing.rules[]|select(.ruleTag=="xkm-category-ads-domain")|.outboundTag)="xkm-ads-only"' "$cfg/$rules" > "$next/$rules"
    jq '.outbounds += [(.outbounds[0] + {tag:"xkm-ads-only"})]' "$cfg/$tail" > "$next/$tail"
    [ "$(readlink "/proc/$reader/fd/0")" = "$run/events" ] || exit 1
    rm -rf "$run/conf"
    mv "$next" "$run/conf"
    echo "$run/conf"
}

# Edit only known service locations. Uninstall removes just the marked lines.
hook() (
    [ -f "$service" ] && [ ! -L "$service" ] || exit 1
    tmp=$(mktemp "$service.xkm.XXXXXX")
    trap 'rm -f "$tmp"' EXIT
    cp -p "$service" "$tmp"
    if [ "$1" = disable ]; then
        [ "$(grep -c '# XKM-AD-STATS BEGIN' "$service")" = 3 ] &&
        [ "$(grep -c '# XKM-AD-STATS END' "$service")" = 3 ] || fail 'Check service markers'
        sed '/# XKM-AD-STATS BEGIN/,/# XKM-AD-STATS END/d' "$service" > "$tmp"
    else
        if grep -q 'XKM-AD-STATS' "$service"; then
            [ "$(grep -c '# XKM-AD-STATS BEGIN' "$service")" = 3 ] &&
            [ "$(grep -c '# XKM-AD-STATS END' "$service")" = 3 ] &&
            [ "$(grep -Fc "sh $script prepare" "$service")" = 2 ] &&
            [ "$(grep -Fc "sh $script save" "$service")" = 1 ] || fail 'Check service markers'
            exit 0
        fi
        awk -v tool="$script" '
          {print}
          /^[ \t]*export XRAY_LOCATION_CONFDIR="\$directory_xray_config"$/ {
              ++starts
              indent=substr($0,1,index($0,"export")-1)
              print indent "# XKM-AD-STATS BEGIN"
              print indent "if [ \"${attempt:-1}\" = 1 ] && [ -x " tool " ] &&"
              print indent "   xkm_conf=$(timeout 6 sh " tool " prepare \"$directory_xray_config\" 2>/dev/null) &&"
              print indent "   [ \"$xkm_conf\" = /tmp/xkm-adstats-v2/conf ]; then"
              print indent "    export XRAY_LOCATION_CONFDIR=\"$xkm_conf\""
              print indent "fi"
              print indent "# XKM-AD-STATS END"
          }
          /^[ \t]*killall -q "\$name_client" 2>\/dev\/null$/ {
              ++stops
              print "            # XKM-AD-STATS BEGIN"
              print "            [ \"$name_client\" != xray ] || timeout 3 sh " tool " save >/dev/null 2>&1 || :"
              print "            # XKM-AD-STATS END"
          }
          END {if (starts!=2 || stops!=1) exit 1}
        ' "$service" > "$tmp" || fail 'Unsupported XKeen service'
    fi
    sh -n "$tmp"
    mv -f "$tmp" "$service"
)

case "${1:-}" in
    collect) collect ;;
    prepare) prepare "$2" ;;
    save) save ;;
    reset) reset "${2:-}" ;;
    enable|disable) hook "$1" ;;
    *) fail 'Usage: ad-stats.sh enable|disable|save' ;;
esac
