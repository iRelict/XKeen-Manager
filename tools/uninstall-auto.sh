# Dedicated instance installed by install.sh auto. Sourced under uninstall.sh's locks.
# Manager state and TLS material go to a private, same-device backup. Xray,
# shared lighttpd, Entware packages and other jobs stay in place.
webdir=etc/xkm-web
tlsdir=etc/xkeen-manager-https
service=etc/init.d/S89xkm-web
config=$prefix/$webdir/lighttpd.conf
unit=$prefix/$service
cron=$prefix/bin/crontab
tab=$prefix/var/spool/cron/crontabs/root

# rc.4 and early rc.5 poll cmdline after TERM. Accept exactly the shipped
# unit when uninstalling those builds and stop it with the current helper.
known_unit() {
    cmp -s "$unit" "$package/tools/xkm-web.sh" && return 0
    sum=$(sha256sum "$unit") || return 1
    [ "${sum%% *}" = "b02b91436a4a3f0e546bc08d999055e511ad621167b0682aa52c5330e5445c04" ]
}

check_owned() {
    for name in "$webdir" "$tlsdir" "$manager" "$web"; do
        [ -d "$prefix/$name" ] && [ ! -L "$prefix/$name" ] &&
            [ "$(cd -P "$prefix/$name" && pwd -P)" = "$prefix/$name" ] ||
            fail "Проверьте каталог Manager: $name"
    done
    [ -f "$prefix/$webdir/managed" ] && [ ! -L "$prefix/$webdir/managed" ] &&
        [ -f "$config" ] && [ ! -L "$config" ] && grep -Fq '/share/www/xkeen-manager/' "$config" &&
        [ -s "$prefix/$web/index.html" ] && [ -f "$prefix/$tlsdir/settings" ] &&
        [ -x "$unit" ] && [ ! -L "$unit" ] && known_unit ||
        fail 'Не удалось подтвердить принадлежность службы Manager. Проверьте конфигурацию панели.'
    [ ! -e "$prefix/etc/lighttpd/conf.d/99-xkeen-manager.conf" ] ||
        fail 'Найдена отдельная конфигурация общего lighttpd. Проверьте её вручную.'
    [ -x "$cron" ] && [ ! -L "$tab" ] || fail 'Проверьте crontab Entware.'
}
check_owned
# Confirmation consumed stdin. Keep all seven Manager locks, including the
# probe lock on fd 8, while also excluding the HTTPS wizard.
exec 0>>"$prefix/var/run/xkm-https.lock"
flock -n 0 || fail 'Завершите настройку HTTPS и повторите удаление.'
check_owned
backup=$(mktemp -d "$prefix/var/backups/xkm-uninstall.XXXXXX")
before=$backup/crontab.before
after=$backup/crontab.after
moved=$backup/moved
: > "$moved"
changed=no
restart=no
abort_message='Удаление прервано. Проверьте состояние панели.'
done_ok=no

read_root() {
    if LC_ALL=C "$cron" -l > "$1" 2>"$backup/cron.err"; then
        [ ! -s "$backup/cron.err" ] || return 1
    else
        [ ! -s "$tab" ] && grep -qi 'no crontab' "$backup/cron.err" || return 1
        : > "$1"
    fi
}
undo_removal() {
    status=$?
    trap - EXIT
    trap '' HUP INT TERM
    if [ "$done_ok" = no ]; then
        failed=no
        while IFS= read -r name; do
            [ -e "$backup/$name" ] || continue
            if [ -e "$prefix/$name" ] || [ -L "$prefix/$name" ] ||
               ! mv "$backup/$name" "$prefix/$name"; then failed=yes; fi
        done < "$moved"
        if [ "$changed" = yes ]; then
            read_root "$backup/now" && cmp -s "$after" "$backup/now" &&
                "$cron" "$before" || failed=yes
        fi
        if [ "$restart" = yes ]; then
            "$unit" start </dev/null 9>&- 8>&- 7>&- 6>&- 5>&- 4>&- 3>&- || failed=yes
        fi
        if [ "$failed" = yes ]; then
            printf 'Откат неполный. Проверьте копию: %s\n' "$backup" >&2
            exit 2
        fi
        echo "$abort_message" >&2
    fi
    exit "$status"
}
trap undo_removal EXIT
trap 'exit 1' HUP TERM INT
read_root "$before" || fail 'Ошибка чтения crontab.'
[ ! -s "$before" ] || [ "$(tail -c 1 "$before" | wc -l)" -eq 1 ] ||
    fail 'В конце crontab нет переноса строки.'
awk '
    $0=="* * * * * /opt/etc/xkeen-manager/autocheck.sh --tick >/dev/null 2>&1 # xkm-auto" {next}
    NF==10 && $6 ~ /^\/opt\/etc\/xkeen-manager\/(failover|autocheck|traffic)\.sh$/ &&
        $7==">/dev/null" && $8=="2>&1" && $9=="#" && $10=="xkm-auto" {next}
    {print}
' "$before" > "$after" || fail 'Ошибка подготовки crontab.'
for name in "$service" "$web" "$manager" "$webdir" "$tlsdir"; do
    mkdir -p "$backup/${name%/*}"
done
printf 'Резервная копия: %s\n' "$backup"
if "$unit" status >/dev/null 2>&1; then
    restart=yes
    if ! sh "$package/tools/xkm-web.sh" stop; then
        abort_message='Удаление прервано. Закройте панель XKeen Manager во всех вкладках браузера и повторите удаление.'
        fail 'Не удалось остановить службу Manager.'
    fi
elif [ -s "$prefix/var/run/xkm-web.pid" ]; then
    IFS= read -r oldpid < "$prefix/var/run/xkm-web.pid" || fail 'Проверьте PID панели.'
    case "$oldpid" in ''|*[!0-9]*) fail 'Проверьте PID панели.' ;; esac
    [ ! -e "/proc/$oldpid" ] || fail 'Не удалось подтвердить, что процесс принадлежит Manager.'
fi
if ! cmp -s "$before" "$after"; then
    read_root "$backup/now" && cmp -s "$before" "$backup/now" ||
        fail 'Расписание изменилось. Повторите удаление.'
    "$cron" "$after" || fail 'Не удалось обновить crontab.'
    changed=yes
    read_root "$backup/now" && cmp -s "$after" "$backup/now" ||
        fail 'Проверка crontab не пройдена.'
fi
save_ad_stats
for name in "$service" "$web" "$manager" "$webdir" "$tlsdir"; do
    printf '%s\n' "$name" >> "$moved"
    mv "$prefix/$name" "$backup/$name" || fail "Ошибка переноса: $name"
done
detach_ad_stats
done_ok=yes
echo 'XKeen Manager удалён. Настройки панели и сертификаты перенесены в резервную копию.'
echo 'Правила, профили, базы Xray и пакеты Entware сохранены. XKeen не перезапускался.'
exit 0
