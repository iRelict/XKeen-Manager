#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140

url="${1:-}"
output="${2:-}"
limit=33554432

fail() {
    printf '%s\n' "$1" >&2
    exit 3
}

[ -n "$output" ] &&
[ ! -e "$output" ] &&
[ ! -L "$output" ] ||
    fail "Invalid destination file"

work=$(mktemp -d "$DIR/url-download.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

redirects=0
deadline=$(($(date +%s) + 150))

while :; do
    resolved=$("$DIR/dat-url-resolve.sh" "$url") ||
        fail "Destination verification failed"

    normalized=$(printf '%s' "$resolved" | jq -r '.url')
    host=$(printf '%s' "$resolved" | jq -r '.host')
    address=$(printf '%s' "$resolved" | jq -r '.ip')

    echo "Downloading from $host..." >&2

    remaining=$((deadline - $(date +%s)))

    [ "$remaining" -gt 0 ] ||
        fail "Download timeout"

    (
        ulimit -f 65536

        curl -q -4 -fsS \
            --globoff \
            --noproxy '*' \
            --proto '=https' \
            --resolve "$host:443:$address" \
            --connect-timeout 15 \
            --max-time "$remaining" \
            --max-filesize "$limit" \
            --output "$work/database.dat" \
            --write-out '%{http_code}\n%{redirect_url}\n%{remote_ip}\n' \
            "$normalized"
    ) > "$work/response.txt" ||
        fail "Database download failed"

    status=$(sed -n '1p' "$work/response.txt")
    next=$(sed -n '2p' "$work/response.txt")
    connected=$(sed -n '3p' "$work/response.txt")

    [ "$connected" = "$address" ] ||
        fail "Connected address mismatch"

    case "$status" in
        200)
            break
            ;;

        301|302|303|307|308)
            redirects=$((redirects + 1))

            [ "$redirects" -le 5 ] ||
                fail "Too many redirects"

            [ -n "$next" ] ||
                fail "Invalid redirect"

            url="$next"
            ;;

        *)
            fail "Unexpected HTTP response"
            ;;
    esac
done

size=$(wc -c < "$work/database.dat")

[ "$size" -gt 0 ] &&
[ "$size" -le "$limit" ] ||
    fail "Invalid database size"

sha=$(sha256sum "$work/database.dat" | awk '{print $1}')

ln "$work/database.dat" "$output" ||
    fail "Cannot save downloaded database"

jq -nc \
    --argjson size "$size" \
    --arg sha256 "$sha" \
    --argjson redirects "$redirects" \
    '{size:$size,sha256:$sha256,redirects:$redirects}'
