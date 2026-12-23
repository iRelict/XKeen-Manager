#!/bin/sh
set -eu
umask 077

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

[ "$#" -eq 0 ] || fail 'Usage: sh uninstall.sh'
package=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
prefix=$(CDPATH= cd -P -- "${XKM_OPT_DIR:-/opt}" && pwd -P) || fail 'Opt directory is missing'
export PATH="$prefix/sbin:$prefix/bin:$PATH"
manifest=$package/install.manifest
[ -s "$manifest" ] || fail 'Package manifest is missing'
command -v flock >/dev/null || fail 'Missing dependency: flock'

manager=etc/xkeen-manager
web=share/www/xkeen-manager
[ -d "$prefix/$manager" ] || [ -d "$prefix/$web" ] || {
    printf '%s\n' 'No manager installation found.'
    exit 0
}

mkdir -p "$prefix/var/run" "$prefix/var/backups"
exec 9>>"$prefix/var/run/xkeen-manager.flock"
exec 8>>"$prefix/var/run/xkeen-manager-probe.flock"
exec 7>>"$prefix/var/run/xkeen-manager-autocheck.flock"
exec 3>>"$prefix/var/run/xkeen-manager-failover.flock"
flock -n 9 && flock -n 8 && flock -n 7 && flock -n 3 || fail 'Another manager operation is running'
if [ -d "$prefix/$manager/v140" ]; then
    exec 6>>"$prefix/$manager/v140/dat-import.lock"
    exec 5>>"$prefix/$manager/v140/repository-download.lock"
    exec 4>>"$prefix/$manager/v140/user-lists.lock"
    flock -n 6 && flock -n 5 && flock -n 4 || fail 'Another manager operation is running'
fi

backup=$(mktemp -d "$prefix/var/backups/xkm-uninstall.XXXXXX")
files=$backup/files
finished=no
cleanup() {
    status=$?
    rollback_failed=no
    trap - EXIT
    trap '' HUP INT TERM
    if [ "$finished" = no ]; then
        while IFS= read -r path; do
            [ -f "$backup/$path" ] || continue
            target=$prefix/$path
            if [ -e "$target" ] || [ -L "$target" ] || ! mv -f "$backup/$path" "$target"; then
                rollback_failed=yes
            fi
        done < "$files"
        if [ "$rollback_failed" = yes ]; then
            status=2
            printf 'Rollback incomplete. Files retained in %s\n' "$backup" >&2
        else
            rm -rf "$backup" || :
        fi
    fi
    exit "$status"
}
: > "$files"
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

while read -r mode path; do
    case "$mode" in 644|755) ;; *) fail "Invalid file mode: $mode" ;; esac
    case "$path" in
        ''|*[!a-zA-Z0-9_./-]*|*/) fail "Invalid package path: $path" ;;
    esac
    [ -f "$package/opt/$path" ] || fail "Package file missing: $path"
    case "/$path/" in */../*|*/./*|*//*) fail "Invalid package path: $path" ;; esac
    case "$path" in
        # Leave Xray's outbound available, including for rules in JSONC, YAML or TOML.
        etc/xray/configs/99_xkm-category-tail.json) continue ;;
        "$manager/"*|"$web/"*) ;;
        *) fail "Unexpected package path: $path" ;;
    esac
    target=$prefix/$path
    [ -e "$target" ] || [ -L "$target" ] || continue
    [ -f "$target" ] && [ ! -L "$target" ] || fail "Not a regular manager file: $path"
    parent=$(CDPATH= cd -P -- "${target%/*}" && pwd -P)
    [ "$parent" = "${target%/*}" ] || fail "Manager path traverses a symlink: $path"
    printf '%s\n' "$path" >> "$files"
done < "$manifest"

if [ ! -s "$files" ]; then
    printf '%s\n' 'No manager program files found.'
    exit 0
fi

while IFS= read -r path; do
    mkdir -p "$backup/${path%/*}"
    mv -f "$prefix/$path" "$backup/$path" || fail "Failed to remove manager file: $path"
done < "$files"

finished=yes
printf 'Manager program files archived in %s\n' "$backup"
printf '%s\n' 'User state and Xray configuration retained. XKeen was not restarted.'
