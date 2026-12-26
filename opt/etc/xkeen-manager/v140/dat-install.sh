#!/bin/sh

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
DAT=/opt/etc/xray/dat
META="$DIR/source-metadata"
CACHE="$DIR/category-cache"
LOCK=/opt/var/run/xkeen-manager.flock

file="${1:-}"
slug="${2:-}"
description="${3:-}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

repository_id="${4:-}"
expected_sha="${5:-}"
expected_kind=""
provenance='{"source":"local"}'

if [ "$repository_id" = "@url" ]; then
    source_url="${6:-}"
    checksum_verified="${7:-false}"

    case "$source_url" in
        https://*) ;;
        *) fail 3 "Invalid source URL" ;;
    esac

    case "$checksum_verified" in
        true|false) ;;
        *) fail 3 "Invalid checksum verification status" ;;
    esac

    printf '%s\n' "$expected_sha" |
        grep -Eq '^[0-9a-f]{64}$' ||
        fail 3 "Invalid download checksum"

    provenance=$(jq -nc \
        --arg url "$source_url" \
        --argjson verified "$checksum_verified" \
        '{
            source:"url",
            url:$url,
            checksumVerified:$verified
        }')

elif [ -n "$repository_id" ]; then
    repository=$(jq -ce --arg id "$repository_id" '
        [.[] | select(.id == $id)] |
        if length == 1 then .[0]
        else error("Unknown repository")
        end
    ' "$DIR/dat-repositories.json") ||
        fail 3 "Invalid repository"

    [ "$slug" = "$(printf '%s' "$repository" | jq -r '.slug')" ] ||
        fail 3 "Invalid repository source name"

    printf '%s\n' "$expected_sha" |
        grep -Eq '^[0-9a-f]{64}$' ||
        fail 3 "Invalid repository checksum"

    expected_kind=$(printf '%s' "$repository" | jq -r '.kind')

    provenance=$(printf '%s' "$repository" | jq -c '{
        source:"repository",
        repositoryId:.id,
        repository,
        url,
        checksumUrl
    }')
elif [ -n "$expected_sha" ]; then
    fail 3 "Unexpected repository checksum"
fi

[ -f "$file" ] && [ ! -L "$file" ] ||
    fail 3 "Invalid input file"

case "$slug" in
    ''|*[!a-z0-9_-]*)
        fail 3 "Invalid source name"
        ;;
esac

case "$slug" in
    [a-z0-9]*) ;;
    *) fail 3 "Invalid source name" ;;
esac

[ "${#slug}" -le 48 ] ||
    fail 3 "Source name too long"

jq -ne --arg text "$description" '
    ($text | length) <= 300 and
    ($text | explode | all(.[]; . >= 32 and . != 127))
' >/dev/null || fail 3 "Invalid description"

size=$(wc -c < "$file")

[ "$size" -gt 0 ] && [ "$size" -le 33554432 ] ||
    fail 3 "Invalid file size"

mkdir -p "$META" "$CACHE"

exec 8>"$DIR/dat-import.lock"
flock -n 8 || fail 4 "Another import is running"

work=$(mktemp -d "$DAT/.xkm-import.XXXXXX")
catalog_stage=
trap 'rm -rf "$work"; if [ -n "$catalog_stage" ]; then rm -f "$catalog_stage"; fi' EXIT
trap 'exit 1' HUP INT TERM

cp "$file" "$work/database.dat"

"$DIR/dat-validate.sh" "$work/database.dat" \
    > "$work/validation.json" ||
    fail 3 "Database validation failed"

kind=$(jq -r '.kind' "$work/validation.json")

if [ -n "$repository_id" ]; then
    [ -z "$expected_kind" ] || [ "$kind" = "$expected_kind" ] ||
        fail 3 "Repository database type mismatch"

    actual_sha=$(jq -r '.sha256' "$work/validation.json")

    [ "$actual_sha" = "$expected_sha" ] ||
        fail 3 "Repository checksum mismatch"
fi


case "$kind" in
    domain) filename="geosite_xkm_$slug.dat" ;;
    ip) filename="geoip_xkm_$slug.dat" ;;
    *) fail 3 "Unknown database type" ;;
esac

dest="$DAT/$filename"
meta="$META/$filename.json"

jq --argjson provenance "$provenance" --arg file "$filename" \
   --arg description "$description" \
   --argjson installedAt "$(date +%s)" '
    {
        file:$file,
        kind,
        description:$description,
        size,
        sha256,
        categoryCount,
        installedAt:$installedAt,
        source:"local"
    } + $provenance
' "$work/validation.json" > "$work/metadata.json"

exec 9>"$LOCK"
flock -n 9 || fail 4 "Another operation is running"

if [ -e "$dest" ] || [ -L "$dest" ]; then
    fail 4 "Source already exists"
fi

backend=$DIR/backend
if { [ "$repository_id" = v2fly-geosite ] || [ "$repository_id" = loyalsoldier-geosite ]; } &&
   jq -e -L "$backend" --arg file "$filename" 'include "routing-ad-defaults";
       (.categories | map(ascii_downcase)) as $codes |
       all((if loyal_geosite($file) then ad_codes_for($file) else ad_core_codes end)[]; . as $code | $codes | index($code) != null)' \
       "$work/validation.json" >/dev/null
then
    catalog=$backend/routing-catalog.json
    original=$backend/routing-original.json
    catalog_stage=$(mktemp "$backend/.xkm-ad-catalog.XXXXXX")
    jq -ce -L "$backend" --arg file "$filename" --slurpfile base "$original" --slurpfile db "$work/validation.json" '
        include "routing-ad-defaults"; add_ad_defaults($file; $base[0]; $db[0].categories | map(ascii_downcase))
    ' "$catalog" > "$catalog_stage" || fail 5 "Cannot register default ad categories"
    jq -e --argjson catalog "$(cat "$catalog_stage")" \
        -f "$backend/routing-catalog.jq" "$original" >/dev/null ||
        fail 5 "Cannot register default ad categories"
fi

chmod 644 "$work/database.dat"

mv "$work/metadata.json" "$meta"

if ! ln "$work/database.dat" "$dest"; then
    rm -f "$meta"
    fail 5 "Cannot install database"
fi

if [ -n "$catalog_stage" ] && ! mv -f "$catalog_stage" "$catalog"; then
    rm -f "$dest" "$meta"
    fail 5 "Cannot register default ad categories"
fi
catalog_stage=

# Prepopulate category cache.
if key=$(ls -lni "$dest" | awk 'NR==1 {print $1 ":" $6}') &&
   modified=$(date -r "$dest" +%s)
then
    {
        printf '%s:%s\n' "$key" "$modified"
        jq -r '.categories[]' "$work/validation.json"
    } > "$work/cache.txt" &&

    mv "$work/cache.txt" "$CACHE/$filename.txt" || :
fi

jq . "$meta"
