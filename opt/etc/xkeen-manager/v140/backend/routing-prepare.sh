#!/bin/sh
set -eu

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin

umask 077

DIR=/opt/etc/xkeen-manager/v140/backend
ASSIGNMENT_DIR="$DIR"
. "$DIR/routing-assignment-state.sh"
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

jq -Sc . "$tmp/live.json" > "$tmp/live.norm"
PREVIOUS_STATE=$(read_assignments "$(cat "$tmp/live.norm")")
CURRENT=$(printf '%s\n' "$PREVIOUS_STATE" | jq -Sce '.assignments | map_values(sort)')
# Versions that only activated assignments in foreign could store selective
# preferences that had no corresponding live rules yet.
CURRENT_ACTIVE=$(jq -Sce -L "$DIR" 'include "routing-assignments"; active_assignments' "$tmp/live.json")

KNOWN=$(jq -ce '
    [.routing.rules[] | select(.outboundTag == "vless-reality")] |
    {
        domain: [.[].domain[]? | select(startswith("ext:"))] | unique,
        ip: [.[].ip[]? | select(startswith("ext:"))] | unique
    }
' "$BASE")
# XKM_CUSTOM_ROUTING
CURRENT_CUSTOM=$(jq -ce \
    -f "$DIR/routing-custom-read.jq" "$tmp/live.json")

if [ "${3:-}" = --custom-stdin ]; then
    REQUESTED_CUSTOM=$(cat)
else
    REQUESTED_CUSTOM=${3:-}
fi
CUSTOM=$(printf '%s\n' "${REQUESTED_CUSTOM:-$CURRENT_CUSTOM}" |
    jq -ce -f "$DIR/routing-custom-validate.jq")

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
# Older clients supply enabled only. When entering foreign they used to
# send an empty list, which must not discard the saved selective choice.
REQUESTED=${5:-}
if [ -z "$REQUESTED" ]; then
    REQUESTED=$(printf '%s\n' "$CURRENT" | jq -ce         --argjson options "$OPTIONS" --argjson enabled "$ENABLED" '
        if $options.mode == "selective" then .vpn = $enabled else . end
    ')
fi

ASSIGNMENTS=$(printf '%s\n' "$REQUESTED" | jq -Sce -L "$DIR" --argjson known "$KNOWN" '
    include "routing-assignments";
    validate_assignments($known.domain + $known.ip; ($known.domain | ad_candidates))
')

generate() {
    effective_vpn=$(printf '%s\n' "$1" | jq -ce --argjson options "$3" '
        if $options.mode == "foreign" then [] else .vpn end
    ') || return 1
    jq --argjson enabled "$effective_vpn" \
        -f "$DIR/routing-build.jq" "$BASE" \
        > "$tmp/build1.json" || return 1

    jq --argjson asn "$ASN" '
        (.routing.rules[] |
            select(.ruleTag == "custom-asn-vpn") |
            .ip) = $asn
    ' "$tmp/build1.json" \
        > "$tmp/build2.json" || return 1

    printf '%s\n' "$2" > "$tmp/build-custom.json" || return 1
    jq --slurpfile custom "$tmp/build-custom.json" \
        -f "$DIR/routing-custom.jq" "$tmp/build2.json" > "$tmp/build3.json" || return 1

    jq --argjson options "$3" \
        -f "$DIR/routing-options.jq" "$tmp/build3.json" \
        > "$tmp/build4.json" || return 1

    jq -L "$DIR" --argjson known "$KNOWN" --argjson assignments "$1" --argjson options "$3" \
        -f "$DIR/routing-category-rules.jq" "$tmp/build4.json"
}

generate "$CURRENT_ACTIVE" "$CURRENT_CUSTOM" "$CURRENT_OPTIONS" > "$tmp/expected.json"

jq -Sc . "$tmp/expected.json" > "$tmp/expected.norm"

cmp -s "$tmp/expected.norm" "$tmp/live.norm" || {
    echo "ERROR: Routing configuration changed externally"
    exit 1
}

is_xray_config() {
    case "${1##*/}" in
        ?*.json|?*.jsonc|?*.toml|?*.yaml|?*.yml)
            [ -e "$1" ] || [ -L "$1" ]
            ;;
        *) return 1 ;;
    esac
}

mkdir "$tmp/configs"
for fragment in "$CONF/"* "$CONF/".*; do
    is_xray_config "$fragment" || continue
    cp "$fragment" "$tmp/configs/"
done

check_validated_snapshot() {
    cmp -s "$LIVE" "$tmp/live.json" || return 1
    for fragment in "$CONF/"* "$CONF/".*; do
        is_xray_config "$fragment" || continue
        [ "$fragment" = "$LIVE" ] && continue
        cmp -s "$fragment" "$tmp/configs/${fragment##*/}" || return 1
    done
    for fragment in "$tmp/configs/"* "$tmp/configs/".*; do
        is_xray_config "$fragment" || continue
        is_xray_config "$CONF/${fragment##*/}" || return 1
    done
}

require_validated_snapshot() {
    check_validated_snapshot || {
        echo "ERROR: Routing configuration changed externally"
        exit 1
    }
}

generate "$ASSIGNMENTS" "$CUSTOM" "$OPTIONS" > "$tmp/configs/05_routing.json"

if jq -e 'any(.routing.rules[]; .outboundTag == "xkm-category-block")' \
        "$tmp/configs/05_routing.json" >/dev/null; then
    [ -f "$tmp/configs/99_xkm-category-tail.json" ] || {
        echo "Missing category blackhole outbound"
        exit 1
    }
    jq -e '.outbounds == [{
        tag:"xkm-category-block", protocol:"blackhole", settings:{response:{type:"none"}}
    }]' "$tmp/configs/99_xkm-category-tail.json" >/dev/null || {
        echo "Invalid category blackhole outbound"
        exit 1
    }
    # Count tags per fragment. A merged dump can hide duplicate tags.
    for config in "$tmp/configs/"* "$tmp/configs/".*; do
        is_xray_config "$config" || continue
        case "$config" in
            *.json|*.jsonc) awk -f "$DIR/../jsonc-strip.awk" "$config" || exit 1 ;;
            *) XRAY_LOCATION_ASSET=/opt/etc/xray/dat xray run -dump -c "$config" || exit 1 ;;
        esac
        printf '\n'
    done > "$tmp/merged-input.json"
    jq -se '
        [.[] | .outbounds[]? | select(.tag == "xkm-category-block")] | length == 1
    ' "$tmp/merged-input.json" >/dev/null || {
        echo "Conflicting category blackhole outbound"
        exit 1
    }
