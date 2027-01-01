#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager
WEB=/opt/share/www/xkeen-manager
BASE=/opt/etc/xray
ACTIVE=$BASE/configs/04_outbounds.json
STATE=$DIR/failover-state.json
LIMIT=3
RECOVERY_LIMIT=6
INTERVAL=120
owner=/opt/var/run/xkeen-manager-auto-reserve

# A confirmed burst comes from reconnect.sh (scheduled or post-connect)
# with the failover lock still held. Do not start another reconnect worker.
confirmed=false
if [ "${1:-}" = --confirmed ]; then
    [ "$#" -eq 7 ] && flock -n 7 || exit 1
    confirmed=true
    expected_revision=$2
    expected_name=$3
    expected_session=$4
    expected_hash=$5
    expected_down=$6
    expected_mode=$7
fi

# The existing minute job also covers strict mode when failover is off.
# Leave primary probes to failover; check.cgi serializes dashboard probes.
if [ "$confirmed" = false ] && [ -f "$DIR/killswitch.json" ] && jq -e '.mode=="strict"' "$DIR/killswitch.json" >/dev/null; then
    "$DIR/guard.sh" restore || logger -t xkm-guard 'Cannot refresh strict rules'
    body=$("$WEB/profiles.cgi" | sed '1,3d' | jq -ce '
        [.[]|select(.active and .dashboardProbeAllowed)]|first|select(.!=null)|
        {name:.name,dashboard:true}') || body=''
    if [ -n "$body" ]; then
        printf '%s' "$body" | env XKM_STRICT_TICK=1 REMOTE_USER=admin REQUEST_METHOD=POST HTTP_X_XKEEN_MANAGER=1 \
            HTTP_HOST=localhost XKM_ALLOWED_HOST=localhost CONTENT_LENGTH="${#body}" "$WEB/check.cgi" >/dev/null
    fi
fi

# fd 7 serializes these writes with reconnect.sh. A log failure must never
# postpone or veto switching. Avoid rewriting the flash on healthy ticks.
incident_write() (
    old="$DIR/recovery-log.json"
    [ -f "$old" ] || old=/dev/null
    case "$1" in
      success|stopwatch) grep -qE '"watch":\{|"pending":\{' "$old" || exit 0 ;;
      answer|miss|probeError|returned|paused|return_failed) grep -q '"watch":{' "$old" || exit 0 ;;
    esac
    tmp=$(mktemp "$DIR/.recovery-log.XXXXXX") || exit 1
    trap 'rm -f "$tmp"' EXIT
    jq -cen --slurpfile old "$old" --arg name "${primary:-}" --arg mode off \
        --arg key "${pid:-}/${primary_hash:-}" --arg event "$1" --argjson ts "${2:-$(date +%s)}" \
        --arg reserve "${reserve:-}" --arg follow "${follow_mode:-manual}" --arg reason "${3:-}" \
        --argjson streak "${successes:-0}" -f "$DIR/recovery-log.jq" > "$tmp" &&
        { cmp -s "$old" "$tmp" || mv -f "$tmp" "$DIR/recovery-log.json"; }
)
incident() {
    incident_write "$@" 2>/dev/null || logger -t xkm-failover 'Cannot update incident log' || :
}

managed=""
if [ "$confirmed" = false ]; then
    exec 7>>/opt/var/run/xkeen-manager-failover.flock || exit 1
    flock -n 7 || exit 0
    if [ -x "$DIR/reconnect.sh" ]; then
        managed=$("$DIR/reconnect.sh") || exit 0
        case "$managed" in *" handled") exit 0 ;; esac
    fi
fi
[ -f "$DIR/failover.json" ] || { incident stopwatch; exit 0; }
config=$(jq -ce 'select(.enabled == true)' "$DIR/failover.json") || { incident stopwatch; exit 0; }
follow_mode=$(printf '%s' "$config" | jq -r 'if .autoReturn then "watching" else "manual" end')
notify=$DIR/failover-notify.sh
if [ -x "$notify" ] && [ -f "$DIR/failover-notifications.json" ]; then
    # Delivery runs after the check/switch, so network delays cannot slow the switch itself.
    trap 'code=$?; "$notify" drain 7>&- || :; exit "$code"' EXIT
fi
revision=$(printf '%s' "$config" | jq -er '.revision | select(type == "string" and length > 0)') || exit 1
primary=$(printf '%s' "$config" | jq -r '.primary')
reserve=$(printf '%s' "$config" | jq -r '.reserve')
strategy=$(printf '%s' "$config" | jq -r '.strategy // "fixed"')
active_reserve=''
if [ "$confirmed" = true ]; then
    [ "$revision" = "$expected_revision" ] && [ "$primary" = "$expected_name" ] || exit 1
