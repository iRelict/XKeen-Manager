#!/bin/sh
set -eu
umask 077

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

usage() {
    fail 'Usage: sh install.sh install [ROUTING_ORIGINAL.json] | sh install.sh update | sh install.sh https [check|renew|close-http|rollback]'
}

action=${1:-}
case "$action" in
    install) [ "$#" -le 2 ] || usage ;;
    update) [ "$#" -eq 1 ] || usage ;;
    https)
        shift
        exec sh "$(dirname "$0")/tools/https.sh" "$@"
        ;;
    *) usage ;;
esac

package=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
prefix=$(CDPATH= cd -- "${XKM_OPT_DIR:-/opt}" && pwd) || fail 'Opt directory is missing'
export PATH="$prefix/sbin:$prefix/bin:$PATH"
manager=etc/xkeen-manager
backend=$manager/v140/backend
web=share/www/xkeen-manager
conf=$prefix/etc/xray/configs
assets=$prefix/etc/xray/dat
tail=99_xkm-category-tail.json
live=$conf/05_routing.json

for command in jq flock; do
    command -v "$command" >/dev/null || fail "Missing dependency: $command"
done
[ -x "$prefix/sbin/xkeen" ] && [ -x "$prefix/sbin/xray" ] &&
    [ -d "$assets" ] && [ -f "$live" ] || fail 'An existing XKeen/Xray installation is required'

mkdir -p "$prefix/tmp" "$prefix/var/run" "$prefix/var/log"
exec 9>>"$prefix/var/run/xkeen-manager.flock"
exec 7>>"$prefix/var/run/xkeen-manager-failover.flock"
flock -n 9 && flock -n 7 || fail 'Another manager operation is running'

work=$(mktemp -d "$prefix/tmp/xkm-install.XXXXXX")
pending=''
committed=no

# Copy to a temporary file next to the destination for a same-filesystem rename.
publish() {
    pending=$(mktemp "${2%/*}/.xkm-install.XXXXXX") || return 1
    if [ "$3" = preserve ]; then
        cp -p "$1" "$pending" || return 1
    else
        cp "$1" "$pending" && chmod "$3" "$pending" || return 1
    fi
    mv -f "$pending" "$2" || return 1
    pending=''
}

cleanup() {
    status=$?
    rollback_failed=no
    trap - EXIT
    trap '' HUP INT TERM
    [ -z "$pending" ] || rm -f "$pending"
    if [ "$committed" = no ] && [ -s "$work/started" ]; then
        while IFS= read -r path; do
            if [ -f "$work/backup/$path" ]; then
                publish "$work/backup/$path" "$prefix/$path" preserve || rollback_failed=yes
            else
                rm -f "$prefix/$path" || rollback_failed=yes
            fi
        done < "$work/started"
    fi
    if [ "$rollback_failed" = yes ]; then
        status=2
        printf 'Rollback incomplete. Backups: %s\n' "$work/backup" >&2
    else
        rm -rf "$work"
    fi
    exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

manifest=$package/install.manifest
original=$backend/routing-original.json
legacy_original=$manager/routing-original.json
catalog=$backend/routing-catalog.json
[ -s "$manifest" ] || fail 'Package manifest is missing'
cp "$manifest" "$work/files"
mkdir "$work/configs"

if [ "$action" = install ]; then
    for path in "$web/index.html" "$original" "$legacy_original" "$catalog"; do
        [ ! -e "$prefix/$path" ] && [ ! -L "$prefix/$path" ] ||
            fail 'Existing manager detected. Use update.'
    done
    template=${2-$live}
    [ -f "$template" ] || fail 'A compatible routing template is required'
    printf '[]\n' > "$work/catalog.json"
    printf '600 %s\n' "$original" "$legacy_original" "$catalog" >> "$work/files"
else
    [ -f "$prefix/$catalog" ] ||
        fail 'Existing manager routing catalog is required for update'
    template=$prefix/$original
    if [ ! -f "$template" ]; then
        template=$prefix/$legacy_original
    fi
    [ -f "$template" ] || fail 'Existing routing template is missing'
    cp "$prefix/$catalog" "$work/catalog.json"
    for path in "$original" "$legacy_original"; do
        if [ ! -e "$prefix/$path" ] && [ ! -L "$prefix/$path" ]; then
            printf '600 %s\n' "$path" >> "$work/files"
        fi
    done
fi

# Migrate the previous one-line SMTP device binding only if the user has no saved choice.
notify=$prefix/$manager/failover-notify.sh
notifications=$manager/failover-notifications.json
if [ "$action" = update ] && [ -f "$notify" ] && [ -f "$prefix/$notifications" ]; then
    device=$(sed -n "s/.*--proto '=smtp,smtps' --interface 'if!\\([A-Za-z0-9_-][A-Za-z0-9_.-]*\\)' --ssl-reqd.*/\\1/p" "$notify")
    if [ -n "$device" ]; then
        [ "${#device}" -le 15 ] || fail 'Invalid legacy SMTP device'
        jq -ces --arg device "$device" '
            select(length == 1) | .[0] | select(.smtp | type == "object") |
            if .smtp | has("interface") then . else .smtp.interface = $device end
        ' "$prefix/$notifications" > "$work/notifications.json" 2>/dev/null || fail 'Cannot migrate SMTP interface'
        if ! jq -e '.smtp | has("interface")' "$prefix/$notifications" >/dev/null; then
            printf '600 %s\n' "$notifications" >> "$work/files"
        fi
    fi
fi

for state in meta.json results.json routing-profiles.json v140/user-lists.json; do
    path=$manager/$state
    if [ ! -e "$prefix/$path" ] && [ ! -L "$prefix/$path" ]; then
        case "$state" in
            meta.json) printf '{"profiles":{},"order":[]}\n' ;;
            routing-profiles.json) printf '{"profiles":[]}\n' ;;
            results.json) printf '{}\n' ;;
            v140/user-lists.json) printf '[]\n' ;;
        esac > "$work/${state##*/}"
        printf '600 %s\n' "$path" >> "$work/files"
    fi
