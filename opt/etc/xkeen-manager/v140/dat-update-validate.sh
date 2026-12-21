#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140

candidate="${1:-}"
state="${2:-}"
expected="${3:-}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

[ -f "$candidate" ] && [ -f "$state" ] ||
    fail 3 "Missing validation input"

work=$(mktemp -d "$DIR/update-validation.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

"$DIR/dat-validate.sh" "$candidate" \
    > "$work/validation.json" ||
    fail 3 "New database validation failed"

kind=$(jq -r '.kind' "$state")

jq -e --arg kind "$kind" --arg sha "$expected" '
    .kind == $kind and .sha256 == $sha
' "$work/validation.json" >/dev/null ||
    fail 3 "Database type or checksum mismatch"

required=$(jq -c '.requiredCategories' "$state")

missing=$(jq -c --argjson required "$required" '
    (.categories | map(ascii_downcase)) as $available |
    $required - $available
' "$work/validation.json")

if [ "$(printf '%s' "$missing" | jq 'length')" -gt 0 ]; then
    echo "Missing required categories: $missing" >&2
    fail 4 "New database is incompatible"
fi

if [ "$(printf '%s' "$required" | jq 'length')" -gt 0 ]; then
    mkdir -p "$work/assets" "$work/configs"

    cp "$candidate" "$work/assets/candidate.dat"

    jq -n \
        --arg kind "$kind" \
        --argjson required "$required" '
        ($required |
            map("ext:candidate.dat:" + .)
        ) as $refs |
        {
            log:{loglevel:"warning"},
            outbounds:[
                {tag:"direct",protocol:"freedom"}
            ],
            routing:{
                rules:[
                    (
                        {type:"field",outboundTag:"direct"} +
                        if $kind == "domain"
                        then {domain:$refs}
                        else {ip:$refs}
                        end
                    )
                ]
            }
        }
    ' > "$work/configs/test.json"

    XRAY_LOCATION_ASSET="$work/assets" \
        timeout 60 xray run -test -confdir "$work/configs" \
        > "$work/xray.log" 2>&1 ||
        fail 4 "Required categories failed Xray validation"
fi

cat "$work/validation.json"