fi
valid_id() {
    case "$1" in ''|before_*|*[!a-zA-Z0-9_-]*) return 1 ;; esac
    [ "${#1}" -le 128 ]
}
valid_id "$primary" || exit 1
case "$strategy" in
    fixed|preferred) valid_id "$reserve" && [ "$reserve" != "$primary" ] || exit 1 ;;
    fastest) [ -z "$reserve" ] || exit 1 ;;
    *) exit 1 ;;
esac

previous=null
if [ -f "$STATE" ]; then
    previous=$(jq -ce --arg revision "$revision" 'select(.revision == $revision)' "$STATE" 2>/dev/null) || previous=null
fi
last_switch=$(printf '%s' "$previous" | jq -c '.lastSwitch')
pid=''
primary_hash=''
failures=0
successes=0
next_probe=0

publish() {
    case "$1" in
        internet_unavailable) incident internetDown "" "$2" ;;
        reserve_active) if [ -f "$owner" ]; then incident paused; else incident stopwatch; fi ;;
        waiting_primary|profile_missing|reserve_session_changed) incident stopwatch ;;
        reserve_unavailable|reserve_probe_error|no_candidate|reserve_check_error) incident reserveFail "" "$1" ;;
        switch_failed|switch_skipped)
            if [ "${direction:-}" = return ]; then incident return_failed; else incident reserveFail "" "$1"; fi ;;
        recovery_error) incident probeError ;;
        recovery_failed) incident miss ;;
    esac
    tmp=$(mktemp "$DIR/.failover-state.XXXXXX") || return 1
    jq -n --arg revision "$revision" --arg pid "$pid" --arg hash "$primary_hash" \
        --arg activeReserve "$active_reserve" --arg code "$1" --argjson failures "$failures" --argjson limit "$LIMIT" \
        --argjson successes "$successes" --argjson recoveryLimit "$RECOVERY_LIMIT" --argjson nextProbe "$next_probe" \
        --argjson at "$(date +%s)" --argjson lastSwitch "$last_switch" \
        '{revision:$revision,pid:$pid,primaryHash:$hash,code:$code,activeReserve:$activeReserve,failures:$failures,limit:$limit,at:$at,
          successes:$successes,recoveryLimit:$recoveryLimit,nextProbe:$nextProbe,lastSwitch:$lastSwitch}' \
        > "$tmp" && mv -f "$tmp" "$STATE" || { rm -f "$tmp"; return 1; }
}

request() {
    printf '%s' "$2" | env XKM_PROBE_PRIORITY=failover REMOTE_USER=admin REQUEST_METHOD=POST HTTP_X_XKEEN_MANAGER=1 \
        HTTP_HOST=localhost XKM_ALLOWED_HOST=localhost CONTENT_LENGTH="${#2}" "$WEB/$1" 7>&-
}

probe() {
    body=$(jq -cn --arg name "$1" '{name:$name}') || return 1
    response=$(request check.cgi "$body") || return 1
    case "$response" in 'Status: 200 OK'*) ;; *) return 1 ;; esac
    printf '%s\n' "$response" | sed '1,4d' | jq -ce '
        select((.available | type) == "boolean" and (.fingerprint | type) == "string" and
               (.fingerprint | length == 32 and all(explode[]; (. >= 48 and . <= 57) or (. >= 97 and . <= 102))))'
}

# Optional local outbox, owned and drained by the administrator. The installer
# never creates it. Only a confirmed switch under the failover lock can write.
queue_switch() (
    dir=/opt/var/xkeen-manager-switches
    [ -d "$dir" ] || exit 0
    [ ! -L "$dir" ] && cd "$dir" || exit 1
    # BusyBox and GNU stat -t report hex mode and numeric owner in fields 4/5.
    set -- $(stat -t .) || exit 1
    [ "$4:$5" = 41c0:0 ] || exit 1
    seq=$switched_at
    if [ -e sequence ]; then
        [ -f sequence ] && [ ! -L sequence ] && read -r prev < sequence || exit 1
        case "$prev" in ''|*[!0-9]*) exit 1 ;; esac
        if [ "$seq" -le "$prev" ]; then seq=$((prev+1)); fi
    fi
    [ ! -e "$seq.event" ] || exit 1
    tmp=$(mktemp .event.XXXXXX) || exit 1
    trap 'rm -f "$tmp"' EXIT
    printf '%s\n' "$seq" > "$tmp" && mv "$tmp" sequence || exit 1
    tmp=$(mktemp .event.XXXXXX) || exit 1
    jq -cn --argjson seq "$seq" --argjson at "$switched_at" --arg direction "$direction" \
        --arg primary "$primary" --arg reserve "$reserve" \
        '[$seq,$at,$direction,$primary,$reserve]' > "$tmp" && mv "$tmp" "$seq.event"
)

