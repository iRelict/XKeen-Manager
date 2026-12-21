#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu

DIR=/opt/etc/xkeen-manager/v140

file="${1:-}"
version="${2:-}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

case "$file" in
    ''|*[!a-z0-9._-]*) fail 3 "Invalid filename" ;;
esac

case "$file" in
    geoip_xkm_*.dat|geosite_xkm_*.dat) ;;
    *) fail 2 "Protected source" ;;
esac

case "$version" in
    ''|*[!a-zA-Z0-9.]*) fail 3 "Invalid backup version" ;;
esac

case "$version" in
    version.*) ;;
    *) fail 3 "Invalid backup version" ;;
esac

backup="$DIR/source-backups/$file/$version"

[ -d "$backup" ] && [ ! -L "$backup" ] &&
[ -f "$backup/database.dat" ] &&
[ ! -L "$backup/database.dat" ] &&
[ -f "$backup/metadata.json" ] &&
[ ! -L "$backup/metadata.json" ] ||
    fail 2 "Backup not found"

jq -e --arg file "$file" '
    .file == $file and
    (.source == "repository" or .source == "url")
' "$backup/metadata.json" >/dev/null ||
    fail 3 "Invalid backup metadata"

sha=$(jq -er '.sha256 | select(type == "string")' \
    "$backup/metadata.json")

verified=$(jq -r '
    .source == "repository" or .checksumVerified == true
' "$backup/metadata.json")

result=$("$DIR/dat-update-commit.sh" \
    "$file" \
    "$backup/database.dat" \
    "$sha" \
    "$verified")

printf '%s\n' "$result" |
    jq --arg version "$version" '
        if .status == "updated" then
            . + {status:"restored",restoredFrom:$version}
        else .
        end
    '
