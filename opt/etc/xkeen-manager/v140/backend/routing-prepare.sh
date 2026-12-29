#!/bin/sh
set -eu

umask 077
# The installer already holds the lock. Rebuild only in its private snapshot
# with the packaged filters. Never source scripts from an uninstall archive.
verify=no
if [ "${1:-}" = --verify-template ]; then
    verify=yes
    DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
    ASSIGNMENT_DIR="$DIR"
    tmp=$(mktemp -d "$2/verify.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    BASE="$2/original.json"
    CATALOG="$2/catalog.json"
    cp "$2/live.json" "$tmp/live.json"
    ENABLED='[]'
    shift 2
else
    export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin

    DIR=/opt/etc/xkeen-manager/v140/backend
    ASSIGNMENT_DIR="$DIR"
    . "$DIR/xray-config-snapshot.sh"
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
    CATALOG="$DIR/routing-catalog.json"
fi
. "$DIR/routing-assignment-state.sh"
jq --argjson catalog "$(cat "$CATALOG")" \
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
CURRENT_CUSTOM=$(jq -ce -L "$DIR" 'include "routing-custom-read"; read_custom' "$tmp/live.json")

if [ "${3:-}" = --custom-stdin ]; then
    REQUESTED_CUSTOM=$(cat)
else
    REQUESTED_CUSTOM=${3:-}
fi
PRIOR=$(printf '%s' "$PREVIOUS_STATE" | jq -Sc '.paused // {}')
if [ -z "$REQUESTED_CUSTOM" ]; then
    REQUESTED_CUSTOM=$(printf '%s\n%s\n' "$CURRENT_CUSTOM" "$PRIOR" | jq -cs 'add')
fi
CUSTOM=$(printf '%s\n' "${REQUESTED_CUSTOM:-$CURRENT_CUSTOM}" |
    jq -ce -f "$DIR/routing-custom-validate.jq")
PAUSED=$(printf '%s' "$CUSTOM" | jq -Sc '. as $all | reduce .disabled[]? as $k ({}; .[$k]=($all[$k] // []) | .disabled=$all.disabled)')
CUSTOM=$(printf '%s' "$CUSTOM" | jq -c 'reduce .disabled[]? as $k (.; del(.[$k])) | del(.disabled) | .vpnDomains //= [] | .vpnIPs //= [] | .directDomains //= [] | .directIPs //= []')

ASN=$(jq -ce '
    [.routing.rules[] | select(.ruleTag == "custom-asn-vpn")] |
    if length == 1 then .[0].ip
    elif length == 0 then []

    else error("Invalid ASN rule")
    end
' "$tmp/live.json")

CURRENT_ASN=$(printf '%s\n' "$PREVIOUS_STATE" | jq -ce '.asn')
REQUESTED_ASN=$(printf '%s\n' "${6:-$CURRENT_ASN}" |
    jq -ce -L "$DIR" 'include "routing-asn"; validate_asn')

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

live=off
if jq -e 'has("inbounds")' "$tmp/live.json" >/dev/null; then
    jq -e -L "$DIR" 'include "live"; live_enabled' "$tmp/live.json" >/dev/null || {
        echo "Unexpected routing inbounds"; exit 1;
    }
    live=on
fi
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
        -f "$DIR/routing-category-rules.jq" "$tmp/build4.json" > "$tmp/build5.json" || return 1
    jq -L "$DIR" --argjson options "$3" --argjson asn "$4" '
        include "routing-asn"; asn_rules($asn) | legacy_asn_action($asn; $options)
    ' "$tmp/build5.json" > "$tmp/build6.json" || return 1
    if [ "$live" = on ]; then
        jq -e -L "$DIR" 'include "live"; live_add' "$tmp/build6.json"
    else
        cat "$tmp/build6.json"
    fi
}

generate "$CURRENT_ACTIVE" "$CURRENT_CUSTOM" "$CURRENT_OPTIONS" "$CURRENT_ASN" > "$tmp/expected.json"

jq -Sc . "$tmp/expected.json" > "$tmp/expected.norm"

cmp -s "$tmp/expected.norm" "$tmp/live.norm" || {
    echo "ERROR: Routing configuration changed externally"
    exit 1
}

[ "$verify" = no ] || exit 0
mkdir "$tmp/configs"
copy_xray_config_snapshot "$CONF" "$tmp/configs"

require_validated_snapshot() {
    xray_config_snapshot_matches "$CONF" "$tmp/configs" 05_routing.json "$tmp/live.json" || {
        echo "ERROR: Routing configuration changed externally"
        exit 1
    }
}

if [ -n "${XKM_LIVE_MODE:-}" ]; then
    # Change only the two health listeners and their VPN-only route.
    case "$live:$XKM_LIVE_MODE" in
      off:on)
        listeners=$(netstat -lnt 2>/dev/null) || { echo "Cannot check local listeners"; exit 1; }
        if printf '%s\n' "$listeners" | awk '$4 ~ /:(18087|18088)$/ {found=1} END{exit !found}'; then
            echo "Live port conflict"
            exit 1
        fi
        filter=live_add ;;
      on:off) filter=live_remove ;;
      off:off|on:on) echo "No changes required"; exit 0 ;;
      *) exit 1 ;;
    esac
    jq -e -L "$DIR" "include \"live\"; $filter" "$tmp/live.json" > "$tmp/configs/05_routing.json"
    ASSIGNMENTS=$CURRENT
    REQUESTED_ASN=$CURRENT_ASN
    PAUSED=$PRIOR
