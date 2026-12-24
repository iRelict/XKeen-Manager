#!/bin/sh

# Standalone installer supplies its own tool paths for fetch.
if [ "${1:-}" != fetch ]; then
    export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin
fi

set -eu
umask 077

DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
CATALOG="$DIR/dat-repositories.json"

mode="${1:-}"
id="${2:-}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

case "$mode" in
    check|install|fetch) ;;
    *) fail 3 "Invalid operation" ;;
esac

entry=$(jq -ce --arg id "$id" '
    [.[] | select(.id == $id)] |
    if length == 1 then .[0]
    else error("Unknown repository")
    end
' "$CATALOG") || fail 3 "Unknown repository"

field() {
    printf '%s\n' "$entry" | jq -r "$1"
}

url=$(field '.url')
checksum_url=$(field '.checksumUrl')
slug=$(field '.slug')
kind=$(field '.kind')
description=$(field '.description')

# The installer runs fetch from the unpacked package before /opt is populated.
scratch=$DIR
if [ "$mode" = fetch ]; then
    [ -n "${3:-}" ] || fail 3 "Invalid destination file"
    scratch=$(dirname "$3")
fi
work=$(mktemp -d "$scratch/repository-download.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

download() {
    limit="$3"

    (
        ulimit -f "$(( (limit + 511) / 512 ))"

        curl -q -fLsS \
            --proto '=https' \
            --proto-redir '=https' \
            --max-redirs 5 \
            --connect-timeout 15 \
            --max-time 120 \
            --max-filesize "$limit" \
            -o "$2" "$1"
    ) || return 1

    downloaded=$(wc -c < "$2")

    [ "$downloaded" -gt 0 ] &&
        [ "$downloaded" -le "$limit" ]
}

echo "Downloading checksum..." >&2

download "$checksum_url" "$work/sha256.txt" 4096 ||
    fail 5 "Cannot download repository checksum"

expected=$(awk 'NR==1 {print tolower($1); exit}' "$work/sha256.txt")

printf '%s\n' "$expected" |
    grep -Eq '^[0-9a-f]{64}$' ||
    fail 3 "Invalid repository checksum"

echo "Downloading DAT database..." >&2

download "$url" "$work/database.dat" 33554432 ||
    fail 5 "Cannot download database or size limit exceeded"

actual=$(sha256sum "$work/database.dat" | awk '{print $1}')

[ "$actual" = "$expected" ] ||
    fail 3 "Downloaded database checksum mismatch"

echo "SHA256 verified" >&2

case "$mode" in
    fetch)
        output="${3:-}"

        [ -n "$output" ] &&
        [ ! -e "$output" ] &&
        [ ! -L "$output" ] ||
            fail 3 "Invalid destination file"

        ln "$work/database.dat" "$output" ||
            fail 5 "Cannot save downloaded database"

        size=$(wc -c < "$output")

        jq -nc \
            --arg id "$id" \
            --arg sha256 "$expected" \
            --argjson size "$size" \
            '{
                repositoryId:$id,
                sha256:$sha256,
                size:$size,
                checksumVerified:true
            }'
        ;;

    check)
        "$DIR/dat-validate.sh" "$work/database.dat" \
            > "$work/validation.json" ||
            fail 3 "Database validation failed"

        jq -e --arg kind "$kind" --arg sha "$expected" '
            .kind == $kind and .sha256 == $sha
        ' "$work/validation.json" >/dev/null ||
            fail 3 "Repository validation mismatch"

        jq --arg id "$id" '
            del(.categories) + {
                repositoryId:$id,
                verified:true
            }
        ' "$work/validation.json"
        ;;

    install)
        "$DIR/dat-install.sh" \
            "$work/database.dat" \
            "$slug" \
            "$description" \
            "$id" \
            "$expected"
        ;;
esac
