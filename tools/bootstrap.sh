#!/bin/sh
# Rendered by build_release.py. Both inputs are pinned by the release command.
set -eu
umask 077
export PATH="/opt/sbin:/opt/bin:$PATH"
archive='@ARCHIVE@'
digest='@SHA256@'
url='@URL@'
dir=$(mktemp -d /opt/tmp/xkm-package.XXXXXX)
trap 'rm -rf "$dir"' EXIT
trap 'exit 1' HUP TERM INT
cd "$dir"
if command -v curl >/dev/null; then
    curl -q --proto '=https' --proto-redir '=https' -fsSL --connect-timeout 15 --max-time 240 -o "$archive" "$url"
else
    wget -O "$archive" "$url"
fi
printf '%s  %s\n' "$digest" "$archive" | sha256sum -c - || exit 1
mkdir package
tar -xzf "$archive" -C package
if [ "${1:-}" = uninstall ]; then
    shift
    sh package/uninstall.sh --auto "$@"
else
    sh package/install.sh auto "$@"
fi