done

jq -ce . "$template" > "$work/original.json" || fail 'Invalid routing template JSON'
if [ "$action" = install ] && [ "$#" -eq 1 ]; then
    jq -e 'all(.routing.rules[]; ((.ruleTag // "") | startswith("xkm-") | not))' \
        "$work/original.json" >/dev/null ||
        fail 'Cannot use current routing as a clean template. Supply the original routing JSON explicitly.'
fi
for path in "$live" "$work/original.json"; do
    jq -e -f "$package/opt/$backend/routing-options-read.jq" "$path" >/dev/null ||
        fail "Unsupported routing structure: $path"
done
if [ "$action" = update ] && [ -f "$prefix/$legacy_original" ]; then
    jq -e -f "$package/opt/$backend/routing-options-read.jq" "$prefix/$legacy_original" >/dev/null ||
        fail 'Unsupported legacy routing template'
fi
jq --argjson catalog "$(cat "$work/catalog.json")" -e \
    -f "$package/opt/$backend/routing-catalog.jq" "$work/original.json" > "$work/effective.json" ||
    fail 'Routing template and category catalog are incompatible'

. "$package/opt/$backend/xray-config-snapshot.sh"
original_tail=$work/previous-tail
package_tail=$package/opt/etc/xray/configs/$tail
if [ -e "$conf/$tail" ] || [ -L "$conf/$tail" ]; then
    cmp -s "$conf/$tail" "$package_tail" || fail "Conflicting Xray fragment: $tail"
fi
copy_xray_config_snapshot "$conf" "$work/configs" "$tail" "$original_tail"
cp "$package_tail" "$work/configs/$tail"
validate_xray() {
    XRAY_LOCATION_ASSET="$assets" "$prefix/sbin/xray" run -test -confdir "$work/configs" ||
        fail 'Xray validation failed'
}

# Probe the DAT independently: a saved catalog entry does not prove that the
# corresponding list still exists. Keep these probes out of the live rules.
ad_dir=$package/opt/$manager/v140
ad_path=etc/xray/dat/geosite_v2fly.dat
mkdir "$work/probe"
has_ad_lists() {
    jq -ne -L "$package/opt/$backend" --arg file "$1" '
        include "routing-ad-defaults";
        {outbounds:[{protocol:"freedom",tag:"direct"}],
         routing:{rules:[ad_category_codes[] |
            {type:"field",outboundTag:"direct",domain:[("ext:" + $file + ":" + .)]}]}}
    ' > "$work/probe/test.json" || fail 'Cannot prepare V2Fly probe'
    XRAY_LOCATION_ASSET="$assets" "$prefix/sbin/xray" run -test -confdir "$work/probe" > "$work/ad-test.log" 2>&1
}

ad_file=''
for candidate in geosite_v2fly.dat geosite_xkm_v2fly-geosite.dat; do
    if [ -f "$assets/$candidate" ] && has_ad_lists "$candidate"; then
        ad_file=$candidate
        break
    fi
