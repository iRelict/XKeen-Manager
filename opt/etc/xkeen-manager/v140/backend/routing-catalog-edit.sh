#!/bin/sh

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140/backend
CAT="$DIR/routing-catalog.json"
ASSIGNMENT_DIR="$DIR"
. "$DIR/routing-assignment-state.sh"
PROFILES=/opt/etc/xkeen-manager/routing-profiles.json
LIVE=/opt/etc/xray/configs/05_routing.json

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

action="${1:-}"
ref="${2:-}"
name="${3:-}"
description="${4:-}"

case "$action" in
    edit|remove|remove-linked|check-remove) ;;
    *) fail 3 "Invalid action" ;;
esac

[ -n "$ref" ] || fail 3 "Missing category reference"

exec 9>/opt/var/run/xkeen-manager.flock
flock -n 9 || fail 4 "Another operation is running"

jq -e 'type == "array"' "$CAT" >/dev/null ||
    fail 5 "Cannot read category catalog"

jq -e --arg ref "$ref" '
    any(.[]; .ref == $ref)
' "$CAT" >/dev/null ||
    fail 2 "Category is not in the editable catalog"

if [ "$action" = edit ]; then

    jq -ne --arg name "$name" --arg desc "$description" '
        ($name | length) >= 1 and
        ($name | length) <= 100 and
        ($desc | length) <= 300 and
        ($name | explode | any(.[]; . > 32 and . != 127)) and
        ($name | explode | all(.[]; . >= 32 and . != 127)) and
        ($desc | explode | all(.[]; . >= 32 and . != 127))
    ' >/dev/null || fail 3 "Invalid name or description"

else

    protected=$(jq -nr -L "$DIR" --arg ref "$ref" 'include "routing-ad-defaults"; $ref | protected_ad_category') ||
        fail 5 "Cannot verify advertising category protection"
    [ "$protected" = false ] || fail 2 "Default advertising category is protected"

    active=$(jq -r --arg ref "$ref" '
        [.routing.rules[] |
            ((.domain // []) + (.ip // []))[] |
            select(ascii_downcase == ($ref | ascii_downcase))
        ] | length
    ' "$LIVE") || fail 5 "Cannot read live routing"

    [ "$active" = 0 ] ||
        fail 4 "Category is used in active routing"

    snapshot=$(jq -Sc . "$LIVE") || fail 5 "Cannot read live routing"
    assignments=$(read_assignments "$snapshot") || fail 5 "Cannot read category assignments"
    assigned=$(printf '%s\n' "$assignments" |
        jq -c -L "$DIR" --arg ref "$ref" '
            include "routing-assignments";
            any(.assignments | assignment_refs[];
                ascii_downcase == ($ref | ascii_downcase))
        ') || fail 5 "Cannot read category assignments"
    [ "$assigned" = false ] || fail 4 "Category is assigned in routing"

    used=$(jq -c --arg ref "$ref" '
        if (.profiles | type) != "array" then
            error("Invalid profiles database")
        elif any(.profiles[]; (.enabled | type) != "array") then
            error("Invalid profile")
        else
            [.profiles[] |
                select(any((.enabled[]?, .assignments.vpn[]?,
                            .assignments.direct[]?, .assignments.block[]?, .assignments.ads[]?);
                    ascii_downcase == ($ref | ascii_downcase)
                ))
            ] | map({id,name})
        end
    ' "$PROFILES") || fail 5 "Cannot read saved profiles"

    if [ "$action" = remove-linked ]; then
        printf '%s' "$used" | jq -e --argjson expected "${5:-[]}" '
            length > 0 and (sort_by(.id) == ($expected | sort_by(.id)))
        ' >/dev/null || fail 4 "Profile list changed"
    else
        [ "$used" = '[]' ] || fail 4 "Category is used in saved profiles"
    fi

    if [ "$action" = check-remove ]; then
        echo "Category can be removed"
        exit 0
    fi
fi

tmp=$(mktemp "$DIR/catalog-edit.XXXXXX")
next=''
previous=''
trap 'rm -f "$tmp" "$next" "$previous"' EXIT
trap 'exit 1' HUP INT TERM

if [ "$action" = edit ]; then
    jq --arg ref "$ref" \
       --arg name "$name" \
       --arg description "$description" '
        map(
            if .ref == $ref then
                .name = $name |
                .description = $description
            else .
            end
        )
    ' "$CAT" > "$tmp"
else
    jq --arg ref "$ref" '
        map(select(.ref != $ref))
    ' "$CAT" > "$tmp"
fi

jq -e 'type == "array"' "$tmp" >/dev/null

if [ "$action" = remove-linked ]; then
    # Stage both files under the Manager lock. Detach first so a crash cannot
    # leave a saved profile pointing at a missing catalog entry.
    next=$(mktemp "${PROFILES%/*}/.profiles-next.XXXXXX")
    previous=$(mktemp "${PROFILES%/*}/.profiles-before.XXXXXX")
    cp -p "$PROFILES" "$previous"
    jq -e --arg ref "$ref" '
        def drop_ref: map(select(ascii_downcase != ($ref | ascii_downcase)));
        .profiles |= map(
            .enabled |= drop_ref |
            if .assignments == null then . else
                reduce ["vpn","direct","block","ads"][] as $key (.;
                    if .assignments[$key] == null then .
                    else .assignments[$key] |= drop_ref end)
            end
        )
    ' "$PROFILES" > "$next" || fail 5 "Cannot update saved profiles"
    trap '' HUP INT TERM
    mv "$next" "$PROFILES"
    if ! mv "$tmp" "$CAT"; then
        saved=$previous
        previous=''
        mv "$saved" "$PROFILES" || fail 5 "Cannot restore saved profiles"
        fail 5 "Cannot update category catalog"
    fi
else
    mv "$tmp" "$CAT"
fi

echo "Catalog updated"
