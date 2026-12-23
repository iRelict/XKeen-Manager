#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager
WEB=/opt/share/www/xkeen-manager
BASE=/opt/etc/xray
ACTIVE=$BASE/configs/04_outbounds.json
STATE=$DIR/failover-state.json
LIMIT=3

[ -f "$DIR/failover.json" ] || exit 0
exec 7>>/opt/var/run/xkeen-manager-failover.flock || exit 1
flock -n 7 || exit 0

config=$(jq -ce 'select(.enabled == true)' "$DIR/failover.json") || exit 0
notify=$DIR/failover-notify.sh
if [ -x "$notify" ] && [ -f "$DIR/failover-notifications.json" ]; then
    # Delivery runs after the check/switch, so network delays cannot slow the switch itself.
    trap 'code=$?; "$notify" drain 7>&- || :; exit "$code"' EXIT
fi
revision=$(printf '%s' "$config" | jq -er '.revision | select(type == "string" and length > 0)') || exit 1
primary=$(printf '%s' "$config" | jq -r '.primary')
reserve=$(printf '%s' "$config" | jq -r '.reserve')
for name in "$primary" "$reserve"; do
    case "$name" in ''|before_*|*[!a-zA-Z0-9_-]*) exit 1 ;; esac
done
[ "$primary" != "$reserve" ] || exit 1

previous=null
if [ -f "$STATE" ]; then
    previous=$(jq -ce --arg revision "$revision" 'select(.revision == $revision)' "$STATE" 2>/dev/null) || previous=null
fi
last_switch=$(printf '%s' "$previous" | jq -c '.lastSwitch')
pid=''
primary_hash=''
failures=0

publish() {
    tmp=$(mktemp "$DIR/.failover-state.XXXXXX") || return 1
    jq -n --arg revision "$revision" --arg pid "$pid" --arg hash "$primary_hash" \
        --arg code "$1" --argjson failures "$failures" --argjson limit "$LIMIT" \
        --argjson at "$(date +%s)" --argjson lastSwitch "$last_switch" \
        '{revision:$revision,pid:$pid,primaryHash:$hash,code:$code,failures:$failures,limit:$limit,at:$at,lastSwitch:$lastSwitch}' \
        > "$tmp" && mv -f "$tmp" "$STATE" || { rm -f "$tmp"; return 1; }
}

request() {
    printf '%s' "$2" | env REMOTE_USER=admin REQUEST_METHOD=POST HTTP_X_XKEEN_MANAGER=1 \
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

primary_file=$BASE/04_outbounds_${primary}.bak
reserve_file=$BASE/04_outbounds_${reserve}.bak
if [ ! -f "$primary_file" ] || [ -L "$primary_file" ] || [ ! -f "$reserve_file" ] || [ -L "$reserve_file" ]; then
    publish profile_missing
    exit $?
fi

pid=$(pidof xray 2>/dev/null) || pid=''
if [ -z "$pid" ] || ! cmp -s "$primary_file" "$ACTIVE"; then
    code=waiting_primary
    if [ -n "$pid" ] && cmp -s "$reserve_file" "$ACTIVE"; then code=reserve_active; fi
    publish "$code"
    exit $?
fi

if ! result=$(probe "$primary"); then
    publish probe_error
    exit $?
fi
primary_hash=$(printf '%s' "$result" | jq -r '.fingerprint')
if [ "$(printf '%s' "$result" | jq -r '.available')" = true ]; then
    publish primary_healthy
    exit $?
fi

failures=$(printf '%s' "$previous" | jq -r --arg pid "$pid" --arg hash "$primary_hash" --argjson limit "$LIMIT" '
    if .pid == $pid and .primaryHash == $hash and (.failures | type) == "number"
    then [(.failures + 1), $limit] | min else 1 end') || exit 1
if [ "$failures" -lt "$LIMIT" ]; then
    publish primary_failed
    exit $?
fi

if ! result=$(probe "$reserve"); then
    publish reserve_probe_error
    exit $?
fi
if [ "$(printf '%s' "$result" | jq -r '.available')" != true ]; then
    publish reserve_unavailable
    exit $?
fi
reserve_hash=$(printf '%s' "$result" | jq -r '.fingerprint')

body=$(jq -cn --arg name "$reserve" '{name:$name,action:"connect"}') || exit 1
response=$(
    export XKM_FAILOVER_REVISION="$revision" XKM_FAILOVER_PRIMARY="$primary" XKM_FAILOVER_PID="$pid"
    export XKM_FAILOVER_PRIMARY_HASH="$primary_hash" XKM_FAILOVER_RESERVE_HASH="$reserve_hash"
    request control.cgi "$body"
) || response=''
failures=0
case "$response" in
    'Status: 200 OK'*)
        last_switch=$(jq -cn --arg primary "$primary" --arg reserve "$reserve" --argjson at "$(date +%s)" \
            '{primary:$primary,reserve:$reserve,at:$at}') || exit 1
        publish switched || exit 1
        if [ -x "$notify" ]; then "$notify" enqueue "$last_switch" 7>&- || :; fi
        ;;
    'Status: 409 Conflict'*) publish switch_skipped ;;
    *) publish switch_failed ;;
esac
