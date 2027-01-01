#!/bin/sh
set -eu
umask 077

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

usage() {
    fail 'Usage: sh install.sh auto [ROUTING_ORIGINAL.json] | sh install.sh install [ROUTING_ORIGINAL.json] | sh install.sh update | sh install.sh uninstall | sh install.sh https [check|renew|close-http|rollback]'
}

action=${1:-}
case "$action" in
    auto) [ "$#" -le 2 ] || usage ;;
    install) [ "$#" -le 2 ] || usage ;;
    update) [ "$#" -eq 1 ] || usage ;;
    uninstall)
        shift
        exec sh "$(dirname "$0")/uninstall.sh" "$@"
        ;;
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

original=$backend/routing-original.json
legacy_original=$manager/routing-original.json
catalog=$backend/routing-catalog.json
first_state=$manager/first-run.pending
outbound=$conf/04_outbounds.json
first_run=no
automatic=no
migrate_tick=no
if [ "$action" = auto ]; then
    automatic=yes
    . "$package/tools/auto.sh"
    prepare_auto "$@"
elif [ "$action" = update ] && [ -x "$prefix/bin/crontab" ] &&
    grep -Fqx '0 * * * * /opt/etc/xkeen-manager/autocheck.sh >/dev/null 2>&1 # xkm-auto' "$prefix/var/spool/cron/crontabs/root" 2>/dev/null; then
    . "$package/tools/auto.sh"
    migrate_tick=yes
fi

for command in jq flock sha256sum awk; do
    command -v "$command" >/dev/null || fail "Missing dependency: $command"
done
[ -x "$prefix/sbin/xkeen" ] && [ -x "$prefix/sbin/xray" ] &&
    [ -d "$assets" ] && [ -f "$live" ] || fail 'An existing XKeen/Xray installation is required'

mkdir -p "$prefix/tmp" "$prefix/var/run" "$prefix/var/log"
# Older panel workers also pass XKM_PANEL_BACKUP, but do not expose waiting.
panel_stage() {
    [ -n "${XKM_PANEL_STATE:-}" ] || return 0
    jq -ce --arg stage "$1" '.stage=$stage' "$XKM_PANEL_STATE" >"$XKM_PANEL_STATE.next"
    mv -f "$XKM_PANEL_STATE.next" "$XKM_PANEL_STATE"
}

lock_wait=0
if [ "$action" = update ] && [ -n "${XKM_PANEL_BACKUP:-}" ]; then
    lock_wait=120
fi
waited=0
while :; do
    exec 9>>"$prefix/var/run/xkeen-manager.flock"
    exec 7>>"$prefix/var/run/xkeen-manager-failover.flock"
    if flock -n 9 && flock -n 7; then break; fi
    # Failover can hold 7 while requesting 9. Never sleep with either lock.
    exec 9>&- 7>&-
    [ "$lock_wait" -gt 0 ] || fail 'Another manager operation is running'
    if [ "$waited" -ge "$lock_wait" ]; then
        echo "Manager still busy after $waited seconds" >&2
        exit 3
    fi
    if [ "$waited" = 0 ]; then
        echo 'Waiting for manager and failover locks' >&2
        panel_stage waiting
    fi
    sleep 1
    waited=$((waited + 1))
done
if [ "$waited" -gt 0 ]; then
    echo "Manager locks acquired after $waited seconds" >&2
    panel_stage installing
fi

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
    if [ "$automatic" = yes ] || [ "$migrate_tick" = yes ]; then auto_finish || rollback_failed=yes; fi
    if [ "$committed" = no ] && [ -s "$work/started" ]; then
        while IFS= read -r path; do
            if [ -f "$work/backup/$path" ]; then
                publish "$work/backup/$path" "$prefix/$path" preserve || rollback_failed=yes
            else
                rm -f "$prefix/$path" || rollback_failed=yes
            fi
        done < "$work/started"
    fi
    if [ "$rollback_failed" = no ] && [ "$committed" = no ] &&
        [ -s "$work/started" ] && [ -n "${XKM_PANEL_BACKUP:-}" ]; then
        touch "$XKM_PANEL_BACKUP/rolled-back" || :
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
[ -s "$manifest" ] || fail 'Package manifest is missing'
cp "$manifest" "$work/files"
mkdir "$work/configs"