# Revalidate after potentially slow reserve probes. Incoming payload,
# a successful concurrent probe or a new session vetoes a stale switch.
still_failed() {
    [ "$confirmed" = true ] || return 0
    [ "$expected_session" = "$(live_identity)" ] &&
    [ "$expected_down" = "$(live_downlink)" ] &&
    jq -e --arg n "$primary" --arg m "$expected_mode" '.profiles[$n].reconnect==$m' "$DIR/meta.json" >/dev/null &&
    jq -e --arg n "$primary" --arg s "$expected_session" --arg h "$expected_hash" '
        .[$n] | .session==$s and .fingerprint==$h and .scope=="live" and .available==false' "$DIR/results.json" >/dev/null
}

# Only after both VPN paths failed. A verified HTTPS reply of any status
# (including 3xx/4xx) proves reachability. Never follow redirects or use a
# proxy. One numeric target keeps this useful during a DNS outage.
internet_down() {
    routes=$(ip -4 route show default 2>/dev/null) || return 1
    wan=$(printf '%s\n' "$routes" | awk '$1=="default" && !/ linkdown| dead/ {
        for(i=1;i<NF;i++) if($i=="dev"){print $(i+1);exit}
    }')
    [ -n "$wan" ] || return 0
    # Keep successful replies even if another transfer fails. Bound the
    # whole process as well as each transfer (including DNS resolution).
    codes=$(timeout 5 curl -q --parallel --parallel-max 3 -4 --silent --head \
        --proto '=https' --noproxy '*' --interface "if!$wan" \
        --connect-timeout 2 --max-time 3 --write-out '%{http_code}\n' \
        -o /dev/null https://ya.ru/ -o /dev/null https://vk.com/ \
        -o /dev/null https://1.1.1.1/ 2>/dev/null)
    # A missing tool or unsupported curl option isn't three failed probes.
    [ "$codes" = "000
000
000" ]
}

reserve_down() {
    if internet_down; then
        publish internet_unavailable "$1" || exit 1
        if [ "$confirmed" = true ]; then exit 11; fi
        exit 0
    fi
    publish "$1" || exit 1
    # Do not drain mail before the parent can try the fallback restart.
    if [ "$confirmed" = true ]; then trap - EXIT; exit 10; fi
    exit 0
}

switch_vpn() {
    direction=$1
    if ! still_failed; then publish switch_skipped; return $?; fi
    source_name=$2
    source_hash=$3
    target=$4
    target_hash=$5
    body=$(jq -cn --arg name "$target" '{name:$name,action:"connect"}') || exit 1
    response=$(
        export XKM_FAILOVER_REVISION="$revision" XKM_FAILOVER_FROM="$source_name" XKM_FAILOVER_PID="$pid"
        export XKM_FAILOVER_FROM_HASH="$source_hash" XKM_FAILOVER_TO_HASH="$target_hash"
        export XKM_FAILOVER_DIRECTION="$direction"
        request control.cgi "$body"
    ) || response=''
    failures=0
    successes=0
    case "$response" in
        'Status: 200 OK'*)
            switched_at=$(date +%s)
            queue_switch || logger -t xkm-failover 'Cannot queue local switch event' || :
            if [ "$direction" = return ]; then
                incident returned "$switched_at"
            else
                incident backup "$switched_at"
            fi
            last_switch=$(jq -cn --arg primary "$primary" --arg reserve "$reserve" --argjson at "$switched_at" \
                --arg direction "$direction" '{primary:$primary,reserve:$reserve,at:$at,direction:$direction}') || exit 1
            if [ "$direction" = return ]; then
                next_probe=0
                active_reserve=''
                publish returned || exit 1
            else
                next_probe=$(($(date +%s) / 60 * 60 + INTERVAL))
                active_reserve=$reserve
                publish switched || exit 1
            fi
            if [ -x "$notify" ]; then "$notify" enqueue "$last_switch" 7>&- || :; fi
            ;;
        'Status: 409 Conflict'*) publish switch_skipped ;;
        *) publish switch_failed ;;
    esac
}