elif [ "$(printf '%s' "$OPTIONS"|jq -r '.mode')" = foreign ]; then
    PAUSED=$(printf '%s\n' "$PAUSED" "$CUSTOM"|jq -Scs '.[0]+(.[1]|with_entries(select((.key=="vpnDomains" or .key=="vpnIPs") and (.value|length)>0)))')
    CUSTOM=$(printf '%s' "$CUSTOM"|jq -c '.vpnDomains=[]|.vpnIPs=[]')
fi
if [ -z "${XKM_LIVE_MODE:-}" ]; then
    generate "$ASSIGNMENTS" "$CUSTOM" "$OPTIONS" "$REQUESTED_ASN" > "$tmp/configs/05_routing.json"
fi
if jq -e 'has("inbounds")' "$tmp/configs/05_routing.json" >/dev/null; then
    XRAY_LOCATION_ASSET=/opt/etc/xray/dat xray run -dump -confdir "$tmp/configs" 2>/dev/null |
        jq -es -L "$DIR" 'include "live"; length==1 and (.[0] |
            .routing.rules[0]==health.routing.rules[0] and
            ([.inbounds[]|select(.tag=="xkm-health-0" or .tag=="xkm-health-1" or
                .port==18087 or .port==18088)]==health.inbounds))' >/dev/null ||
        { echo "Invalid live check route"; exit 1; }
fi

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
    if [ "$PAUSED" != "$PRIOR" ] || [ "$CURRENT" != "$ASSIGNMENTS" ] || [ "$CURRENT_ASN" != "$REQUESTED_ASN" ]; then
        write_assignments "$(cat "$tmp/live.norm")" "$(cat "$tmp/new.norm")" "$PREVIOUS_STATE" "$ASSIGNMENTS" "$REQUESTED_ASN"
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

wait_routing_api() {
    previous=$1
    started=$(date +%s)
    attempt=0
    reason=no-new-process
    while [ "$attempt" -lt 45 ]; do
        attempt=$((attempt + 1))
        sleep 1
        elapsed=$(( $(date +%s) - started ))
        [ "$elapsed" -lt 45 ] || break
        current=$(pidof xray 2>/dev/null || :)
        case "$current" in ''|*[!0-9]*) continue ;; esac
        case " $previous " in *" $current "*) continue ;; esac
        reason=stats-not-ready
        if timeout 3 /opt/sbin/xray api statsquery \
            --server=127.0.0.1:10085 \
            -pattern 'outbound>>>vless-reality>>>traffic>>>' \
            >/dev/null 2>&1 &&
            [ "$(pidof xray 2>/dev/null || :)" = "$current" ]; then
            echo "Routing API ready after $(( $(date +%s) - started ))s, attempt $attempt"
            return 0
        fi
    done
    echo "ERROR: Routing readiness timeout ($reason, attempts=$attempt)"
    return 1
}

restart_xkeen() {
    XKEEN_FOREGROUND=1 /opt/sbin/xkeen -restart \
        9>&- >>/opt/var/log/xkeen-manager-routing.log 2>&1 || {
        echo "ERROR: XKeen restart command failed"
        return 1
    }
    wait_routing_api "$1"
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

write_assignments "$(cat "$tmp/live.norm")" "$(cat "$tmp/new.norm")" "$PREVIOUS_STATE" "$ASSIGNMENTS" "$REQUESTED_ASN"
if ! install_routing "$NEW"; then
    echo "ERROR: Routing file publication failed"
    restore_assignments "$assignments_backup" || echo "ERROR: Assignment restore failed"
    exit 1
fi

if [ -z "$old_pid" ]; then
    echo "Routing saved; XKeen remains stopped"
    exit 0
fi

verify_live_start() {
    [ "${XKM_LIVE_MODE:-}" = on ] || return 0
    . "$DIR/live.sh"
    live_ready && live_identity >/dev/null || {
        echo "ERROR: Live listeners not ready"
        return 1
    }
}
if restart_xkeen "$old_pid" && verify_live_start; then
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