# Uninstall keeps generated rules in Xray. Only accept a base that can
# reproduce the complete active routing configuration, including rule order.
verify_template() {
    sh "$package/opt/$backend/routing-prepare.sh" --verify-template "$work" >/dev/null 2>&1
}

recover_template() {
    cp "$live" "$work/live.json" || fail 'Не удалось прочитать правила Xray.'
    selected=''
    for archive in "$prefix"/var/backups/xkm-uninstall.??????; do
        [ -d "$archive" ] && [ ! -L "$archive" ] || continue
        [ -f "$archive/moved" ] || [ -f "$archive/files" ] || continue
        [ -z "$selected" ] || [ "$archive" -nt "$selected" ] || continue
        saved=$archive/$backend
        [ -d "$saved" ] && [ ! -L "$archive/etc" ] && [ ! -L "$archive/$manager" ] &&
            [ ! -L "$archive/$manager/v140" ] && [ ! -L "$saved" ] || continue
        [ -f "$saved/routing-original.json" ] && [ ! -L "$saved/routing-original.json" ] &&
            [ -f "$saved/routing-catalog.json" ] && [ ! -L "$saved/routing-catalog.json" ] || continue
        cp "$saved/routing-original.json" "$work/original.json" &&
            cp "$saved/routing-catalog.json" "$work/catalog.json" &&
            jq -e 'type == "array"' "$work/catalog.json" >/dev/null 2>&1 &&
            verify_template || continue
        selected=$archive
        cp "$work/original.json" "$work/matched.json" && cp "$work/catalog.json" "$work/matched-catalog.json" ||
            fail 'Не удалось сохранить проверенную копию правил.'
    done
    if [ -n "$selected" ]; then
        echo "Найдены исходные правила и каталог источников: $selected"
        template=$work/matched.json
        cp "$work/matched-catalog.json" "$work/catalog.json"
    else
        # A first-run template must pass the same check after adding defaults.
        template=$package/opt/$backend/first-run.json
        printf '[]\n' > "$work/catalog.json"
    fi
}

recovering=no
if [ "$action" = install ]; then
    for path in "$web/index.html" "$original" "$legacy_original" "$catalog"; do
        [ ! -e "$prefix/$path" ] && [ ! -L "$prefix/$path" ] ||
            fail 'Existing manager detected. Use update.'
    done
    template=${2-$live}
    if [ "$first_run" = yes ]; then
        xkm_factory_pair "$conf" || fail 'Заготовки XKeen изменились.'
        xkm_factory_hashes "$conf" > "$work/first-run.pending" || fail 'Cannot fingerprint Xray templates'
        printf '600 %s\n' "$first_state" >> "$work/files"
        template=$package/opt/$backend/first-run.json
    fi
    [ -f "$template" ] || fail 'A compatible routing template is required'
    if [ "$automatic" = yes ] && [ "$#" -eq 1 ] && [ "$first_run" = no ] &&
        jq -e 'any(.routing.rules[]; (.ruleTag // "") | startswith("xkm-"))' "$live" >/dev/null; then
        recover_template
        recovering=yes
    else
        printf '[]\n' > "$work/catalog.json"
    fi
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
if [ "$action" = install ] && { [ "$#" -eq 1 ] || [ "$automatic" = yes ]; }; then
    jq -e 'all(.routing.rules[]; ((.ruleTag // "") | startswith("xkm-") | not))' \
        "$work/original.json" >/dev/null ||
        fail 'Cannot use current routing as a clean template. Supply the original routing JSON explicitly.'
