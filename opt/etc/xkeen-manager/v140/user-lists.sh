#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
STORE="$DIR/user-lists.json"
VALIDATOR="$DIR/backend/routing-custom-validate.jq"

action="${1:-}"
request="${2:-}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

[ -f "$STORE" ] && [ ! -L "$STORE" ] ||
    fail 5 "User list storage unavailable"

jq -e 'type == "array"' "$STORE" >/dev/null ||
    fail 5 "Invalid user list storage"

if [ "$action" = get ]; then
    jq '{lists:.}' "$STORE"
    exit 0
fi

case "$action" in
    save|delete) ;;
    *) fail 3 "Invalid action" ;;
esac

[ -f "$request" ] ||
    fail 3 "Missing request"

exec 8>"$DIR/user-lists.lock"
flock -n 8 || fail 4 "User list operation is running"

work=$(mktemp -d "$DIR/user-lists.XXXXXX")

trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

id=$(jq -er '
    (.id // "") |
    select(type == "string") |
    select(all(explode[]; . >= 33 and . <= 126))
' "$request") ||
    fail 3 "Invalid list identifier"

case "$id" in
    *[!a-zA-Z0-9._-]*)
        fail 3 "Invalid list identifier"
        ;;
esac

existing=$(jq -c --arg id "$id" '
    [.[] | select(.id == $id)] | .[0] // null
' "$STORE")

if [ "$action" = delete ]; then
    [ "$existing" != null ] ||
        fail 2 "List not found"

    jq --arg id "$id" '
        map(select(.id != $id))
    ' "$STORE" > "$work/store.json"

    mv "$work/store.json" "$STORE"

    jq -nc --arg id "$id" '{deleted:$id}'
    exit 0
fi

jq -e '
    type == "object" and

    (.name |
        type == "string" and
        length >= 1 and length <= 80 and
        (explode | all(.[]; . >= 32 and . != 127))
    ) and

    (.description |
        type == "string" and
        length <= 300 and
        (explode | all(.[]; . >= 32 and . != 127))
    ) and

    (.kind == "domain" or .kind == "ip") and

    (.entries |
        type == "array" and
        length >= 1 and length <= 200
    )
' "$request" >/dev/null ||
    fail 3 "Invalid list parameters"

if [ -n "$id" ] && [ "$existing" = null ]; then
    fail 2 "List not found"
fi

kind=$(jq -r '.kind' "$request")

jq '
    {
        vpnDomains:
            (if .kind == "domain" then .entries else [] end),
        directDomains:[],
        vpnIPs:
            (if .kind == "ip" then .entries else [] end),
        directIPs:[]
    }
' "$request" > "$work/custom.json"

jq -e -f "$VALIDATOR" "$work/custom.json" \
    > "$work/validated.json" ||
    fail 3 "Invalid list entries"

case "$kind" in
    domain)
        entries=$(jq -c '.vpnDomains' "$work/validated.json")
        ;;

    ip)
        entries=$(jq -c '.vpnIPs' "$work/validated.json")

        mkdir -p "$work/configs"

        jq -n --argjson ips "$entries" '{
            log:{loglevel:"warning"},
            outbounds:[
                {tag:"direct",protocol:"freedom"}
            ],
            routing:{
                rules:[
                    {
                        type:"field",
                        outboundTag:"direct",
                        ip:$ips
                    }
                ]
            }
        }' > "$work/configs/test.json"

        timeout 30 xray run -test -confdir "$work/configs" \
            > "$work/xray.log" 2>&1 ||
            fail 3 "Invalid IP address or CIDR"
        ;;
esac

now=$(date +%s)

if [ -z "$id" ]; then
    [ "$(jq 'length' "$STORE")" -lt 100 ] ||
        fail 3 "List limit exceeded"

    id="list-$(basename "$work")"
    created="$now"
else
    created=$(printf '%s' "$existing" | jq -r '.createdAt')
fi

name=$(jq -r '.name' "$request")

jq -e --arg id "$id" --arg name "$name" '
    all(.[]; .id == $id or
        (.name | ascii_downcase) != ($name | ascii_downcase))
' "$STORE" >/dev/null ||
    fail 4 "List name already exists"

item=$(jq -c \
    --arg id "$id" \
    --argjson entries "$entries" \
    --argjson createdAt "$created" \
    --argjson updatedAt "$now" '
    {
        id:$id,
        name,
        description,
        kind,
        entries:$entries,
        createdAt:$createdAt,
        updatedAt:$updatedAt
    }
' "$request")

jq --arg id "$id" --argjson item "$item" '
    map(select(.id != $id)) + [$item]
' "$STORE" > "$work/store.json"

mv "$work/store.json" "$STORE"

printf '%s\n' "$item"
