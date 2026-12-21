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
    ''|*[!a-z0-9._-]*)
        fail 3 "Invalid filename"
        ;;
esac

case "$file" in
    geoip_xkm_*.dat|geosite_xkm_*.dat) ;;
    *) fail 2 "Protected source" ;;
esac

dest="$DAT/$file"
meta="$META/$file.json"

exec 8>"$DIR/dat-import.lock"
flock -n 8 || fail 4 "Another import is running"

exec 9>/opt/var/run/xkeen-manager.flock
flock -n 9 || fail 4 "Another operation is running"

[ -f "$dest" ] && [ ! -L "$dest" ] &&
[ -f "$meta" ] && [ ! -L "$meta" ] ||
    fail 2 "Source is missing or unmanaged"

jq -e --arg file "$file" '
    type == "object" and .file == $file
' "$meta" >/dev/null ||
    fail 2 "Source ownership not confirmed"

for link in "$DAT/"*.dat; do
    [ -L "$link" ] || continue

    target=$(readlink -f "$link" 2>/dev/null || :)

    [ "$target" != "$dest" ] ||
        fail 4 "Source has a filesystem alias"
done

for config in "$CAT" "$PROFILES" "$ORIGINAL" "$CONF/"*.json; do

    [ -r "$config" ] ||
        fail 5 "Cannot read configuration"

    clean=$(awk -f "$DIR/jsonc-strip.awk" "$config") ||
        fail 5 "Cannot normalize configuration"

    references=$(printf "%s\n" "$clean" | jq -r --arg file "$file" '
        [
            .. | strings |
            select(ascii_downcase | contains($file))
        ] | length
    ') ||
        fail 5 "Cannot verify configuration"

    [ "$references" = 0 ] ||
        fail 4 "Source is referenced in $(basename "$config")"
done

expected=$(jq -er '.sha256 | select(type == "string")' "$meta") ||
    fail 5 "Missing source checksum"

actual=$(sha256sum "$dest" | awk '{print $1}')

[ "$expected" = "$actual" ] ||
    fail 4 "Source was modified outside manager"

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
