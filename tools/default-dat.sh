#!/bin/sh
# Only write to a fresh staging path. install.sh publishes after validation.
set -eu
dir=$(CDPATH= cd -- "$(dirname "$0")/../defaults" && pwd)
name=$1
target=$2
[ ! -e "$target" ] && [ ! -L "$target" ] || exit 1
while read -r file digest url; do
    [ "$file" = "$name" ] || continue
    case "$url" in https://github.com/*/releases/download/*) ;; *) exit 1 ;; esac
    if [ -f "$dir/$file" ]; then
        cp "$dir/$file" "$target"
    else
        echo "Downloading $name..." >&2
        curl -q --proto '=https' --proto-redir '=https' -fsSL --connect-timeout 15 --max-time 240 --retry 2 -o "$target" "$url" </dev/null
    fi
    actual=$(sha256sum "$target")
    [ "${actual%% *}" = "$digest" ] || { echo "SHA-256 mismatch: $name" >&2; exit 1; }
    exit 0
done < "$dir/sources.txt"
exit 1
