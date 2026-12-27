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


export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
set -e

DIR=/opt/etc/xkeen-manager
DATA="$DIR/traffic.json"
ACTIVE=/opt/etc/xray/configs/04_outbounds.json

if [ "$1" != "--locked" ]; then
    exec 9>/opt/var/run/xkeen-manager.flock
    flock -n 9 || exit 0
fi

session_id() {
    set -- $(service_pids)
    [ "$#" = 1 ] || return 1
    printf '%s:%s:%s\n' \
        "$(cat /proc/sys/kernel/random/boot_id)" \
        "$1" \
        "$(awk '{print $22}' "/proc/$1/stat")"
}

service_pids >/dev/null 2>&1 || exit 0

SESSION=$(session_id)
HASH=$(md5sum "$ACTIVE" | awk '{print $1}')

NAME=""
for file in /opt/etc/xray/04_outbounds_*.bak; do
    [ -f "$file" ] && [ ! -L "$file" ] || continue
    name="${file##*/}"
    name="${name#04_outbounds_}"
    name="${name%.bak}"

    case "$name" in
        ''|before_*|*[!a-zA-Z0-9_-]*) continue ;;
    esac

    if cmp -s "$file" "$ACTIVE"; then
        [ -z "$NAME" ] || {
            echo "Найдено несколько одинаковых профилей"
            exit 1
        }
        NAME="$name"
    fi
done

[ -n "$NAME" ] || {
    echo "Активный профиль не определён"
    exit 1
}

raw=$(timeout 8 /opt/sbin/xray api statsquery \
    --server=127.0.0.1:10085 \
    -pattern 'outbound>>>vless-reality>>>traffic>>>' 9>&-)

sample=$(printf '%s' "$raw" | jq -ce '
    .stat as $s |
    {
        up: ($s | map(select(.name == "outbound>>>vless-reality>>>traffic>>>uplink")) |
             if length == 1 then (.[0].value // 0 | tonumber) else error("uplink") end),
        down: ($s | map(select(.name == "outbound>>>vless-reality>>>traffic>>>downlink")) |
               if length == 1 then (.[0].value // 0 | tonumber) else error("downlink") end)
    } | select(.up >= 0 and .down >= 0)
')

[ "$SESSION" = "$(session_id)" ] || exit 1
[ "$HASH" = "$(md5sum "$ACTIVE" | awk '{print $1}')" ] || exit 1

STAMP=$(date +%Y-%m-%dT%H)
DAY=${STAMP%T*}
HOUR=${STAMP#*T}

source=/dev/null
[ ! -f "$DATA" ] || source="$DATA"

tmp=$(mktemp "$DIR/.traffic.XXXXXX")
trap 'rm -f "$tmp"' EXIT

jq -es \
    --arg name "$NAME" \
    --arg session "$SESSION" \
    --arg hash "$HASH" \
    --arg day "$DAY" --arg hour "$HOUR" \
    --argjson sample "$sample" '
    (.[0] // {profiles:{},session:null}) |
    .session as $last |

    (if $last.id == $session then
        if $last.profile != $name or $last.hash != $hash then
            error("Profile changed without restart")
        elif $sample.up < $last.up or $sample.down < $last.down then
            error("Counters reset unexpectedly")
        else
            {up:($sample.up-$last.up),down:($sample.down-$last.down)}
        end
    else
        $sample
    end) as $delta |

    .profiles[$name].total.up += $delta.up |
    .profiles[$name].total.down += $delta.down |
    .profiles[$name].days[$day].up += $delta.up |
    .profiles[$name].days[$day].down += $delta.down |

    # Keep one local day of hourly samples. Never spread historical totals over hours.
    (if .hourDate != $day then .profiles |= map_values(del(.hours)) | .hourDate=$day else . end) |
    .profiles[$name].hours[$hour].up += $delta.up |
    .profiles[$name].hours[$hour].down += $delta.down |
    .session = {
        id:$session,
        profile:$name,
        hash:$hash,
        up:$sample.up,
        down:$sample.down
    }
' "$source" > "$tmp"

mv -f "$tmp" "$DATA"
