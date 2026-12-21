#!/bin/sh

export PATH=/opt/bin:/opt/sbin:/usr/bin:/usr/sbin:/bin:/sbin

set -eu
umask 077

DIR=/opt/etc/xkeen-manager/v140
DAT=/opt/etc/xray/dat
META="$DIR/source-metadata"
CACHE="$DIR/category-cache"
BACKUPS="$DIR/source-backups"

file="${1:-}"
candidate="${2:-}"
expected="${3:-}"
verified="${4:-false}"

fail() {
    printf '%s\n' "$2" >&2
    exit "$1"
}

[ -f "$candidate" ] && [ ! -L "$candidate" ] ||
    fail 3 "Invalid candidate file"

case "$verified" in
    true|false) ;;
    *) fail 3 "Invalid checksum verification status" ;;
esac

printf '%s\n' "$expected" |
    grep -Eq '^[0-9a-f]{64}$' ||
    fail 3 "Invalid candidate checksum"

exec 8>"$DIR/dat-import.lock"
flock -n 8 || fail 4 "Another import is running"

exec 9>/opt/var/run/xkeen-manager.flock
flock -n 9 || fail 4 "Another operation is running"

state=$("$DIR/dat-update-check.sh" "$file") ||
    fail 4 "Source cannot be updated"

printf '%s' "$state" | jq -e '.canUpdate' >/dev/null ||
    fail 4 "Source is used in active configuration"

dest="$DAT/$file"
meta="$META/$file.json"

work=$(mktemp -d "$DAT/.xkm-update.XXXXXX")

phase=prepare

cleanup() {
    rc=$?
    trap - EXIT

    if [ "$phase" = replacing ]; then
        echo "Restoring previous database version..." >&2

        mv -f "$work/previous.dat" "$dest" ||
            echo "Database rollback failed; backup preserved" >&2

        mv -f "$work/previous.json" "$meta" ||
            echo "Metadata rollback failed; backup preserved" >&2
    fi

    rm -rf "$work"
    exit "$rc"
}

trap cleanup EXIT
trap 'exit 1' HUP INT TERM

cp "$candidate" "$work/database.dat"

actual=$(sha256sum "$work/database.dat" | awk '{print $1}')

[ "$actual" = "$expected" ] ||
    fail 3 "Candidate checksum mismatch"

current=$(printf '%s' "$state" | jq -r '.sha256')

base="${5:-}"
if [ -n "$base" ] && [ "$base" != "$current" ]; then
    fail 4 "Source changed during download"
fi

if [ "$current" = "$actual" ]; then
    jq -nc --arg file "$file" --arg sha256 "$actual" '
        {status:"unchanged",file:$file,sha256:$sha256}
    '
    exit 0
fi

if jq -e '
    .source == "repository" or .checksumVerified == true
' "$meta" >/dev/null
then
    [ "$verified" = true ] ||
        fail 3 "Verified checksum required for update"
fi

printf '%s\n' "$state" > "$work/state.json"

"$DIR/dat-update-validate.sh" \
    "$work/database.dat" \
    "$work/state.json" \
    "$actual" > "$work/validation.json" ||
    fail 4 "New database is incompatible"

jq \
    --slurpfile validation "$work/validation.json" \
    --argjson updatedAt "$(date +%s)" \
    --argjson verified "$verified" '
    . + {
        size:$validation[0].size,
        sha256:$validation[0].sha256,
        categoryCount:$validation[0].categoryCount,
        updatedAt:$updatedAt,
        checksumVerified:$verified
    }
' "$meta" > "$work/metadata.json"

mkdir -p "$CACHE" "$BACKUPS/$file"

exec 6>"$CACHE/$file.lock"
flock -n 6 || fail 4 "Source is being read"

backup=$(mktemp -d "$BACKUPS/$file/version.XXXXXX")

cp -p "$dest" "$backup/database.dat"
cp -p "$meta" "$backup/metadata.json"

ln "$dest" "$work/previous.dat"
cp -p "$meta" "$work/previous.json"

chmod 644 "$work/database.dat"

phase=replacing

mv -f "$work/database.dat" "$dest"
mv -f "$work/metadata.json" "$meta"

phase=complete

rm -f "$CACHE/$file.txt" || :

jq --arg backup "$(basename "$backup")" '
    . + {status:"updated",backup:$backup}
' "$meta"
