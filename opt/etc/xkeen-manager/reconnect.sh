#!/bin/sh
# Called under the same lock as scheduled failover. Never switch profiles here.
set -eu
export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
dir=/opt/etc/xkeen-manager
web=/opt/share/www/xkeen-manager
state=/opt/var/run/xkm-reconnect.json
active=/opt/etc/xray/configs/04_outbounds.json
if [ "${1:-}" = --wake ]; then
    exec 7>>/opt/var/run/xkeen-manager-failover.flock
    flock -n 7 || exit 0
fi
# The reconnect worker and failover share fd 7. Readers only see complete files.
# Logging must never prevent recovery or a switch to the reserve.
logfile=$dir/recovery-log.json
journal() (
    event=$1
    old=$logfile
    if [ ! -f "$old" ]; then old=/dev/null; fi
    case "$event" in
      success|idle|interrupt|switched|monitoring|restarted|unavailable)
        grep -q '"pending":{' "$old" || exit 0 ;;
    esac
    tmp=$(mktemp "$dir/.recovery-log.XXXXXX") || exit 1
    trap 'rm -f "$tmp"' EXIT
    jq -cen --slurpfile old "$old" --arg name "${name:-}" --arg mode "${mode:-}" \
        --arg key "${boot:-}/${hash:-}" --arg event "$event" --argjson ts "$(date +%s)" \
        -f "$dir/recovery-log.jq" > "$tmp" && { cmp -s "$old" "$tmp" || mv -f "$tmp" "$logfile"; }
)
record() {
    journal "$1" 2>/dev/null || logger -t xkm-reconnect 'Cannot update recovery log' || :
}
if [ "${1:-}" = --switched ]; then
    name=$2
    record switched
    exit 0
fi
grep -q '"version":2' "$logfile" 2>/dev/null || record init
# Fast path for installations without opt-in profiles.
jq -e 'any(.profiles[]?; .reconnect=="normal" or .reconnect=="persistent")' "$dir/meta.json" >/dev/null 2>&1 || { record idle; exit 0; }
profile=$("$web/profiles.cgi" | sed '1,3d' | jq -ce '
    [.[]|select(.active)] | select(length==1) | .[0] |
    select(.reconnect=="normal" or .reconnect=="persistent")') || { record idle; exit 0; }
name=$(printf '%s' "$profile" | jq -r .name)
case "$name" in ''|before_*|*[!a-zA-Z0-9_-]*) exit 1 ;; esac
mode=$(printf '%s' "$profile" | jq -r .reconnect)
file="/opt/etc/xray/04_outbounds_${name}.bak"
hash=$(md5sum "$file")
hash=${hash%% *}
boot=$(cat /proc/sys/kernel/random/boot_id)
. "$dir/v140/backend/live.sh"
attempt=0
streak=0
session=''
lastDown='-'
publish() {
    tmp=$(mktemp "$state.XXXXXX") || exit 1
    now=$(date +%s)
    jq -cn --arg name "$name" --arg mode "$mode" --arg hash "$hash" --arg boot "$boot" \
        --arg lastDown "$lastDown" --arg session "$session" --arg status "$1" --argjson attempt "$attempt" --argjson streak "$streak" \
        --argjson at "$now" --argjson next "$((now+${2:-0}))" \
        '{name:$name,mode:$mode,hash:$hash,boot:$boot,session:$session,status:$status,
          attempt:$attempt,streak:$streak,lastDown:$lastDown,at:$at,next:$next}' > "$tmp" &&
        mv -f "$tmp" "$state" || { rm -f "$tmp"; exit 1; }
}
if ! live_ready || ! session=$(live_identity); then
    record unavailable
    publish unsupported
    exit 0
fi
if [ "${1:-}" = --wake ]; then
    [ "$name" = "$2" ] && [ "$session" = "$3" ] || exit 0
fi
current() {
    [ -f "$file" ] && [ ! -L "$file" ] && cmp -s "$file" "$active" &&
    [ "$(md5sum "$file")" = "$hash  $file" ] &&
    jq -e --arg n "$name" --arg m "$mode" '.profiles[$n].reconnect==$m' "$dir/meta.json" >/dev/null &&
    live_ready && [ "$session" = "$(live_identity)" ]
}
current || exit 1
if [ -f "$state" ]; then
    prior=$(jq -er --arg n "$name" --arg m "$mode" --arg s "$session" --arg h "$hash" --arg b "$boot" '
      select(.name==$n and .mode==$m and .session==$s and .hash==$h and .boot==$b) |
      [.attempt,.streak,.lastDown] | @tsv' "$state") || prior=''
    if [ -n "$prior" ]; then
        read -r attempt streak lastDown <<EOF
$prior
EOF
    fi
fi
request() {
    body=$(jq -cn --arg n "$name" '{name:$n,action:"connect"}') || return 1
    response=$(printf '%s' "$body" | env REMOTE_USER=admin REQUEST_METHOD=POST HTTP_X_XKEEN_MANAGER=1 \
        HTTP_HOST=localhost XKM_ALLOWED_HOST=localhost CONTENT_LENGTH="${#body}" \
        XKM_PROBE_PRIORITY=failover "$web/$1" 7>&-) || return 1
    case "$response" in 'Status: 200 OK'*) return 0 ;; *) return 1 ;; esac
}
finish() {
    # The minute job may reuse only a result for the exact active process.
    printf '%s %s %s\n' "$name" "${session%%:*}" "$1"
    exit 0
}
# Do not credit a failed manual check toward the restart threshold.
# Recheck after a short delay, then independently verify both sites.
if [ "${1:-}" = --wake ]; then
    record failed
    publish waiting 3
    sleep 3