done
if [ -z "$ad_file" ]; then
    ad_file=geosite_v2fly.dat
    [ ! -L "$assets/$ad_file" ] || fail 'Cannot replace a linked V2Fly database'
    mkdir "$work/assets"
    sh "$ad_dir/dat-repository-install.sh" fetch v2fly-geosite "$work/assets/$ad_file" > "$work/download.json" ||
        fail 'Cannot install V2Fly GeoSite. Check HTTPS access or provide a complete geosite_v2fly.dat.'
    # Test the candidate alongside the other assets, before publishing any file.
    for asset in "$assets"/*.dat; do
        [ -f "$asset" ] || continue
        [ "${asset##*/}" != "$ad_file" ] || continue
        ln -s "$asset" "$work/assets/${asset##*/}" || cp "$asset" "$work/assets/${asset##*/}"
    done
    assets=$work/assets
    has_ad_lists "$ad_file" || fail 'V2Fly GeoSite must contain all four ad categories'
    printf '644 %s\n' "$ad_path" >> "$work/files"
fi

validate_xray
mv "$work/configs/05_routing.json" "$work/previous-routing"

jq -ce -L "$package/opt/$backend" --arg file "$ad_file" --slurpfile base "$work/original.json" '
    include "routing-ad-defaults";
    add_ad_defaults($file; $base[0]; ad_category_codes)
' "$work/catalog.json" > "$work/ad-catalog.json" || fail 'Cannot register V2Fly categories'
if [ "$(jq -Sc . "$work/catalog.json")" != "$(jq -Sc . "$work/ad-catalog.json")" ]; then
    mv "$work/ad-catalog.json" "$work/catalog.json"
    if [ "$action" = update ]; then
        printf '600 %s\n' "$catalog" >> "$work/files"
    fi
    jq --argjson catalog "$(cat "$work/catalog.json")" -e \
        -f "$package/opt/$backend/routing-catalog.jq" "$work/original.json" > "$work/effective.json" ||
        fail 'Cannot validate the V2Fly catalog'
fi

cp "$work/effective.json" "$work/configs/05_routing.json"
validate_xray
mv -f "$work/previous-routing" "$work/configs/05_routing.json"

# Stage the explicit list and back up every existing destination before publishing.
while read -r mode path; do
    case "$path" in
        *../*|*//*|*' '*|*\\*) fail "Invalid package path: $path" ;;
        "$manager/"*|"$web/"*|etc/xray/configs/"$tail"|"$ad_path") ;;
        *) fail "Unexpected package path: $path" ;;
    esac
    destination=$prefix/$path
    source=$package/opt/$path
    case "$mode:$path" in
        644:"$ad_path") source=$work/assets/geosite_v2fly.dat ;;
        600:"$original"|600:"$legacy_original") source=$work/original.json ;;
        600:"$catalog") source=$work/catalog.json ;;
        600:"$notifications") source=$work/notifications.json ;;
        600:"$manager/v140/user-lists.json") source=$work/user-lists.json ;;
        600:"$manager/meta.json"|600:"$manager/results.json"|600:"$manager/routing-profiles.json")
            source=$work/${path##*/} ;;
        644:*|755:*) ;;
        *) fail "Invalid file mode: $mode" ;;
    esac
    [ -f "$source" ] && [ ! -L "$source" ] || fail "Invalid package file: $path"
    [ ! -L "$destination" ] || fail "Destination is a symlink: $path"
    mkdir -p "${destination%/*}" "$work/staged/${path%/*}"
    cp "$source" "$work/staged/$path"
    if [ -e "$destination" ]; then
        [ -f "$destination" ] || fail "Not a regular file: $path"
        mkdir -p "$work/backup/${path%/*}"
        cp -p "$destination" "$work/backup/$path"
    fi
done < "$work/files"

xray_config_snapshot_matches "$conf" "$work/configs" "$tail" "$original_tail" ||
    fail 'Xray configuration changed during validation'

while read -r mode path; do
    printf '%s\n' "$path" >> "$work/started"
    publish "$work/staged/$path" "$prefix/$path" "$mode" ||
        fail "Failed to publish: $path"
done < "$work/files"
committed=yes
printf 'XKeen Manager v1.6.17 %s completed. XKeen was not restarted.\n' "$action"

# Run the optional wizard only after the Manager transaction is committed.
# Scheduled and piped installs must never wait for a prompt or restart lighttpd.
if [ -t 0 ] && [ -t 1 ]; then
    printf 'Проверить и настроить HTTPS для уведомлений? [y/N] '
    IFS= read -r choice || choice=''
    case "$choice" in
        y|Y|да|Да)
            sh "$package/tools/https.sh" 9>&- 7>&- ||
                fail 'Manager установлен. Повторите настройку отдельно: sh install.sh https'
            ;;
    esac
fi