fi
for path in "$live" "$work/original.json"; do
    if [ "$first_run" = yes ] && [ "$path" = "$live" ]; then continue; fi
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
# Uninstall keeps this outbound because live rules may still refer to it.
# Older Windows test packages used CRLF. Compare the snapshot that will be
# validated, then leave a matching fragment out of the publish/rollback list.
[ ! -L "$conf/$tail" ] && { [ ! -e "$conf/$tail" ] || [ -f "$conf/$tail" ]; } ||
    fail "Проверьте тип файла Xray: $tail"
copy_xray_config_snapshot "$conf" "$work/configs" "$tail" "$original_tail"
if [ -f "$original_tail" ]; then
    if ! cmp -s "$original_tail" "$package_tail"; then
        # Generate the two exact encodings from the trusted package only.
        awk '{sub(/\r$/, ""); print}' "$package_tail" > "$work/tail.lf"
        awk '{printf "%s\r\n", $0}' "$work/tail.lf" > "$work/tail.crlf"
        cmp -s "$original_tail" "$work/tail.lf" || cmp -s "$original_tail" "$work/tail.crlf" ||
            fail "Файл $tail отличается от шаблона Manager. Действующие настройки Xray сохранены."
    fi
    cp "$original_tail" "$work/configs/$tail"
    awk -v file="etc/xray/configs/$tail" '$2 != file' "$work/files" > "$work/keep-tail"
    mv "$work/keep-tail" "$work/files"
else
    cp "$package_tail" "$work/configs/$tail"
fi
validate_xray() {
    XRAY_LOCATION_ASSET="$assets" "$prefix/sbin/xray" run -test -confdir "$work/configs" ||
        fail 'Xray validation failed'
}

# Probe the DAT independently: a saved catalog entry does not prove that the
# corresponding list still exists. Keep these probes out of the live rules.
ad_dir=$package/opt/$manager/v140
ad_path=etc/xray/dat/geosite_v2fly.dat
stage_assets() {
    [ "$assets" != "$work/assets" ] || return 0
    mkdir "$work/assets"
    for asset in "$assets"/*.dat; do
        [ -f "$asset" ] || continue
        [ "${asset##*/}" != "$1" ] || continue
        cp "$asset" "$work/assets/${asset##*/}"
    done
    assets=$work/assets
}
mkdir "$work/probe"
has_ad_lists() {
    jq -ne -L "$package/opt/$backend" --arg file "$1" '
        include "routing-ad-defaults";
        {outbounds:[{protocol:"freedom",tag:"direct"}],
         routing:{rules:[ad_category_codes[] |
            {type:"field",outboundTag:"direct",domain:[("ext:" + $file + ":" + .)]}]}}
    ' > "$work/probe/test.json" || fail 'Cannot prepare GeoSite probe'
    XRAY_LOCATION_ASSET="$assets" "$prefix/sbin/xray" run -test -confdir "$work/probe" > "$work/ad-test.log" 2>&1
}

# Fill gaps on install, recovery and update. Never overwrite an installed database.
for f in geoip_refilter.dat geoip_v2fly.dat geoip_zkeenip.dat geosite_refilter.dat geosite_v2fly.dat geosite_zkeen.dat; do
    case "$f" in
        geosite_v2fly.dat) if [ -s "$assets/geosite_xkm_v2fly-geosite.dat" ] && has_ad_lists geosite_xkm_v2fly-geosite.dat; then continue; fi ;;
    esac
    [ ! -s "$assets/$f" ] || continue
    [ ! -e "$assets/$f" ] && [ ! -L "$assets/$f" ] || fail "Check $f"
    stage_assets "$f"
    sh "$package/tools/default-dat.sh" "$f" "$work/assets/$f" ||
        fail "Cannot prepare $f. Check HTTPS access to GitHub and defaults/sources.txt."
    printf '644 %s\n' "etc/xray/dat/$f" >> "$work/files"
done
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
    stage_assets "$ad_file"
    # Discard only the incomplete staging copy, never the live asset.
    [ "$assets" = "$work/assets" ] || exit 1
    rm -f "$work/assets/$ad_file"
    sh "$ad_dir/dat-repository-install.sh" fetch v2fly-geosite "$assets/$ad_file" > "$work/download.json" ||
        fail 'Cannot install V2Fly GeoSite. Check HTTPS access or provide a complete geosite_v2fly.dat.'
    has_ad_lists "$ad_file" || fail 'V2Fly GeoSite must contain all four default ad categories'
    printf '644 %s\n' "$ad_path" >> "$work/files"
