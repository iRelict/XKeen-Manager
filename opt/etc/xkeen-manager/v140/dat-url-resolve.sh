#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin
export LC_ALL=C

set -eu

url="${1:-}"

fail() {
    printf '%s\n' "$1" >&2
    exit 3
}

[ "${#url}" -le 2048 ] ||
    fail "URL is too long"

case "$url" in
    https://*) ;;
    *) fail "Only HTTPS URLs are allowed" ;;
esac

case "$url" in
    *\\*|*'#'*) fail "Invalid URL characters" ;;
esac

jq -ne --arg url "$url" '
    $url | explode | all(.[]; . >= 33 and . <= 126)
' >/dev/null || fail "Invalid URL characters"

rest="${url#https://}"
authority="${rest%%[/?]*}"

host=$(printf '%s' "$authority" | tr 'A-Z' 'a-z')

printf '%s\n' "$host" | awk -F. '
    NF < 2 || length($0) > 253 {exit 1}
    {
        for (i=1; i<=NF; i++) {
            if (length($i) > 63 ||
                $i !~ /^[a-z0-9][a-z0-9-]*$/ ||
                $i ~ /-$/)
                exit 1
        }
        if ($NF !~ /^[a-z][a-z0-9-]*$/)
            exit 1
    }
' || fail "Invalid or unsupported hostname"

dns=$(timeout 15 nslookup "$host" 2>/dev/null) ||
    fail "DNS resolution failed"

addresses=$(printf '%s\n' "$dns" | awk '
    /^Name:/ {found=1}
    found && /^Address [0-9]+:/ &&
    $3 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ {
        print $3
    }
')

[ -n "$addresses" ] ||
    fail "No IPv4 address found"

for address in $addresses; do
    printf '%s\n' "$address" | awk -F. '
        NF != 4 {exit 1}
        {
            for (i=1; i<=4; i++)
                if ($i !~ /^[0-9]+$/ || $i > 255)
                    exit 1

            a=$1; b=$2; c=$3

            if (a==0 || a==10 || a==127 || a>=224)
                exit 1

            if (a==100 && b>=64 && b<=127)
                exit 1

            if (a==169 && b==254)
                exit 1

            if (a==172 && b>=16 && b<=31)
                exit 1

            if (a==192 && b==168)
                exit 1

            if (a==192 && b==0 && (c==0 || c==2))
                exit 1

            if (a==192 && b==88 && c==99)
                exit 1

            if (a==198 && (b==18 || b==19))
                exit 1

            if (a==198 && b==51 && c==100)
                exit 1

            if (a==203 && b==0 && c==113)
                exit 1
        }
    ' || fail "Non-public IPv4 address is not allowed"

    route=$(ip -4 route get "$address" 2>/dev/null) ||
        fail "Cannot verify destination route"

    case "$route" in
        local*|broadcast*|unreachable*|blackhole*|prohibit*)
            fail "Local or prohibited destination"
            ;;
    esac
done

address=$(printf '%s\n' "$addresses" | head -n 1)

normalized="https://$host${rest#"$authority"}"

jq -nc \
    --arg url "$normalized" \
    --arg host "$host" \
    --arg ip "$address" \
    '{url:$url,host:$host,ip:$ip}'
