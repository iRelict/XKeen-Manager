#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager

ids=$(
    for file in /opt/etc/xray/04_outbounds_*.bak; do
        [ -f "$file" ] || continue

        name="${file##*/}"
        name="${name#04_outbounds_}"
        name="${name%.bak}"

        case "$name" in
            before_*) continue ;;
        esac

        printf '%s\n' "$name"
    done | jq -Rn '[inputs]'
)

meta=$(mktemp "$DIR/.meta.XXXXXX") || exit 1

results=$(mktemp "$DIR/.results.XXXXXX") || {
    rm -f "$meta"
    exit 1
}

trap 'rm -f "$meta" "$results"' EXIT

jq --argjson ids "$ids" '
    .profiles |= with_entries(
        select(.key as $k | ($ids | index($k)) != null)
    ) |
    .order |= map(
        select(. as $k | ($ids | index($k)) != null)
    )
' "$DIR/meta.json" > "$meta" || exit 1

jq --argjson ids "$ids" '
    with_entries(
        select(.key as $k | ($ids | index($k)) != null)
    )
' "$DIR/results.json" > "$results" || exit 1

mv -f "$meta" "$DIR/meta.json" &&
mv -f "$results" "$DIR/results.json"
