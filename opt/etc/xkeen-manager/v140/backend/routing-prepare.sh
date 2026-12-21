#!/bin/sh
set -eu

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin

umask 077

DIR=/opt/etc/xkeen-manager/v140/backend
CONF=/opt/etc/xray/configs
BASE="$DIR/routing-original.json"
LIVE="$CONF/05_routing.json"
ENABLED="${1:-[]}"

exec 9>/opt/var/run/xkeen-manager.flock
flock -n 9 || {
    echo "Another operation is running"
    exit 1
}

tmp=$(mktemp -d /opt/tmp/xkm-routing.XXXXXX)
trap 'rm -rf "$tmp"' EXIT

cp "$LIVE" "$tmp/live.json"
jq --argjson catalog "$(cat "$DIR/routing-catalog.json")" \
    -f "$DIR/routing-catalog.jq" "$BASE" > "$tmp/base.json"
BASE="$tmp/base.json"

sources() {
    jq -c '[
        .routing.rules[] |
        select(.outboundTag == "vless-reality") |
        ((.domain // []) + (.ip // []))[] |
        select(startswith("ext:"))
    ]' "$1"
}

ALLOWED=$(sources "$BASE")
CURRENT=$(sources "$tmp/live.json")
# XKM_CUSTOM_ROUTING
CURRENT_CUSTOM=$(jq -ce \
    -f "$DIR/routing-custom-read.jq" "$tmp/live.json")

CUSTOM=$(printf '%s\n' "${3:-$CURRENT_CUSTOM}" |
    jq -ce -f "$DIR/routing-custom-validate.jq")

jq -en --argjson selected "$ENABLED" --argjson allowed "$ALLOWED" '
    ($selected | type) == "array" and
    ($selected | length) == ($selected | unique | length) and
    all($selected[];
        . as $s | ($allowed | index($s)) != null
    )
' >/dev/null

ASN=$(jq -ce '
    [.routing.rules[] | select(.ruleTag == "custom-asn-vpn")] |
    if length == 1 then .[0].ip
    elif length == 0 then []

    else error("Invalid ASN rule")
    end
' "$tmp/live.json")

# XKM_ROUTING_OPTIONS

CURRENT_OPTIONS=$(jq -ce \
    -f "$DIR/routing-options-read.jq" "$tmp/live.json")

OPTIONS=$(printf '%s\n' "${4:-$CURRENT_OPTIONS}" | jq -ce '
    if type == "object" and
       (.mode == "selective" or .mode == "foreign") and
       (.asnEnabled | type) == "boolean"
    then {mode,asnEnabled}
    else error("Invalid routing options")
    end
')
generate() {
    jq --argjson enabled "$1" \
        -f "$DIR/routing-build.jq" "$BASE" \
        > "$tmp/build1.json" || return 1

    jq --argjson asn "$ASN" '
        (.routing.rules[] |
            select(.ruleTag == "custom-asn-vpn") |
            .ip) = $asn
    ' "$tmp/build1.json" \
        > "$tmp/build2.json" || return 1

    jq --argjson custom "$2" \
        -f "$DIR/routing-custom.jq" "$tmp/build2.json" > "$tmp/build3.json" || return 1

    jq --argjson options "$3" \
        -f "$DIR/routing-options.jq" "$tmp/build3.json"
}

generate "$CURRENT" "$CURRENT_CUSTOM" "$CURRENT_OPTIONS" > "$tmp/expected.json"

jq -Sc . "$tmp/expected.json" > "$tmp/expected.norm"
jq -Sc . "$tmp/live.json" > "$tmp/live.norm"

cmp -s "$tmp/expected.norm" "$tmp/live.norm" || {
    echo "ERROR: Routing configuration changed externally"
    exit 1
}

mkdir "$tmp/configs"
cp "$CONF/"*.json "$tmp/configs/"

if [ "$(printf "%s" "$OPTIONS" | jq -r .mode)" = foreign ]; then
    ENABLED="[]"
fi

generate "$ENABLED" "$CUSTOM" "$OPTIONS" > "$tmp/configs/05_routing.json"

XRAY_LOCATION_ASSET=/opt/etc/xray/dat \
    xray run -test -confdir "$tmp/configs"

echo "Sources:"
sources "$tmp/configs/05_routing.json"

echo "ASN prefixes: $(printf '%s' "$ASN" | jq length)"

echo "Routing preparation OK"

# XKM_APPLY

[ "${2:-}" = "--apply" ] || exit 0

NEW="$tmp/configs/05_routing.json"

jq -Sc . "$NEW" > "$tmp/new.norm"

if cmp -s "$tmp/new.norm" "$tmp/live.norm"; then
    echo "No changes required"
    exit 0
fi

install_routing() (
    target=$(mktemp "$CONF/.xkm-routing.XXXXXX") || exit 1
    trap 'rm -f "$target"' EXIT

    cp -p "$LIVE" "$target" &&
    cat "$1" > "$target" &&
    mv -f "$target" "$LIVE"
)

restart_xkeen() {
    previous="$1"

    XKEEN_FOREGROUND=1 /opt/sbin/xkeen -restart \
        9>&- >>/opt/var/log/xkeen-manager-routing.log 2>&1 ||
        return 1

    sleep 3

    current=$(pidof xray 2>/dev/null || :)
    [ -n "$current" ] && [ "$current" != "$previous" ] ||
        return 1

    timeout 5 /opt/sbin/xray api statsquery \
        --server=127.0.0.1:10085 \
        -pattern 'outbound>>>vless-reality>>>traffic>>>' \
        >/dev/null 2>&1
}

old_pid=$(pidof xray 2>/dev/null || :)

if [ -n "$old_pid" ]; then
    "/opt/etc/xkeen-manager/traffic.sh" --locked \
        >/opt/var/log/xkeen-manager-traffic.log 2>&1
fi

cmp -s "$LIVE" "$tmp/live.json" || {
    echo "ERROR: Routing changed during preparation"
    exit 1
}

cp -p "$LIVE" "$DIR/routing-previous.json"

install_routing "$NEW"

if [ -z "$old_pid" ]; then
    echo "Routing saved; XKeen remains stopped"
    exit 0
fi

if restart_xkeen "$old_pid"; then
    echo "Routing successfully applied"
    exit 0
fi

echo "ERROR: Restart failed; restoring previous routing"

install_routing "$DIR/routing-previous.json" || {
    echo "ERROR: Rollback file restore failed"
    exit 1
}

failed_pid=$(pidof xray 2>/dev/null || :)

if restart_xkeen "$failed_pid"; then
    echo "Rollback OK"
else
    echo "ERROR: Rollback restart failed"
fi

exit 1