fi

validate_xray
mv "$work/configs/05_routing.json" "$work/previous-routing"

jq -ce -L "$package/opt/$backend" --arg file "$ad_file" --slurpfile base "$work/original.json" '
    include "routing-ad-defaults";
    add_ad_defaults($file; $base[0]; ad_category_codes)
' "$work/catalog.json" > "$work/ad-catalog.json" || fail 'Cannot register ad categories'
# A rule mismatch affects the whole catalog, not each individual DAT.
# Detect it before starting a separate Xray process per optional category.
if ! cmp -s "$work/catalog.json" "$work/ad-catalog.json"; then
    if ! jq --argjson catalog "$(cat "$work/ad-catalog.json")" -e \
        -f "$package/opt/$backend/routing-catalog.jq" "$work/original.json" > "$work/effective.json" 2>"$work/catalog-error"; then
        if grep -Fq 'Unknown domain rule structure' "$work/catalog-error"; then
            fail 'В 05_routing.json не удалось определить одно правило для доменных категорий. Проверьте исходные правила Xray. Для первого запуска нужны обе исходные заготовки XKeen: 04_outbounds.json и 05_routing.json. Файлы Xray сохранены.'
        fi
        fail 'Каталог источников несовместим с исходными правилами Xray. Проверьте 05_routing.json. Файлы Xray сохранены.'
    fi
fi
# Stage the wizard's GeoIP database before checking optional categories.
if [ "$first_run" = yes ]; then
    datafile=geoip_v2fly.dat
    if [ ! -s "$assets/$datafile" ]; then
        [ ! -L "$assets/$datafile" ] || fail 'Проверьте ссылку geoip_v2fly.dat'
        stage_assets "$datafile"
        sh "$ad_dir/dat-repository-install.sh" fetch v2fly-geoip "$assets/$datafile" > "$work/geoip-download.json" ||
            fail 'Нужна полная база geoip_v2fly.dat. Проверьте доступ к V2Fly.'
        printf '644 %s\n' "etc/xray/dat/$datafile" >> "$work/files"
    fi
fi