check_recovery() {
    primary_hash=$(md5sum "$primary_file") || exit 1
    primary_hash=${primary_hash%% *}
    reserve_hash=$(md5sum "$reserve_file") || exit 1
    reserve_hash=${reserve_hash%% *}
    # A running backup alone is not consent to switch. Require the exact session
    # created by control.cgi, including both unchanged profile snapshots.
    boot=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null) || boot=''
    if [ -z "$boot" ] || [ "$(cat "$owner" 2>/dev/null)" != "$boot $pid $primary_hash $reserve_hash" ]; then
        publish reserve_session_changed
        return $?
    fi

    # Cron runs every minute. Use minute slots so probe duration cannot move
    # a two-minute check into the third minute or count the same slot twice.
    slot=$(($(date +%s) / 60 * 60))
    due=$(printf '%s' "$previous" | jq -r '.nextProbe // 0') || exit 1
    case "$due" in ''|*[!0-9]*) exit 1 ;; esac
    if [ "$slot" -lt "$due" ] && [ "$due" -le "$((slot + INTERVAL))" ]; then
        return 0
    fi
    next_probe=$((slot + INTERVAL))
    if ! result=$(probe "$primary"); then
        publish recovery_error
        return $?
    fi
    if [ "$(printf '%s' "$result" | jq -r '.available')" != true ]; then
        publish recovery_failed
        return $?
    fi
    if [ "$(printf '%s' "$result" | jq -r '.fingerprint')" != "$primary_hash" ]; then
        publish recovery_error
        return $?
    fi
    successes=$(printf '%s' "$previous" | jq -r --arg pid "$pid" --arg hash "$primary_hash" --argjson slot "$slot" '
        if .pid == $pid and .primaryHash == $hash and .nextProbe == $slot and .code == "recovering"
        then .successes + 1 else 1 end') || exit 1
    incident answer
    if [ "$successes" -lt "$RECOVERY_LIMIT" ]; then
        publish recovering
    else
        switch_vpn return "$reserve" "$reserve_hash" "$primary" "$primary_hash"
    fi
}

primary_file=$BASE/04_outbounds_${primary}.bak
reserve_file=$BASE/04_outbounds_${reserve}.bak
if [ ! -f "$primary_file" ] || [ -L "$primary_file" ] ||
   { [ "$strategy" = fixed ] && { [ ! -f "$reserve_file" ] || [ -L "$reserve_file" ]; }; }; then
    publish profile_missing
    exit $?
fi

. "$DIR/v140/backend/live.sh"
# traffic.sh temporarily starts another process named xray (api statsquery).
# Read the service PID under the same lock as traffic.sh and control.cgi.
# Release it before network I/O. An ambiguous snapshot must never overwrite
# a pending recovery slot or a consecutive failure count.
service_pid() (
    exec 9>>/opt/var/run/xkeen-manager.flock || exit 1
    flock -n 9 || timeout 10 flock 9 || exit 1
    set -- $(xkm_service_pids 2>/dev/null || :)
    [ "$#" -le 1 ] || exit 1
    printf '%s' "${1:-}"
)
pid=$(service_pid) || exit 0
if [ "$confirmed" = true ]; then
    [ "$pid" = "${expected_session%%:*}" ] &&
        cmp -s "$primary_file" "$ACTIVE" && still_failed || exit 1
