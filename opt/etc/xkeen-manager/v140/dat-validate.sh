#!/bin/sh

set -eu
umask 077
export LC_ALL=C

DIR=/opt/etc/xkeen-manager/v140
file="${1:-}"

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

[ -f "$file" ] && [ ! -L "$file" ] ||
    fail "File not found"

size=$(wc -c < "$file")
size=$((size))

[ "$size" -gt 0 ] && [ "$size" -le 33554432 ] ||
    fail "Invalid file size"

kind=$(
    dd if="$file" bs=1 count=512 2>/dev/null |
        od -bv |
        awk -f "$DIR/dat-type.awk"
) || fail "Unknown DAT format"

case "$kind" in
    domain) filename=geosite_xkm_validation.dat ;;
    ip) filename=geoip_xkm_validation.dat ;;
    *) fail "Unknown DAT format" ;;
esac

work=$(mktemp -d "$DIR/validation.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

mkdir "$work/assets" "$work/configs"

cp "$file" "$work/assets/$filename"
candidate="$work/assets/$filename"

if [ "$kind" = ip ] && [ "$size" -gt 8388608 ]; then
    timeout 60 sh "$DIR/dat-categories-fast.sh" "$candidate" \
        > "$work/list" ||
        fail "Cannot read DAT categories"
else
    od -bv "$candidate" |
        awk -v expected="$size" -f "$DIR/dat-categories.awk" > "$work/raw" ||
        fail "Cannot read DAT categories"

    sed '$d' "$work/raw" > "$work/list"
fi

[ -s "$work/list" ] || fail "No categories found"

awk '
    !/^[!-~]+$/ { bad=1 }
    END { exit bad+0 }
' "$work/list" || fail "Invalid category code"

sort -u "$work/list" > "$work/categories"

count=$(wc -l < "$work/categories")

[ "$count" -gt 0 ] && [ "$count" -le 10000 ] ||
    fail "Invalid category count"

category=$(awk '
    /^[a-zA-Z0-9._!-]+$/ && length <= 128 {
        print
        exit
    }
' "$work/categories")

[ -n "$category" ] || fail "No supported categories"

ref="ext:$filename:$category"

jq -n --arg kind "$kind" --arg ref "$ref" '
    {
        outbounds:[{protocol:"freedom",tag:"direct"}],
        routing:{
            rules:[
                {type:"field",outboundTag:"direct"} +
                {($kind):[$ref]}
            ]
        }
    }
' > "$work/configs/test.json"

if ! XRAY_LOCATION_ASSET="$work/assets" \
    timeout 30 xray run -test -confdir "$work/configs" \
    > "$work/xray.log" 2>&1
then
    fail "Xray rejected database"
fi

sha=$(sha256sum "$candidate" | awk '{print $1}')

jq -Rn \
    --arg kind "$kind" \
    --arg sha256 "$sha" \
    --argjson size "$size" '
        [inputs] as $categories |
        {
            kind:$kind,
            size:$size,
            sha256:$sha256,
            categoryCount:($categories|length),
            categories:$categories
        }
    ' < "$work/categories"