# Register only categories present in installed DAT files. The first VPN
# wizard independently selects the two Re:filter entries for routing.
site=geosite_zkeen.dat
z_ip=geoip_zkeenip.dat
[ -s "$assets/$site" ] || site=zkeen.dat
[ -s "$assets/$z_ip" ] || z_ip=zkeenip.dat
while read -r kind file code; do
    [ -s "$assets/$file" ] || continue
    # Preserve pre-rename registrations without hiding other bundled categories.
    case "$file" in
        geosite_zkeen.dat|geoip_zkeenip.dat)
            legacy_ref=ext:${file#*_}:$code
            jq -se --arg ref "$legacy_ref" '
                any(.[0][]; .ref == $ref) or
                any(.[1].routing.rules[]; any((.domain[]?,.ip[]?); .==$ref))
            ' "$work/ad-catalog.json" "$work/original.json" >/dev/null && continue ;;
    esac
    ref=ext:$file:$code
    jq -e --arg ref "$ref" 'any(.[]; .ref == $ref)' "$work/ad-catalog.json" >/dev/null && continue
    jq -e --arg ref "$ref" 'any(.routing.rules[]; any((.domain[]?,.ip[]?); .==$ref))' \
        "$work/original.json" >/dev/null && continue
    jq -ne --arg ref "$ref" --arg kind "$kind" '
        {outbounds:[{protocol:"freedom",tag:"direct"}],
         routing:{rules:[{type:"field",outboundTag:"direct",($kind):[$ref]}]}}
    ' > "$work/probe/test.json" || fail 'Ошибка подготовки проверки категории.'
    if XRAY_LOCATION_ASSET="$assets" "$prefix/sbin/xray" run -test -confdir "$work/probe" > "$work/refilter.log" 2>&1 &&
        jq -ce --arg ref "$ref" --arg kind "$kind" '
            . + [{kind:$kind, ref:$ref, name:($ref|split(":")[2]), description:(if $ref|endswith(":refilter") then "Категория Re:filter" else "" end)}]
        ' "$work/ad-catalog.json" > "$work/next-catalog.json" &&
        jq -e --argjson catalog "$(cat "$work/next-catalog.json")" \
            -f "$package/opt/$backend/routing-catalog.jq" "$work/original.json" >/dev/null 2>&1; then
        mv "$work/next-catalog.json" "$work/ad-catalog.json"
        echo "Добавлена категория: $file / $code"
    else
        echo "Пропускаю $file. Проверьте категорию $code в базе и шаблон маршрутизации."
    fi
done <<EOF
domain geosite_refilter.dat refilter
ip geoip_refilter.dat refilter
domain $ad_file whatsapp
domain $site domains
domain $site youtube
domain $site politic
domain $site other
ip $z_ip cdn77
ip $z_ip youtube
ip $z_ip cloudflare
ip $z_ip discord
ip $z_ip meta
ip $z_ip telegram
ip geoip_v2fly.dat google
ip geoip_v2fly.dat cloudfront
EOF
if [ "$(jq -Sc . "$work/catalog.json")" != "$(jq -Sc . "$work/ad-catalog.json")" ]; then
    mv "$work/ad-catalog.json" "$work/catalog.json"
    if [ "$action" = update ]; then
        printf '600 %s\n' "$catalog" >> "$work/files"
    fi
    jq --argjson catalog "$(cat "$work/catalog.json")" -e \
        -f "$package/opt/$backend/routing-catalog.jq" "$work/original.json" > "$work/effective.json" ||
        fail 'Каталог источников несовместим с исходными правилами Xray. Проверьте 05_routing.json.'
fi

if [ "$first_run" = yes ]; then
    # Test the route with a direct exit only in the isolated snapshot.
    # No substitute VPN is installed. The CGI tests the real user profile again.
    mv "$work/configs/04_outbounds.json" "$work/previous-outbounds"
    echo '{"outbounds":[{"protocol":"freedom","tag":"direct"}]}' > "$work/configs/04_outbounds.json"
fi
cp "$work/effective.json" "$work/configs/05_routing.json"
validate_xray
if [ "$recovering" = yes ]; then
    cmp -s "$work/live.json" "$work/previous-routing" || fail 'Маршрутизация изменилась. Запустите мастер повторно.'
    verify_template || fail 'Шаблон не совпадает с действующими правилами. Файлы Xray сохранены. Укажите исходный файл 05_routing.json до настройки Manager: sh install.sh auto /путь/к/оригиналу.json'
    echo 'Шаблон проверен. Все правила маршрутизации совпадают с настройками Xray.'
fi
mv -f "$work/previous-routing" "$work/configs/05_routing.json"
if [ "$first_run" = yes ]; then
    mv "$work/previous-outbounds" "$work/configs/04_outbounds.json"
    (cd "$work/configs" && sha256sum -c "$work/first-run.pending" >/dev/null) ||
        fail 'Файлы Xray изменились. Повторите установку.'
fi

# Read the password before creating Manager directories. A cancelled
# first launch must be retryable even with a clean-install guard.
if [ "$automatic" = yes ] && [ "$new_web" = yes ]; then choose_listener; fi

# During initial setup even a request for index.html must show the wizard.
# The authenticated transaction restores the actual panel after VPN verification.
if [ "$first_run" = yes ]; then
    [ ! -e "$prefix/$web/panel-ready.html" ] || fail 'Проверьте файлы первого запуска.'
    printf '644 %s\n' "$web/panel-ready.html" >> "$work/files"
fi

# Stage the explicit list and back up every existing destination before publishing.
while read -r mode path; do
    case "$path" in
        *../*|*//*|*' '*|*\\*) fail "Invalid package path: $path" ;;
        "$manager/"*|"$web/"*|etc/xray/configs/"$tail"|"$ad_path"|etc/xray/dat/geoip_refilter.dat|etc/xray/dat/geoip_v2fly.dat|etc/xray/dat/geoip_zkeenip.dat|etc/xray/dat/geosite_refilter.dat|etc/xray/dat/geosite_v2fly.dat|etc/xray/dat/geosite_zkeen.dat) ;;
        *) fail "Unexpected package path: $path" ;;
    esac
    destination=$prefix/$path
    source=$package/opt/$path
    case "$mode:$path" in
        644:"$web/panel-ready.html") source=$package/opt/$web/index.html ;;
        644:"$web/index.html") if [ "$first_run" = yes ]; then source=$package/opt/$web/first-run.html; fi ;;
        600:"$first_state") source=$work/first-run.pending ;;
        644:etc/xray/dat/*.dat) source=$work/assets/${path##*/} ;;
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

