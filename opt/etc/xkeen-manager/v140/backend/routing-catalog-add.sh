#!/bin/sh

set -eu
set -f

export PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager/v140/backend
DAT=/opt/etc/xray/dat
CONF=/opt/etc/xray/configs

DB="$DIR/routing-catalog.json"

file=${1:-}
category=${2:-}
name=${3:-}
description=${4:-}

fail() {
    echo "$1" >&2
    exit 1
}

case "$file" in
    ''|*[!a-zA-Z0-9._-]*) fail "Invalid filename" ;;
esac

case "$category" in
    ''|*[!a-zA-Z0-9._!-]*) fail "Invalid category" ;;
esac

case "$file" in
    geosite_*.dat) kind=domain ;;
    geoip_*.dat) kind=ip ;;
    *) fail "Unknown database type" ;;
esac

[ -f "$DAT/$file" ] && [ ! -L "$DAT/$file" ] ||
    fail "Database not found"

[ "${#category}" -le 128 ] ||
    fail "Category name too long"

jq -en --arg name "$name" --arg description "$description" '
    ($name | length) > 0 and
    ($name | length) <= 100 and
    ($description | length) <= 300 and
    all(($name + $description) | explode[]; . >= 32 and . != 127)
' >/dev/null || fail "Invalid name or description"

category=$(printf '%s' "$category" | tr 'A-Z' 'a-z')
ref="ext:$file:$category"

exec 9>/opt/var/run/xkeen-manager.flock

flock -n 9 || fail "Another operation is running"

catalog=$(jq -ce 'select(type == "array")' "$DB")

effective=$(jq -ce --argjson catalog "$catalog" \
    -f "$DIR/routing-catalog.jq" \
    "$DIR/routing-original.json")

refs=$(printf '%s' "$effective" | jq -r '
    .routing.rules[] |
    ((.domain // []) + (.ip // []))[] |
    select(startswith("ext:"))
')

target=$(readlink -f "$DAT/$file")

for existing in $refs; do
    rest=${existing#ext:}
    oldfile=${rest%%:*}

    oldcategory=$(printf '%s' "${rest#*:}" | tr 'A-Z' 'a-z')
    oldtarget=$(readlink -f "$DAT/$oldfile" 2>/dev/null || :)

    if [ "$oldtarget" = "$target" ] &&
       [ "$oldcategory" = "$category" ]; then
        fail "Category already registered"
    fi
done

new=$(printf '%s' "$catalog" | jq -ce \
    --arg kind "$kind" \
    --arg ref "$ref" \
    --arg name "$name" \
    --arg description "$description" '
        . + [{
            kind:$kind,
            ref:$ref,
            name:$name,
            description:$description
        }]
    ')

tmp=$(mktemp -d /opt/tmp/xkm-category.XXXXXX)
candidate=''

trap 'rm -rf "$tmp"; [ -z "$candidate" ] || rm -f "$candidate"' EXIT

candidate=$(mktemp "$DIR/.catalog.XXXXXX")

printf '%s\n' "$new" > "$candidate"

. "$DIR/xray-config-snapshot.sh"
original="$tmp/.original-routing"
copy_xray_config_snapshot "$CONF" "$tmp" 05_routing.json "$original"

jq --argjson catalog "$new" \
    -f "$DIR/routing-catalog.jq" \
    "$DIR/routing-original.json" \
    > "$tmp/05_routing.json"

XRAY_LOCATION_ASSET="$DAT" \
    timeout 60 xray run -test -confdir "$tmp" ||
    fail "Category validation failed"

xray_config_snapshot_matches "$CONF" "$tmp" 05_routing.json "$original" ||
    fail "Xray configuration changed"

mv -f "$candidate" "$DB"
candidate=''

echo "Category registered: $ref"