fi

XRAY_LOCATION_ASSET=/opt/etc/xray/dat \
    xray run -test -confdir "$tmp/configs"

echo "Sources:"
jq -c -L "$DIR" 'include "routing-assignments"; vpn_refs' "$tmp/configs/05_routing.json"

echo "ASN prefixes: $(printf '%s' "$ASN" | jq length)"

echo "Routing preparation OK"

# XKM_APPLY

[ "${2:-}" = "--apply" ] || exit 0

NEW="$tmp/configs/05_routing.json"

jq -Sc . "$NEW" > "$tmp/new.norm"

if cmp -s "$tmp/new.norm" "$tmp/live.norm"; then
    require_validated_snapshot
    if [ "$CURRENT" != "$ASSIGNMENTS" ]; then
        write_assignments "$(cat "$tmp/live.norm")" "$(cat "$tmp/new.norm")" "$PREVIOUS_STATE" "$ASSIGNMENTS"
        echo "Category assignments saved"
    else
        echo "No changes required"
    fi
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

require_validated_snapshot

cp -p "$tmp/live.json" "$DIR/routing-previous.json"
assignments_backup="$tmp/assignments.previous"
if [ -e "$ASSIGNMENT_DIR/routing-assignments.json" ]; then
    cp -p "$ASSIGNMENT_DIR/routing-assignments.json" "$assignments_backup"
fi

write_assignments "$(cat "$tmp/live.norm")" "$(cat "$tmp/new.norm")" "$PREVIOUS_STATE" "$ASSIGNMENTS"
if ! install_routing "$NEW"; then
    echo "ERROR: Routing file publication failed"
    restore_assignments "$assignments_backup" || echo "ERROR: Assignment restore failed"
    exit 1
fi

if [ -z "$old_pid" ]; then
    echo "Routing saved; XKeen remains stopped"
    exit 0
fi

if restart_xkeen "$old_pid"; then
    echo "Routing successfully applied"
    exit 0
fi

echo "ERROR: Restart failed; restoring previous routing"

install_routing "$tmp/live.json" || {
    echo "ERROR: Rollback file restore failed"
    exit 1
}

assignment_restored=true
if ! restore_assignments "$assignments_backup"; then
    assignment_restored=false
    echo "ERROR: Assignment restore failed"
fi

failed_pid=$(pidof xray 2>/dev/null || :)
if ! restart_xkeen "$failed_pid"; then
    echo "ERROR: Rollback restart failed"
elif [ "$assignment_restored" = true ]; then
    echo "Rollback OK"
fi

exit 1
