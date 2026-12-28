#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin

DATA=/opt/etc/xkeen-manager/traffic.json

header() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
}

if [ "$REMOTE_USER" != admin ] ||
   [ "$HTTP_X_XKEEN_MANAGER" != 1 ] ||
   [ -z "${XKM_ALLOWED_HOST:-}" ] || [ "${HTTP_HOST:-}" != "$XKM_ALLOWED_HOST" ]; then
    header "403 Forbidden"
    echo '{"error":"Forbidden"}'
    exit
fi

# Restore only persisted history. The collector owns the live session baseline.
if [ "$REQUEST_METHOD" = POST ] && [ "$QUERY_STRING" = restore ]; then
    umask 077
    reject() { header "$1"; printf '{"code":"%s"}\n' "$2"; exit 0; }
    case "$CONTENT_LENGTH" in ''|*[!0-9]*) reject '400 Bad Request' invalid_size ;; esac
    [ "$CONTENT_LENGTH" -le 4194304 ] || reject '413 Payload Too Large' traffic_too_large
    incoming=$(mktemp "$DATA.input.XXXXXX") || reject '500 Internal Server Error' traffic_io
    tmp=''
    trap 'rm -f "$incoming"; [ -z "$tmp" ] || rm -f "$tmp"' EXIT
    head -c "$CONTENT_LENGTH" > "$incoming" &&
        [ "$(wc -c < "$incoming")" -eq "$CONTENT_LENGTH" ] || reject '400 Bad Request' incomplete
    exec 9>/opt/var/run/xkeen-manager.flock || exit 1
    flock -w 4 9 || reject '409 Conflict' busy
    source=/dev/null
    [ ! -e "$DATA" ] || source=$DATA
    tmp=$(mktemp "$DATA.merge.XXXXXX") || reject '500 Internal Server Error' traffic_io
    jq -ces --arg today "$(date +%Y-%m-%d)" --slurpfile input "$incoming" '
        def valid_date: type=="string" and length==10 and
            (. as $d | ($d+"T00:00:00Z"|fromdateiso8601|todateiso8601|.[0:10])==$d);
        def bytes: type=="number" and .>=0 and .<=9007199254740991 and floor==.;
        def pair: type=="object" and keys==["down","up"] and (.down|bytes) and (.up|bytes);
        def zero: {down:0,up:0};
        def sum: reduce .[] as $v (zero; .down+=$v.down | .up+=$v.up);
        def higher($a;$b): {down:([$a.down,$b.down]|max),up:([$a.up,$b.up]|max)};
        def merge($a;$b): reduce ($b|keys_unsorted[]) as $k ($a; .[$k]=higher(.[$k];$b[$k]));
        # Entware jq may be built without regular expression support.
        def profile_id: length>0 and length<=80 and
            (explode|all(.[]; .==45 or .==95 or (.>=48 and .<=57) or
                (.>=65 and .<=90) or (.>=97 and .<=122)));
        def hour: length==2 and .<="23" and (explode|all(.[]; .>=48 and .<=57));
        def valid_profile:
            type=="object" and (.total|pair) and (.days|type=="object") and (.hours|type=="object") and
            all(.days|to_entries[]; (.key|valid_date) and .key<=$today and (.value|pair)) and
            all(.hours|to_entries[]; (.key|hour) and (.value|pair)) and
            ((.days|sum) as $s | .total.down>=$s.down and .total.up>=$s.up);
        select(length<=1 and ($input|length)==1) |
        $input[0] as $in |
        select(($in.date|valid_date) and $in.date<=$today and ($in.profiles|type=="object") and
            all($in.profiles|to_entries[]; (.key|profile_id) and (.value|valid_profile))) |
        (if length==0 then {profiles:{}} else .[0] end) |
        select(.profiles|type=="object") |
        if .hourDate!=$today then .profiles |= map_values(del(.hours)) | .hourDate=$today else . end |
        reduce ($in.profiles|to_entries[]) as $p (.;
            $p.value as $v |
            .profiles[$p.key] |= (
                .days=merge((.days//{});$v.days) |
                if $in.date==$today and ($v.hours|length)>0 then
                    ($v.hours|sum) as $hs | $v.days[$today] as $day |
                    if $hs.down>$day.down or $hs.up>$day.up then error("hours") else . end |
                    .hours=merge((.hours//{});$v.hours) |
                    .days[$today]=higher(.days[$today];(.hours|sum))
                else . end |
                .total=higher(higher(.total;$v.total);(.days|sum)) |
                if (.total|pair) then . else error("overflow") end
            )
        )
    ' "$source" > "$tmp" 2>/dev/null || reject '400 Bad Request' invalid_traffic
    mv -f "$tmp" "$DATA" || reject '500 Internal Server Error' traffic_io
    tmp=''
    header '200 OK'
    echo '{"restored":true}'
    exit 0
fi

# MANUAL_TRAFFIC_UPDATE
case "$REQUEST_METHOD" in
    GET) ;;
    POST)
        exec 9>/opt/var/run/xkeen-manager.flock || exit 1
        flock -n 9 || {
            header "409 Conflict"
            echo "{\"error\":\"Busy\"}"
            exit
        }
        /opt/etc/xkeen-manager/traffic.sh --locked >/opt/var/log/xkeen-manager-traffic.log 2>&1 || {
            header "500 Internal Server Error"
            echo "{\"error\":\"Update failed\"}"
            exit
        }
        flock -u 9
        ;;
    *)
        header "405 Method Not Allowed"
        echo "{}"
        exit
        ;;
esac

if [ ! -f "$DATA" ]; then
    header "200 OK"
    echo '{"profiles":{}}'
    exit
fi

full=false
[ "$QUERY_STRING" != history ] || full=true
result=$(jq -ce --argjson full "$full" \
    --arg today "$(date +%Y-%m-%d)" \
    --arg month "$(date +%Y-%m)" '
    . as $db | def zero: {up:0,down:0};

    def usage_since($start):
        reduce ((.days // {}) | to_entries[] | select(.key >= $start and .key <= $today))
            as $d (zero; .up += ($d.value.up // 0) | .down += ($d.value.down // 0));
    ($today+"T00:00:00Z"|fromdateiso8601) as $midnight |
    ($midnight | . - (((gmtime[6] + 6) % 7) * 86400)|todateiso8601|.[0:10]) as $week |
    ($midnight - 6 * 86400 | todateiso8601 | .[0:10]) as $last7 |
    ($midnight - 29 * 86400 | todateiso8601 | .[0:10]) as $last30 |
    {
        date:$today,weekStart:$week,last7Start:$last7,last30Start:$last30,
        hours:(if $full and $db.hourDate==$today then
            reduce ($db.profiles[] | (.hours // {}) | to_entries[]) as $h
            ({}; .[$h.key].up += $h.value.up | .[$h.key].down += $h.value.down) else {} end),
        days:(if $full then reduce (($db.profiles // {})[] | (.days // {}) | to_entries[]) as $d
          ({}; .[$d.key].up += ($d.value.up // 0) | .[$d.key].down += ($d.value.down // 0)) else null end),
        profiles: ((.profiles // {}) | map_values({
            hours:(if $full and $db.hourDate==$today then (.hours // {}) else {} end),
            days:(if $full then (.days // {}) else null end),
            today: (.days[$today] // zero),
            week: usage_since($week),
            last7: usage_since($last7),
            last30: usage_since($last30),
            month: (
                reduce (
                    (.days // {}) | to_entries[] |
                    select(.key | startswith($month + "-"))
                ) as $d (zero;
                    .up += ($d.value.up // 0) |
                    .down += ($d.value.down // 0)
                )
            ),
            total: (.total // zero)
        }))
    }
' "$DATA") || {
    header "500 Internal Server Error"
    echo '{"error":"Statistics unavailable"}'
    exit
}

header "200 OK"
printf '%s\n' "$result"