fi
# Hand the confirmed burst to failover under the existing lock. Only a
# conclusive negative reserve check can authorize a fallback restart.
reserve_first() {
    [ -f "$dir/failover.json" ] || return 0
    owned=false
    if read -r owner_boot owner_pid origin_hash reserve_hash 2>/dev/null < /opt/var/run/xkeen-manager-auto-reserve &&
       [ "$owner_boot $owner_pid $reserve_hash" = "$boot ${session%%:*} $hash" ]; then owned=true; fi
    rev=$(jq -r --arg n "$name" --argjson owned "$owned" '
        if .enabled==true and (.primary==$n or ($owned and (.autoReturn or (.strategy|IN("preferred","fastest")))))
        then .revision else "" end' "$dir/failover.json") || exit 1
    [ -n "$rev" ] || return 0
    publish retry
    probe_start=$(date +%s)
    rc=0
    "$dir/failover.sh" --confirmed "$rev" "$name" "$session" "$hash" "$after" "$mode" >&2 || rc=$?
    if [ "$rc" -eq 11 ]; then
        # Both VPNs and the direct path failed. Pause until the next tick.
        # Do not spend the limited restart budget on a WAN outage.
        attempt=$prior_attempt
        streak=0
        publish retry
        finish handled
    fi
    if [ "$rc" -ne 10 ]; then
        [ "$rc" -eq 0 ] || exit 1
        finish handled
    fi
    # A slow candidate search can outlive control.cgi's 30 s safety
    # window. Recheck the live primary once without repeating the search.
    fallback_rev=$rev
    current || exit 1
    jq -e --arg rev "$rev" '.enabled and .revision==$rev' "$dir/failover.json" >/dev/null || exit 1
}
fallback_rev=''
prior_attempt=$attempt
# One short burst per outage. Subsequent attempts run on the minute job.
# Three failures with no received payload are required for each restart.
while :; do
    current || exit 1
    before=$(live_downlink) || before=''
    if [ "$attempt" -gt 0 ] && [ "$mode:$attempt" != normal:5 ]; then publish checking; fi
    request check.cgi || exit 1
    current || exit 1
    result=$(jq -er --arg n "$name" --arg s "$session" --arg h "$hash" '
      .[$n] | select(.session==$s and .scope=="live" and .fingerprint==$h and (.available|type)=="boolean") |
      .available | tostring' "$dir/results.json") || exit 1
    if [ "$result" = true ]; then
        record success
        if [ "$attempt" -gt 0 ]; then
            attempt=0; streak=0; publish restored
        elif [ -f "$state" ]; then
            jq -e --arg s "$session" '.session==$s and .status=="restored" and .at>now-90' "$state" >/dev/null || rm -f "$state"
        fi
        finish ok
    fi
    after=$(live_downlink) || after=''
    log_failure=true
    if [ "$mode:$attempt" != normal:5 ]; then attempt=$((attempt+1)); else log_failure=false; fi
    if [ -z "$before" ] || [ "$after" != "$before" ] || { [ "$streak" -gt 0 ] && [ "$lastDown" != "$before" ]; }; then
        streak=0
        if [ "$log_failure" = true ]; then record protected; fi
        if [ "$mode:$attempt" = normal:5 ]; then record monitoring; fi
        publish protected
        finish hold
    fi
    if [ "$log_failure" = true ]; then record failed; fi
    lastDown=$after
    streak=$((streak+1))
    if [ "$streak" -ge 3 ]; then
        if [ -n "$fallback_rev" ]; then
            jq -e --arg rev "$fallback_rev" '.enabled and .revision==$rev' "$dir/failover.json" >/dev/null || exit 1
        else
            reserve_first
            if [ -n "$fallback_rev" ] && [ "$(($(date +%s)-probe_start))" -ge 20 ]; then
                continue
            fi
        fi
    fi
    if [ "$streak" -ge 3 ] && { [ "$mode" = persistent ] || [ "$attempt" -lt 5 ]; }; then
        publish restarting
        if ! (export XKM_RECONNECT_SESSION="$session" XKM_RECONNECT_MODE="$mode" XKM_RECONNECT_HASH="$hash" XKM_RECONNECT_DOWN="$after"
              request control.cgi); then
            streak=0; publish deferred; exit 1
        fi
        # A new service PID can precede both loopback listeners. Keep the
        # incident open until we can bind the retry to the new live session.
        old_session=$session
        tries=0
        until session=$(live_identity) && [ "$session" != "$old_session" ]; do
            [ "$tries" -lt 5 ] || exit 1
            tries=$((tries+1))
            sleep 1
        done
        current || exit 1
        record restarted
        fallback_rev=''
        streak=0
        publish waiting 3
        sleep 3
        continue
    fi
    if [ "$mode:$attempt" = normal:5 ]; then record monitoring; publish exhausted; finish failed; fi
    case "$attempt" in
      1) delay=3 ;;
      2|4) delay=5 ;;
      *) publish retry; finish failed ;;
    esac
    publish waiting "$delay"
    sleep "$delay"
done
