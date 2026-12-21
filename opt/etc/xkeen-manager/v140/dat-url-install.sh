#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140

mode="${1:-}"
url="${2:-}"
slug="${3:-}"
description="${4:-}"
expected="${5:-}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

case "$mode" in
    check|install) ;;
    *) fail 3 "Invalid operation" ;;
esac

printf '%s\n' "$slug" |
    grep -Eq '^[a-z0-9][a-z0-9_-]{0,47}$' ||
    fail 3 "Invalid source name"

jq -ne --arg text "$description" '
    ($text | length) <= 300 and
    ($text | explode | all(.[]; . >= 32 and . != 127))
' >/dev/null || fail 3 "Invalid description"

if [ -n "$expected" ]; then
    expected=$(printf '%s' "$expected" | tr 'A-F' 'a-f')

    printf '%s\n' "$expected" |
        grep -Eq '^[0-9a-f]{64}$' ||
        fail 3 "Invalid SHA256"
fi

work=$(mktemp -d "$DIR/url-install.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

"$DIR/dat-url-fetch.sh" "$url" "$work/database.dat" \
    > "$work/download.json" ||
    fail 5 "URL download failed"

actual=$(jq -r '.sha256' "$work/download.json")
verified=false

if [ -n "$expected" ]; then
    [ "$actual" = "$expected" ] ||
        fail 3 "SHA256 mismatch"

    verified=true
    echo "SHA256 verified" >&2
fi

case "$mode" in
    check)
        "$DIR/dat-validate.sh" "$work/database.dat" \
            > "$work/validation.json" ||
            fail 3 "Database validation failed"

        jq -e --arg sha "$actual" \
            '.sha256 == $sha' "$work/validation.json" >/dev/null ||
            fail 3 "Database checksum mismatch"

        jq \
            --arg url "$url" \
            --argjson verified "$verified" \
            'del(.categories) + {
                source:"url",
                url:$url,
                checksumVerified:$verified
            }' "$work/validation.json"
        ;;

    install)
        "$DIR/dat-install.sh" \
            "$work/database.dat" \
            "$slug" \
            "$description" \
            "@url" \
            "$actual" \
            "$url" \
            "$verified"
        ;;
esac