fi
if [ -z "$pid" ] || ! cmp -s "$primary_file" "$ACTIVE"; then
    code=waiting_primary
    if [ "$strategy" != fixed ] && [ -n "$pid" ] && [ -s "$owner" ]; then
        reserve=$("$WEB/profiles.cgi" | sed '1,3d' | jq -er '
            [.[] | select(.active)] | select(length==1) | .[0].name') || exit 0
        valid_id "$reserve" && [ "$reserve" != "$primary" ] || exit 0
        reserve_file=$BASE/04_outbounds_${reserve}.bak
    fi
    if [ -n "$pid" ] && [ -n "$reserve" ] && [ ! -L "$reserve_file" ] && cmp -s "$reserve_file" "$ACTIVE"; then
        active_reserve=$reserve
        if [ -f "$owner" ] && printf '%s' "$config" | jq -e '.autoReturn == true' >/dev/null; then
            check_recovery
            exit $?
        fi
        code=reserve_active
    fi
    publish "$code"
    exit $?
fi

if grep -q '"watch":{' "$DIR/recovery-log.json" 2>/dev/null; then incident stopwatch; fi
if [ "$confirmed" = true ]; then
    primary_hash=$expected_hash
    failures=$LIMIT
elif [ "$managed" = "$primary $pid hold" ]; then
    publish probe_error
    exit $?
else
    # Profiles without auto-reconnect also use one short burst. Never
    # combine failures across different processes or profile edits.
    while :; do
        if [ "$managed" = "$primary $pid ok" ] || [ "$managed" = "$primary $pid failed" ]; then
            result=$(jq -ce --arg n "$primary" --arg pid "$pid" '.[$n] |
                select(.scope=="live" and (.session|startswith($pid+":")) and .checked_at>=now-45)' "$DIR/results.json") || exit 0
        elif ! result=$(probe "$primary"); then
            publish probe_error
            exit $?
        fi
        fingerprint=$(printf '%s' "$result" | jq -r '.fingerprint')
        [ -z "$primary_hash" ] || [ "$primary_hash" = "$fingerprint" ] || exit 0
        primary_hash=$fingerprint
        if [ "$(printf '%s' "$result" | jq -r '.available')" = true ]; then
            failures=0
            if [ -z "$managed" ]; then incident success; fi
            publish primary_healthy
            exit $?
        fi
        if [ -z "$managed" ]; then incident failed; fi
        failures=$((failures+1))
        [ "$failures" -lt "$LIMIT" ] || break
        publish primary_failed || exit 1
        # The reconnect worker owns retries and incoming-traffic guards.
        [ -z "$managed" ] || exit 0
        if [ "$failures" = 1 ]; then sleep 3; else sleep 5; fi
        [ "$(service_pid)" = "$pid" ] && cmp -s "$primary_file" "$ACTIVE" &&
            jq -e --arg rev "$revision" '.enabled and .revision==$rev' "$DIR/failover.json" >/dev/null || exit 0
    done
fi

# A working preferred backup wins even if another profile has lower latency.
code=no_candidate
if [ "$strategy" != fastest ] && [ -f "$reserve_file" ] && [ ! -L "$reserve_file" ]; then
    if ! result=$(probe "$reserve"); then
        if [ "$strategy" = fixed ]; then publish reserve_probe_error; exit $?; fi
        code=reserve_check_error
    elif [ "$(printf '%s' "$result" | jq -r '.available')" = true ]; then
        reserve_hash=$(printf '%s' "$result" | jq -r '.fingerprint')
        switch_vpn backup "$primary" "$primary_hash" "$reserve" "$reserve_hash"
        exit $?
    elif [ "$strategy" = fixed ]; then
        reserve_down reserve_unavailable
    fi
fi

if [ "$strategy" != fixed ]; then
    # profiles.cgi discards stale fingerprints. Use list position to break ties.
    publish searching || exit 1
    candidates=$("$WEB/profiles.cgi" | sed '1,3d' | jq -er --arg primary "$primary" --arg tried "$reserve" '
        now as $now |
        [to_entries[] | .key as $idx | .value |
         select(.name != $primary and .name != $tried and (.active|not)) |
         (if .stability and (.stability.at > (.check.checked_at // 0)) then
             {checked_at:.stability.at,available:(.stability |
                  .hits==9 or ((.rounds|length)==3 and all(.rounds[]; .>=2))),latency:.stability.latency}
          else .check end) as $c |
         (($c.checked_at|type)=="number" and $c.checked_at <= $now and $c.checked_at >= $now-5400) as $fresh |
         (if $fresh and $c.available==true and ($c.latency|type)=="number" and $c.latency>=0 then 0
          elif $fresh and $c.available==false then 2 else 1 end) as $rank |
         {name,idx:$idx,rank:$rank,ms:(if $rank==0 then $c.latency else 0 end)}] |
        sort_by([.rank,.ms,.idx]) | map(.name) | join("\n")') || { publish reserve_check_error; exit $?; }
    while IFS= read -r candidate; do
        valid_id "$candidate" || continue
        file=$BASE/04_outbounds_${candidate}.bak
        [ -f "$file" ] && [ ! -L "$file" ] && ! cmp -s "$file" "$primary_file" || continue
        # A manual switch or configuration change cancels a long search.
        [ "$(service_pid)" = "$pid" ] && cmp -s "$primary_file" "$ACTIVE" &&
            jq -e --arg rev "$revision" '.enabled and .revision==$rev' "$DIR/failover.json" >/dev/null ||
            { publish switch_skipped; exit $?; }
        if ! result=$(probe "$candidate" </dev/null); then
            code=reserve_check_error
            continue
        fi
        [ "$(printf '%s' "$result" | jq -r '.available')" = true ] || continue
        reserve=$candidate
        reserve_hash=$(printf '%s' "$result" | jq -r '.fingerprint')
        switch_vpn backup "$primary" "$primary_hash" "$reserve" "$reserve_hash"
        exit $?
    done <<EOF
$candidates
EOF
    if [ "$code" = no_candidate ]; then reserve_down "$code"; fi
    publish "$code"
    exit $?
fi
