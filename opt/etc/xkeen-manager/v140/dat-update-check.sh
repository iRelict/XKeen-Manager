#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
DAT=/opt/etc/xray/dat
META="$DIR/source-metadata"
CAT="$DIR/backend/routing-catalog.json"
PROFILES=/opt/etc/xkeen-manager/routing-profiles.json
ORIGINAL=/opt/etc/xkeen-manager/routing-original.json
CONF=/opt/etc/xray/configs

file="${1:-}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

case "$file" in
    ''|*[!a-z0-9._-]*)
        fail 3 "Invalid filename"
        ;;
esac

case "$file" in
    geoip_xkm_*.dat) kind=ip ;;
    geosite_xkm_*.dat) kind=domain ;;
    *) fail 2 "Protected source" ;;
esac

dest="$DAT/$file"
meta="$META/$file.json"

[ -f "$dest" ] && [ ! -L "$dest" ] &&
[ -f "$meta" ] && [ ! -L "$meta" ] ||
    fail 2 "Source is missing or unmanaged"

jq -e --arg file "$file" --arg kind "$kind" '
    type == "object" and
    .file == $file and
    .kind == $kind and
    (.source == "repository" or .source == "url")
' "$meta" >/dev/null ||
    fail 2 "Source cannot be updated remotely"

expected=$(jq -er '.sha256 | select(type == "string")' "$meta") ||
    fail 5 "Missing source checksum"

actual=$(sha256sum "$dest" | awk '{print $1}')

[ "$expected" = "$actual" ] ||
    fail 4 "Source was modified outside manager"

for link in "$DAT/"*.dat; do
    [ -L "$link" ] || continue

    target=$(readlink -f "$link" 2>/dev/null || :)

    [ "$target" != "$dest" ] ||
        fail 4 "Source has a filesystem alias"
done

work=$(mktemp -d "$DIR/update-check.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

: > "$work/required.txt"
: > "$work/active.txt"

. "$DIR/backend/xray-config-snapshot.sh"
[ -d "$CONF" ] && [ -r "$CONF" ] && [ -x "$CONF" ] ||
    fail 5 "Cannot read configuration"
for config in "$CAT" "$PROFILES" "$ORIGINAL" "$CONF/"* "$CONF/".*; do
    case "$config" in
        "$CONF/"*) is_xray_config "$config" || continue ;;
    esac

    xray_config_json "$config" "$DIR/jsonc-strip.awk" "$DAT" \
        > "$work/clean.json" ||
        fail 5 "Cannot normalize configuration"

    jq -cs --arg file "$file" '
        if length != 1 or (.[0] | type != "array" and type != "object")
        then error("Expected one configuration object or array")
        else .[0] end |
        [
            .. | (strings, (objects | keys_unsorted[])) |
            select(ascii_downcase | contains($file))
        ] | unique
    ' "$work/clean.json" > "$work/refs.json" ||
        fail 5 "Cannot verify configuration"

    jq -e --arg prefix "ext:$file:" '
        all(.[];
            (ascii_downcase | startswith($prefix)) and
            (split(":") | length == 3) and
            (split(":")[2] | length > 0 and (contains("@") | not))
        )
    ' "$work/refs.json" >/dev/null ||
        fail 4 "Unsupported source reference"

    jq -r '.[]' "$work/refs.json" >> "$work/required.txt"

    case "$config" in
        "$CONF/"*)
            jq -r '.[]' "$work/refs.json" >> "$work/active.txt"
            ;;
    esac
done

required=$(jq -Rs '
    split("\n") |
    map(select(length > 0) | split(":")[2] |
        split("@")[0] | ascii_downcase) |
    unique
' "$work/required.txt")

active=$(jq -Rs '
    split("\n") | map(select(length > 0)) | unique
' "$work/active.txt")

source=$(jq -r '.source' "$meta")

jq -nc \
    --arg file "$file" \
    --arg kind "$kind" \
    --arg source "$source" \
    --arg sha256 "$actual" \
    --argjson required "$required" \
    --argjson active "$active" \
    '{
        file:$file,
        kind:$kind,
        source:$source,
        sha256:$sha256,
        requiredCategories:$required,
        activeReferences:$active,
        canUpdate: ($active | length == 0)
    }'