# Recompute for raw installs and local patches as well as release packages.
# Do this before publishing anything, including the first-run panel snapshot.
sh "$work/staged/$manager/asset-versions.sh" "$work/staged/$web" ||
    fail 'Cannot prepare panel asset versions'
# Make scripts and styles available before exposing their new URLs.
awk '$2 !~ /[.]html$/ {print; next} {pages[++n]=$0} END {for(i=1;i<=n;i++) print pages[i]}' \
    "$work/files" > "$work/ordered"
mv -f "$work/ordered" "$work/files"

xray_config_snapshot_matches "$conf" "$work/configs" "$tail" "$original_tail" ||
    fail 'Xray configuration changed during validation'

if [ "$automatic" = yes ]; then
    prepare_schedule
    mkdir -p "$prefix/var/backups"
    saved=$(mktemp -d "$prefix/var/backups/xkm-auto.XXXXXX")
    printf 'Резервная копия: %s\n' "$saved"
    cp -p "$work/root.before" "$saved/crontab"
    if [ -d "$work/backup" ]; then cp -Rp "$work/backup" "$saved/files"; fi
fi

if [ "$migrate_tick" = yes ]; then
    [ ! -L "$cronfile" ] || fail 'Проверьте ссылку crontab.'
    read_cron "$work/root.before"
    [ "$(tail -c 1 "$work/root.before" | wc -l)" -eq 1 ] || fail 'Проверьте конец crontab.'
    [ "$(awk '$6=="/opt/etc/xkeen-manager/autocheck.sh"{n++} END{print n+0}' "$work/root.before")" -eq 1 ] ||
        fail 'Проверьте задания автопроверки в crontab.'
    cp "$work/root.before" "$work/root.after"
    upgrade_autocheck
fi

# The panel retains the exact files the transaction can replace.
if [ -n "${XKM_PANEL_BACKUP:-}" ]; then
    [ "$action" = update ] && [ -d "$XKM_PANEL_BACKUP" ] || fail 'Invalid backup directory'
    if [ "$migrate_tick" = yes ]; then cp "$work/root.before" "$XKM_PANEL_BACKUP/crontab"; fi
    cp "$work/files" "$XKM_PANEL_BACKUP/manifest"
    cp -Rp "$work/backup" "$XKM_PANEL_BACKUP/files"
fi

# User prompts and backups can take time. Revalidate immediately before publishing.
if [ "$automatic" = yes ]; then
    xray_config_snapshot_matches "$conf" "$work/configs" "$tail" "$original_tail" ||
        fail 'Xray configuration changed while waiting for confirmation'
fi

while read -r mode path; do
    printf '%s\n' "$path" >> "$work/started"
    publish "$work/staged/$path" "$prefix/$path" "$mode" ||
        fail "Failed to publish: $path"
done < "$work/files"
if [ "$automatic" = yes ]; then
    if [ "$new_web" = yes ]; then
        create_web
    else
        sh "$package/tools/https.sh" check 9>&- 7>&-
    fi
    activate_schedule
    echo 'Вход: admin. HTTPS и расписание проверены.'
