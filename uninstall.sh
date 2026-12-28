#!/bin/sh
set -eu
umask 077

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

case "$#:${1:-}" in
    0:|1:--auto) ;;
    *) fail 'Usage: sh uninstall.sh [--auto]' ;;
esac
package=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
prefix=$(CDPATH= cd -P -- "${XKM_OPT_DIR:-/opt}" && pwd -P) || fail 'Opt directory is missing'
export PATH="$prefix/sbin:$prefix/bin:$PATH"
manifest=$package/install.manifest
[ -s "$manifest" ] || fail 'Package manifest is missing'
command -v flock >/dev/null || fail 'Missing dependency: flock'

manager=etc/xkeen-manager
web=share/www/xkeen-manager
if [ -e "$prefix/$manager/killswitch.json" ]; then
    fail 'Перед удалением панели отключите KillSwitch в XKeen Manager.'
fi
private=no
if [ -e "$prefix/etc/xkm-web" ] || [ -L "$prefix/etc/xkm-web" ]; then
    [ -f "$prefix/etc/xkm-web/managed" ] && [ ! -L "$prefix/etc/xkm-web" ] ||
        fail 'Неизвестный каталог /opt/etc/xkm-web. Удаление остановлено.'
    private=yes
elif [ "${1:-}" = --auto ]; then
    for name in "$prefix/$manager" "$prefix/$web"; do
        [ ! -L "$name" ] || fail "Проверьте ссылку $name"
        if [ -e "$name" ]; then
            [ -d "$name" ] || fail "Проверьте файл $name"
            contents=$(find "$name" -mindepth 1 ! -type d -print) || fail "Ошибка чтения $name"
            [ -z "$contents" ] || fail "В $name найдены файлы без выделенной службы. Сохраните данные и проверьте установку вручную."
        fi
    done
    [ ! -e "$prefix/etc/init.d/S89xkm-web" ] && [ ! -e "$prefix/etc/xkeen-manager-https" ] ||
        fail 'Найдены настройки службы или HTTPS. Проверьте прежнюю установку.'
    echo 'Установленная панель не обнаружена. Пустые каталоги не мешают установке. Запустите установщик заново.'
    exit 0
fi
[ -d "$prefix/$manager" ] || [ -d "$prefix/$web" ] || {
    printf '%s\n' 'No manager installation found.'
    exit 0
}

if [ "$private" = yes ]; then
    printf '%s\n' 'Удаление XKeen Manager: панель HTTPS, её автозапуск и задания cron с меткой # xkm-auto.' \
        'Файлы Manager, включая данные и сертификаты, будут перенесены в /opt/var/backups/.' \
        'XKeen, Xray, VPN-профили и правила останутся на месте.'
    printf '%s ' 'Для удаления введите REMOVE и нажмите Enter. Enter без ввода — отмена:'
    IFS= read -r answer || answer=''
    [ "$answer" = REMOVE ] || { echo 'Удаление отменено.'; exit 0; }
fi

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

save_ad_stats() {
    [ "$prefix" = /opt ] || return 0
    service_file="$prefix/etc/init.d/S05xkeen"
    [ -f "$service_file" ] && grep -q '# XKM-AD-STATS BEGIN' "$service_file" || return 0
    stats_tool="$package/opt/etc/xkeen-manager/v140/backend/ad-stats.sh"
    sh "$stats_tool" save || echo 'Проверьте сохранение счётчика.' >&2
}

detach_ad_stats() {
    [ "$prefix" = /opt ] || return 0
    service_file="$prefix/etc/init.d/S05xkeen"
    [ -f "$service_file" ] && grep -q '# XKM-AD-STATS BEGIN' "$service_file" || return 0
    stats_tool="$package/opt/etc/xkeen-manager/v140/backend/ad-stats.sh"
    sh "$stats_tool" disable || fail 'Проверьте подключение счётчика в S05xkeen.'
}

if [ "$private" = yes ]; then
    . "$package/tools/uninstall-auto.sh"
    fail 'Удаление не завершено.'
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

save_ad_stats
while IFS= read -r path; do
    mkdir -p "$backup/${path%/*}"
    mv -f "$prefix/$path" "$backup/$path" || fail "Failed to remove manager file: $path"
done < "$files"

detach_ad_stats
finished=yes
printf 'Manager program files archived in %s\n' "$backup"
printf '%s\n' 'User state and Xray configuration retained. XKeen was not restarted.'
