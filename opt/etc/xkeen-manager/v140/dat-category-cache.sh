#!/bin/sh

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
DAT=/opt/etc/xray/dat
CACHE="$DIR/category-cache"

name="${1:-}"

case "$name" in
    *[!a-zA-Z0-9._-]*) exit 1 ;;
esac

case "$name" in
    geoip_*.dat|geosite_*.dat) ;;
    *) exit 1 ;;
esac

file="$DAT/$name"

[ -f "$file" ]
[ ! -L "$file" ]

mkdir -p "$CACHE"

metadata() {
    info=$(ls -lni "$file" | awk 'NR==1 {print $1 ":" $6}')
    modified=$(date -r "$file" +%s)
    printf '%s:%s\n' "$info" "$modified"
}

cache="$CACHE/$name.txt"

exec 9>"$CACHE/$name.lock"
flock -x 9

key=$(metadata)

if [ -s "$cache" ] &&
   [ "$(head -n 1 "$cache")" = "$key" ]; then
    sed '1d' "$cache"
    exit 0
fi

work=$(mktemp -d "$CACHE/build.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

size="${key#*:}"
size="${size%%:*}"

if [ "${name#geoip_}" != "$name" ] && [ "$size" -gt 8388608 ]; then
    sh "$DIR/dat-categories-fast.sh" "$file" > "$work/list"
else
    od -bv "$file" |
        awk -v expected="$size" -f "$DIR/dat-categories.awk" > "$work/raw"
    sed '$d' "$work/raw" > "$work/list"
fi

[ -s "$work/list" ]

awk '
    !/^[!-~]+$/ { bad=1 }
    END { exit bad+0 }
' "$work/list"

[ "$(metadata)" = "$key" ]

{
    printf '%s\n' "$key"
    sort -u "$work/list"
} > "$work/cache"

mv "$work/cache" "$cache"

sed '1d' "$cache"
