#!/bin/sh

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
DAT=/opt/etc/xray/dat
META="$DIR/source-metadata"
CACHE="$DIR/category-cache"
CAT="$DIR/backend/routing-catalog.json"
PROFILES=/opt/etc/xkeen-manager/routing-profiles.json
ORIGINAL=/opt/etc/xkeen-manager/routing-original.json
CONF=/opt/etc/xray/configs
ASSIGNMENT_DIR="$DIR/backend"
XKEEN_CONFIG=/opt/etc/xkeen/xkeen.json
CRON=/opt/var/spool/cron/crontabs/root

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

action="${1:-}"
file="${2:-}"

case "$action" in
    check|remove) ;;
    *) fail 3 "Invalid action" ;;
esac

case "$file" in
    [.-]*|*[!a-zA-Z0-9._-]*) fail 3 "Invalid filename" ;;
    *.dat) ;;
    *) fail 3 "Invalid filename" ;;
esac
[ "${#file}" -le 128 ] || fail 3 "Invalid filename"

lower=$(printf '%s' "$file" | tr '[:upper:]' '[:lower:]')
case "$lower" in
    geoip.dat|geosite.dat) fail 2 "Default Xray database" ;;
    geoip_refilter.dat|geosite_refilter.dat|geoip_v2fly.dat|geosite_v2fly.dat|geosite_xkm_v2fly-geosite.dat|\
    geoip_zkeenip.dat|geosite_zkeen.dat|zkeen.dat|zkeenip.dat)
        fail 2 "XKeen update database"
        ;;
esac

dest="$DAT/$file"
meta="$META/$file.json"

exec 8>"$DIR/dat-import.lock"
flock -n 8 || fail 4 "Another import is running"

exec 9>/opt/var/run/xkeen-manager.flock
flock -n 9 || fail 4 "Another operation is running"

[ ! -L "$dest" ] || fail 4 "Source is a filesystem alias"
[ -f "$dest" ] || fail 2 "Source is missing"

target=$(readlink -f "$dest") || fail 5 "Cannot resolve source"
for link in "$DAT/"* "$DAT/".*; do
    [ -L "$link" ] || continue
    alias_target=$(readlink -f "$link" 2>/dev/null) || continue
    [ "$alias_target" != "$target" ] || fail 4 "Source has a filesystem alias"
done

read_jsonc() {
    awk -f "$DIR/jsonc-strip.awk" "$1"
}

check_refs() {
    used=$(printf '%s\n' "$2" | jq -csr --arg name "$lower" --arg path "$dest" '
        if length != 1 or (.[0] | type != "array" and type != "object")
        then error("Expected one configuration object or array")
        else any(.[0] | .. | (strings, (objects | keys_unsorted[]));
            ascii_downcase |
            . == $name or . == ($path | ascii_downcase) or
            (until(startswith("!") | not; ltrimstr("!")) | split(":") |
                length >= 3 and
                (.[0] as $prefix | ["ext", "ext-domain", "ext-site", "ext-ip"] | index($prefix) != null) and
                (.[1] | split("/") | last) == $name))
        end
    ') || fail 5 "Cannot verify configuration"
    [ "$used" = false ] || fail 4 "$1"
}

check_config() {
    content=$(read_jsonc "$1") || fail 5 "Cannot read configuration"
    check_refs "$2" "$content"
}

if [ -e "$XKEEN_CONFIG" ] || [ -L "$XKEEN_CONFIG" ]; then
    config=$(read_jsonc "$XKEEN_CONFIG") || fail 5 "Cannot read XKeen update configuration"
    reserved=$(printf '%s\n' "$config" | jq -csr --arg name "$lower" '
        if length != 1 or (.[0] | type != "object") then error("Invalid XKeen configuration")
        else .[0].xkeen.xray.geodata |
            if . == null then false
            elif type != "array" or any(.[]; (.file | type) != "string")
            then error("Invalid XKeen geodata")
            else any(.[]; (.file | ascii_downcase) == $name)
            end
        end
    ') || fail 5 "Cannot verify XKeen update configuration"
    [ "$reserved" = false ] || fail 4 "Source is configured for XKeen updates"
fi

if [ -e "$CRON" ] || [ -L "$CRON" ]; then
    scheduled=$(awk -v path="$dest" '
        /^[[:space:]]*#/ { next }
        { gsub(/[^a-zA-Z0-9._\/-]+/, " ")
          for (i = 1; i <= NF; i++) if ($i == path) found = 1 }
        END { print found + 0 }
    ' "$CRON") || fail 5 "Cannot read update schedule"
    [ "$scheduled" = 0 ] || fail 4 "Source is referenced in the update schedule"
fi

[ -r "$CONF/05_routing.json" ] || fail 5 "Cannot read live routing"
. "$ASSIGNMENT_DIR/xray-config-snapshot.sh"
for config in "$CONF/"* "$CONF/".*; do
    is_xray_config "$config" || continue
    content=$(xray_config_json "$config" "$DIR/jsonc-strip.awk" "$DAT") ||
        fail 5 "Cannot read configuration"
    check_refs "Source is referenced in active Xray configuration" "$content"
done
check_config "$PROFILES" "Source is referenced in routing-profiles.json"
for profile in /opt/etc/xray/04_outbounds_*.bak; do
    [ -e "$profile" ] || [ -L "$profile" ] || continue
    case "${profile##*/}" in
        04_outbounds_before_*) continue ;;
    esac
    check_config "$profile" "Source is referenced in a VPN profile"
done
check_config "$ORIGINAL" "Source is referenced in the base routing"
check_config "$ASSIGNMENT_DIR/routing-original.json" "Source is referenced in the base routing"
check_config "$CAT" "Source is referenced in routing-catalog.json"

. "$ASSIGNMENT_DIR/routing-assignment-state.sh"
snapshot=$(read_jsonc "$CONF/05_routing.json") || fail 5 "Cannot read live routing"
snapshot=$(printf '%s\n' "$snapshot" | jq -Sc .) || fail 5 "Cannot read live routing"
assignments=$(read_assignments "$snapshot") || fail 5 "Cannot read category assignments"
check_refs "Source is referenced in saved category assignments" "$assignments"

if [ -e "$meta" ] || [ -L "$meta" ]; then
    [ ! -L "$meta" ] && [ -f "$meta" ] || fail 5 "Invalid source metadata"
    expected=$(jq -er --arg file "$file" '
        select(type == "object" and .file == $file) |
        .sha256 | select(type == "string" and length == 64 and
            all(explode[]; (48 <= . and . <= 57) or (97 <= . and . <= 102)))
    ' "$meta") || fail 5 "Invalid source metadata"
    actual=$(sha256sum < "$dest") || fail 5 "Cannot read source checksum"
    [ "$expected" = "${actual%% *}" ] || fail 4 "Source was modified outside manager"
fi

if [ "$action" = check ]; then
    echo "Source can be removed"
    exit 0
fi

mkdir -p "$CACHE"

exec 6>"$CACHE/$file.lock"
flock -n 6 || fail 4 "Source is being read"

rm -f "$dest"

rm -f "$meta" "$CACHE/$file.txt" || :

echo "Source removed"
