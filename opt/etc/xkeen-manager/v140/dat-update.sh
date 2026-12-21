#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
file="${1:-}"
expected="${2:-}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

exec 7>"$DIR/repository-download.lock"
flock -n 7 || fail 4 "Another download is running"

state=$("$DIR/dat-update-check.sh" "$file") ||
    fail 4 "Source cannot be updated"

printf '%s' "$state" | jq -e '.canUpdate' >/dev/null ||
    fail 4 "Source is used in active configuration"

meta="$DIR/source-metadata/$file.json"

source=$(printf '%s' "$state" | jq -r '.source')
current=$(printf '%s' "$state" | jq -r '.sha256')

if [ -n "$expected" ]; then
    expected=$(printf '%s' "$expected" | tr 'A-F' 'a-f')

    printf '%s\n' "$expected" |
        grep -Eq '^[0-9a-f]{64}$' ||
        fail 3 "Invalid SHA256"
fi

work=$(mktemp -d "$DIR/source-update.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

case "$source" in
    repository)
        id=$(jq -er '.repositoryId' "$meta")

        "$DIR/dat-repository-install.sh" fetch "$id" \
            "$work/database.dat" > "$work/download.json" ||
            fail 5 "Repository download failed"

        verified=true
        ;;

    url)
        url=$(jq -er '.url' "$meta")

        "$DIR/dat-url-fetch.sh" "$url" \
            "$work/database.dat" > "$work/download.json" ||
            fail 5 "URL download failed"

        verified=false
        ;;

    *)
        fail 2 "Unsupported update source"
        ;;
esac

actual=$(jq -r '.sha256' "$work/download.json")

if [ -n "$expected" ]; then
    [ "$expected" = "$actual" ] ||
        fail 3 "SHA256 mismatch"

    verified=true
fi

if [ "$source" = url ] &&
   [ "$current" != "$actual" ] &&
   [ "$verified" = false ] &&
   jq -e '.checksumVerified == true' "$meta" >/dev/null
then
    fail 6 "New SHA256 required"
fi

"$DIR/dat-update-commit.sh" \
    "$file" \
    "$work/database.dat" \
    "$actual" \
    "$verified" \
    "$current"