elif [ "$migrate_tick" = yes ]; then
    publish_schedule
fi
# Keep rollback armed until all files and a read-only CGI have been checked.
if [ -n "${XKM_PANEL_BACKUP:-}" ]; then
    while read -r mode path; do
        cmp -s "$work/staged/$path" "$prefix/$path" || fail "Verification failed: $path"
        case "$path" in *.sh|*.cgi) sh -n "$prefix/$path" || fail "Syntax error: $path" ;; esac
    done < "$work/files"
    grep -Fq "class=\"manager-version\">${XKM_PANEL_VERSION}</span>" "$prefix/$web/index.html" ||
        fail 'Installed version mismatch'
    REMOTE_USER=admin REQUEST_METHOD=GET "$prefix/$web/profiles.cgi" >"$work/health" ||
        fail 'Panel did not respond'
    sed '1,3d' "$work/health" | jq -e 'type=="array"' >/dev/null || fail 'Invalid panel response'
fi
# The setup wizard owns a separate rollback for Xray. Never roll back the
# working HTTPS panel when the user skips a link, retries or loses SSH.
committed=yes
# Use only the known Entware service layout. Unknown launchers keep their original config.
if [ -z "${XKM_PANEL_BACKUP:-}" ] && [ "$prefix" = /opt ] && [ -f "$prefix/etc/init.d/S05xkeen" ]; then
    if sh "$prefix/$backend/ad-stats.sh" enable; then
        echo 'Счётчик блокировок подключён. Сбор начнётся при следующем запуске Xray с включённой блокировкой.'
    else
        echo 'Не удалось подключить счётчик к службе XKeen. Проверьте раздел «Счётчик блокировок» в INSTALL.md.' >&2
    fi
fi
if [ "$automatic" = yes ]; then
    if [ "$first_run" = no ] && [ "$action" = install ]; then
        . "$package/opt/$backend/first-run.sh"
        xkm_remember_active "$prefix/etc/xray" || echo 'Проверьте права на папку профилей. Копия активного выхода не создана.'
    fi
    exec 9>&- 7>&- 6>&-
    if [ "$first_run" = yes ]; then
        . "$package/tools/first-vpn.sh"
        finish_first_vpn
    else
        echo 'Настройки VPN и маршрутизации сохранены.'
        if [ -s "$web_state/settings" ]; then
            read -r address port rest < "$web_state/settings" || fail 'Проверьте адрес панели.'
            valid_ip "$address" || fail 'Проверьте адрес панели.'
            case "$port" in ''|*[!0-9]*) fail 'Проверьте порт HTTPS.' ;; esac
            url="https://$address:$port/xkeen-manager/"
        fi
    fi
    if [ "$action" = install ] && [ -n "${url:-}" ]; then
        check_panel || fail 'Manager установлен. Проверка панели не прошла. Повторите запуск мастера.'
    fi
    unset password
    if [ ! -f "$prefix/$first_state" ]; then
        configure_local_stats || echo 'Панель установлена. Проверьте сообщения о настройке статистики.'
        if [ -n "${url:-}" ]; then printf 'Откройте панель: %s?ready=%s\n' "$url" "$(date +%s)"; fi
    fi
else
    version=$(sed -n 's/.*class="manager-version">\([^<]*\)<.*/\1/p' "$package/opt/$web/index.html")
    printf 'XKeen Manager %s установлен. Служба XKeen продолжает работу в прежнем состоянии.\n' "$version"
fi

# Run the optional wizard only after the Manager transaction is committed.
# Scheduled and piped installs must never wait for a prompt or restart lighttpd.
if [ "$automatic" = no ] && [ -t 0 ] && [ -t 1 ]; then
    . "$package/tools/prompts.sh"
    if confirm 'Проверить и настроить HTTPS для уведомлений? Enter — пропустить.'; then
        sh "$package/tools/https.sh" 9>&- 7>&- ||
            fail 'Manager установлен. Повторите настройку отдельно: sh install.sh https'
    fi
fi
