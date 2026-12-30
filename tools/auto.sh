#!/bin/sh
# Sourced by install.sh auto. Never load shell code from the installed tree.
web_state=$prefix/etc/xkeen-manager-https
dedicated=$prefix/etc/xkm-web
unit=$prefix/etc/init.d/S89xkm-web
shared=$prefix/etc/lighttpd/conf.d/99-xkeen-manager.conf
managed=$prefix/share/www/xkeen-manager
cronfile=$prefix/var/spool/cron/crontabs/root
new_web=no
cron_started=no
web_created=no
state_created=no
cron_attempted=no
echo_mode=''

. "$package/tools/prompts.sh"

# Query the actual applets, not only the package database (BusyBox varies).
dependencies() {
    missing=''
    need() {
        case " $missing " in *" $1 "*) return;; esac
        missing="$missing $1"
    }
    for cmd in jq flock curl awk grep sed netstat timeout base64 readlink nslookup sha256sum md5sum cmp; do
        command -v "$cmd" >/dev/null && continue
        case "$cmd" in
            awk) need gawk;; grep|sed|jq|flock|curl) need "$cmd";;
            ip) need ip-full;; netstat) need net-tools-netstat;; nslookup) need bind-nslookup;;
            cmp) need diffutils;; *) need "coreutils-$cmd";;
        esac
    done
    if [ "$new_web" = yes ] && [ -t 0 ]; then command -v stty >/dev/null || need coreutils-stty; fi
    [ -x "$prefix/bin/curl" ] || need curl
    # Legacy TLS is verified with curl and the installed CA (or pinned leaf).
    if [ "$new_web" = yes ] || [ -s "$web_state/settings" ]; then
        command -v openssl >/dev/null || need openssl-util
    fi
    [ -x "$prefix/sbin/lighttpd" ] || need lighttpd
    [ -x "$prefix/bin/crontab" ] &&
        { [ -x "$prefix/sbin/cron" ] || [ -x "$prefix/sbin/crond" ]; } || need cron
    if [ ! -s "$prefix/etc/ssl/certs/ca-certificates.crt" ] && [ ! -s "$prefix/etc/ssl/cert.pem" ]; then
        need ca-bundle
    fi
    if [ "$new_web" = yes ]; then
        command -v ip >/dev/null || need ip-full
        # Entware 1.4.85 builds mod_alias into lighttpd. Its package only
        # adds a config snippet. The dedicated config still loads mod_alias
        # explicitly and must pass lighttpd -tt before service startup.
        [ -s "$prefix/lib/lighttpd/mod_alias.so" ] ||
            [ -s "$prefix/etc/lighttpd/conf.d/30-alias.conf" ] ||
            need lighttpd-mod-alias
        for mod in cgi auth authn_file openssl; do
            [ -s "$prefix/lib/lighttpd/mod_$mod.so" ] || need "lighttpd-mod-$mod"
        done
    fi
}

validate_input() {
    if [ "$action" = install ] && [ "$#" -eq 1 ]; then
        . "$package/opt/$backend/first-run.sh"
        if xkm_factory_pair "$conf"; then
            [ "$new_web" = yes ] && [ ! -e "$prefix/$first_state" ] && [ ! -L "$prefix/$first_state" ] ||
                fail 'Для первого профиля нужен отдельный HTTPS Manager. Проверьте прежнюю установку.'
            [ ! -e "$prefix/$manager/meta.json" ] && [ ! -e "$prefix/$manager/routing-profiles.json" ] ||
                fail 'Найдены настройки Manager. Восстановите конфигурацию или выполните обновление.'
            if [ "$first_run" = no ]; then
                first_run=yes
                if [ -n "$(xkm_saved "$prefix/etc/xray")" ]; then
                    echo 'Найдены сохранённые VPN в /opt/etc/xray. После настройки HTTPS выберите профиль.'
                else
                    echo 'После настройки HTTPS откройте мастер первого VPN в браузере.'
                fi
                echo 'До выбора профиля файлы 04_outbounds.json и 05_routing.json сохраняются без изменений.'
            fi
            return
        fi
        [ "$first_run" = no ] || fail 'Конфигурация изменилась во время установки. Запустите мастер повторно.'
        if xkm_factory_file "$outbound" || xkm_factory_file "$live"; then
            fail 'Обнаружена частичная настройка Xray. Проверьте 04_outbounds.json и 05_routing.json. Файлы сохранены.'
        fi
    fi
    for source in "$live" "${2-$live}"; do
        jq -e -f "$package/opt/$backend/routing-options-read.jq" "$source" >/dev/null ||
            fail "Проверьте структуру маршрутизации: $source"
    done
}

# Detect the installation in Entware, not on the computer serving the archive.
# Do this before opkg or Xray checks: even a broken Xray must allow removal.
select_action() {
    for name in "$prefix/$manager" "$managed" "$prefix/$backend" "$prefix/$catalog" \
                "$managed/index.html" "$dedicated" "$dedicated/managed" "$web_state" "$unit"; do
        [ ! -L "$name" ] || fail "Проверьте ссылку: $name"
    done
    if [ -s "$prefix/$catalog" ] && [ -f "$prefix/$catalog" ] &&
       [ -f "$managed/index.html" ] && [ -s "$managed/index.html" ]; then
        [ "$#" = 1 ] || fail "При обновлении шаблон не указывают."
        if [ -f "$dedicated/managed" ]; then
            [ ! -s "$shared" ] || fail 'Обнаружены две конфигурации Manager. Проверьте lighttpd.'
            kind=dedicated
        elif [ -s "$shared" ] && [ ! -e "$dedicated" ] && [ ! -e "$unit" ]; then
            kind=shared
        else
            fail 'Найдены файлы Manager, но не удалось определить службу панели. Проверьте конфигурацию lighttpd.'
        fi
        echo 'XKeen Manager уже установлен.'
        while :; do
            if [ -f "$prefix/$first_state" ]; then
                echo '1. Настройка первого VPN в браузере'
            else
                echo '1. Обновить XKeen Manager с сохранением настроек'
            fi
            echo '2. Удалить XKeen Manager с резервной копией'
            printf '%s ' '0. Выход. Введите номер и нажмите Enter [0]:'
            IFS= read -r selection || selection=''
            case "$selection" in
                1)
                    if [ -f "$prefix/$first_state" ]; then
                        [ "$kind" = dedicated ] || fail 'Нужна выделенная панель Manager.'
                        echo 'Панель уже установлена. Сохраняю пароль, сертификат, адрес, порт и расписание.'
                        . "$package/tools/first-vpn.sh"
                        finish_first_vpn
                        sh "$package/tools/https.sh" check 9>&- 7>&- ||
                            fail 'Не прошла проверка панели. Данные VPN сохранены.'
                        first_vpn_https_hint
                        exit 0
                    fi
                    action=update
                    return 0 ;;
                2)
                    if [ "$kind" = dedicated ]; then
                        exec sh "$package/uninstall.sh" --auto
                    fi
                    echo 'Общий lighttpd. Скрипт перенесёт файлы программы в резервную копию.'
                    echo 'Данные Manager останутся на месте. Маршрут панели и cron нужно отключить вручную.'
                    printf '%s ' 'Введите REMOVE и нажмите Enter для удаления. Enter без ввода — отмена:'
                    IFS= read -r approval || approval=''
                    [ "$approval" = REMOVE ] || { echo 'Удаление отменено.'; exit 0; }
                    exec sh "$package/uninstall.sh" ;;
                0|'') echo 'Выход без изменений.'; exit 0 ;;
                *) echo 'Введите 1, 2 или 0.' ;;
            esac
        done
    fi

    # A previous attempt can leave an empty directory tree before publishing.
    # Do not silently overwrite saved state or an incomplete installation.
    for name in "$prefix/$manager" "$managed"; do
        [ -e "$name" ] || continue
        [ -d "$name" ] || fail "Неожиданный файл: $name"
        contents=$(find "$name" -mindepth 1 ! -type d -print) || fail "Не удалось проверить $name"
        [ -z "$contents" ] || fail "В $name остались файлы Manager. Проверьте резервную копию и используйте ручное обновление."
    done
    for name in "$dedicated" "$web_state" "$unit"; do
        [ ! -e "$name" ] || fail "Обнаружена неполная установка. Проверьте $name."
    done
    action=install
    echo 'XKeen Manager не установлен. Начинаю проверку перед установкой.'
}

prepare_auto() {
    [ "$prefix" != /opt ] || [ "$(id -u)" = 0 ] || fail 'Требуется root Entware.'
    select_action "$@"
    [ -x "$prefix/bin/opkg" ] || fail 'Требуется Entware с opkg.'
    [ -x "$prefix/sbin/xkeen" ] && [ -x "$prefix/sbin/xray" ] &&
        [ -d "$assets" ] && [ -s "$live" ] || fail 'Сначала установите XKeen с ядром Xray.'
    [ "$(date +%Y)" -ge 2025 ] || fail 'Проверьте время на роутере.'
    free=$(df -k "$prefix" | awk 'END {print $(NF-2)}')
    case "$free" in ''|*[!0-9]*) fail 'Не удалось определить свободное место.';; esac
    [ "$free" -ge 32768 ] || fail 'Свободно менее 32 МиБ на /opt.'
    if [ -s "$shared" ]; then
        [ ! -e "$dedicated" ] || fail 'Обнаружены два маршрута Manager. Проверьте lighttpd.'
        echo 'Сохраняю штатную службу lighttpd и проверяю существующий HTTPS.'
    elif [ -f "$dedicated/managed" ]; then
        [ -x "$unit" ] && [ -s "$web_state/settings" ] || fail 'Проверьте службу и сертификат Manager.'
    else
        for f in "$dedicated" "$web_state" "$unit"; do
            [ ! -e "$f" ] && [ ! -L "$f" ] || fail "Конфликт с существующим файлом: $f"
        done
        new_web=yes
        # The stock document root may expose the Manager scripts as static files.
        if [ -f "$prefix/etc/.xkm-factory-web" ]; then
            if pidof lighttpd >/dev/null; then fail "Обнаружена активная сторонняя служба lighttpd."; fi
            grep -q '^ENABLED=no$' "$prefix/etc/init.d/S80lighttpd" ||
                fail 'Проверьте штатный запуск lighttpd.'
        elif [ -e "$prefix/etc/lighttpd/lighttpd.conf" ] || [ -x "$prefix/sbin/lighttpd" ] ||
             [ -e "$prefix/etc/init.d/S80lighttpd" ]; then
            fail 'Обнаружен сторонний lighttpd. Для общего сервера используйте ручную установку.'
        fi
    fi
    if command -v jq >/dev/null; then
        validate_input "$@"
    fi
    dependencies
    printf 'XKeen Manager: %s. Свободно %s КиБ.\n' "$action" "$free"
    printf 'Недостающие пакеты Entware:%s\n' "${missing:- нет}"
    if [ -n "$missing" ]; then
        echo 'Устанавливаю недостающие пакеты автоматически. При откате они сохранятся.'
        "$prefix/bin/opkg" update || fail 'Ошибка обновления списков Entware.'
        if [ "$new_web" = yes ] && [ ! -x "$prefix/sbin/lighttpd" ]; then
            # Disable only the vendor unit delivered by this invocation. Do not
            # call stop/restart on any pre-existing lighttpd instance.
            IPKG_NO_SCRIPT=1 "$prefix/bin/opkg" install lighttpd || fail 'Ошибка установки lighttpd.'
            factory=$prefix/etc/init.d/S80lighttpd
            [ -f "$factory" ] && [ ! -L "$factory" ] && grep -q '^ENABLED=yes$' "$factory" ||
                fail 'Неизвестный автозапуск lighttpd. Проверьте конфигурацию Entware.'
            sed 's/^ENABLED=yes$/ENABLED=no/' "$factory" > "$factory.xkm"
            chmod 755 "$factory.xkm"
            mv -f "$factory.xkm" "$factory"
            : > "$prefix/etc/.xkm-factory-web"
            if pidof lighttpd >/dev/null; then
                fail 'Штатный lighttpd уже запущен. Перед продолжением проверьте его назначение.'
            fi
            missing=$(printf '%s\n' "$missing" | sed 's/ lighttpd / /;s/ lighttpd$//')
        fi
        if [ -n "$missing" ]; then
            "$prefix/bin/opkg" install $missing || fail 'Не удалось установить зависимости Entware.'
        fi
        hash -r
        dependencies
        [ -z "$missing" ] || fail "После opkg отсутствуют:$missing"
    fi
    protocols=$(curl -q -V) || fail 'Проверьте curl.'
    printf '%s\n' "$protocols" | grep -iw https >/dev/null || fail 'curl не поддерживает HTTPS.'
    printf '%s\n' "$protocols" | grep -iw smtp >/dev/null || echo 'Почта недоступна: нужен curl с SMTP.'
    validate_input "$@"
    if [ "$new_web" = no ]; then
        sh "$package/tools/https.sh" check || fail 'Проверьте прежний HTTPS. Настройки входа сохранены.'
    fi
}

# Strict decimal RFC1918 addresses only; embedded newlines cannot enter the config.
valid_ip() {
    printf '%s\n' "$1" | awk -F. '
        NR!=1 || NF!=4 {exit 1}
        {for(i=1;i<=4;i++) if($i !~ /^[0-9]+$/ || length($i)>3 || $i>255 || (length($i)>1 && $i~/^0/)) exit 1}
        !($1==10 || ($1==172 && $2>=16 && $2<=31) || ($1==192 && $2==168)) || $4==0 || $4==255 {exit 1}'
}

choose_listener() {
    # Never infer the address from the WAN default route.
    lan=$(ip -4 -o addr show scope global | awk '{split($4,a,"/");print a[1]}')
    suggested=$(printf '%s\n' "${SSH_CONNECTION:-}" | awk '{print $3}')
    printf 'Локальные адреса: %s\n' "$lan"
    printf 'IP домашней сети [%s]: ' "$suggested"
    IFS= read -r address || fail 'Ввод прерван.'
    address=${address:-$suggested}
    printf '%s\n' "$lan" | grep -Fxq -- "$address" || fail 'Выберите адрес интерфейса роутера.'
    valid_ip "$address" || fail 'Требуется частный IPv4.'
    echo 'Новая панель работает по HTTPS. Доступ по HTTP для неё не предусмотрен.'
    https_port || fail 'Установка отменена.'
    printf 'Адрес панели: https://%s:%s/xkeen-manager/\n' "$address" "$port"
    # Generate a random admin password on request, never log it or put it in argv.
    password=''
    # Always restore the terminal on HUP/INT while reading the password.
    if [ -t 0 ]; then
        command -v stty >/dev/null || fail 'Нужна утилита stty.'
        echo_mode=$(stty -g)
        while :; do
            printf 'Пароль admin (6–128 символов, Enter — сгенерировать): '
            stty -echo
            IFS= read -r password || fail 'Ввод прерван.'
            if [ -n "$password" ]; then
                printf '\nПовторите пароль: '
                IFS= read -r repeat || fail 'Ввод прерван.'
            fi
            stty "$echo_mode"
            printf '\n'
            [ -n "$password" ] || break
            if [ "$password" != "$repeat" ]; then
                echo 'Пароли различаются. Введите пароль ещё раз.'
                continue
            fi
            if [ "${#password}" -lt 6 ] || [ "${#password}" -gt 128 ]; then
                echo 'Нужно 6–128 символов. Повторите ввод.'
                continue
            fi
            case "$password" in
                *'\'*|*'"'*|*[![:print:]]*)
                    echo 'Используйте печатные символы без двойных кавычек и обратного слеша.'
                    continue ;;
            esac
            break
        done
        unset repeat
        echo_mode=''
    fi
    if [ -z "$password" ]; then
        password=$(openssl rand -hex 14)
        printf 'Сохраните пароль admin: %s\n' "$password"
        confirm 'Пароль сохранён?' || fail 'Отменено.'
    fi
    digest=$(printf 'admin:XKeen Manager:%s' "$password" | openssl dgst -sha256 -r | awk '{print $1}')
    [ "${#digest}" -eq 64 ] || fail 'Не удалось создать пароль.'
}

# Install the daemon separately from the common document root and default unit.
create_web() {
    mkdir -p "$prefix/var/log" "$prefix/etc/init.d"
    mkdir "$dedicated"
    web_created=yes
    mkdir "$dedicated/conf.d" "$dedicated/empty"
    mkdir "$web_state"
    state_created=yes
    : > "$dedicated/managed"
    printf 'admin:XKeen Manager:%s\n' "$digest" > "$dedicated/users"
    cat > "$dedicated/lighttpd.conf" <<EOF
server.modules = ( "mod_alias", "mod_auth", "mod_authn_file", "mod_cgi", "mod_openssl" )
server.document-root = "$dedicated/empty"
alias.url = ( "/xkeen-manager/" => "$managed/" )
server.pid-file = "$prefix/var/run/xkm-web.pid"
server.errorlog = "$prefix/var/log/xkm-web.log"
server.upload-dirs = ( "$prefix/tmp" )
server.max-request-size = 8192
index-file.names = ( "index.html" )
mimetype.assign = ( ".html" => "text/html; charset=utf-8", ".js" => "text/javascript", ".css" => "text/css", ".png" => "image/png", ".svg" => "image/svg+xml" )
static-file.exclude-extensions = ( ".cgi", ".sh" )
auth.backend = "htdigest"
auth.backend.htdigest.userfile = "$dedicated/users"
auth.require = ( "/" => ( "method" => "digest", "realm" => "XKeen Manager", "algorithm" => "SHA-256", "require" => "user=admin" ) )
include "$dedicated/conf.d/99-xkeen-manager.conf"
include "$dedicated/conf.d/zz-xkm-https.conf"
EOF
    cat > "$dedicated/conf.d/99-xkeen-manager.conf" <<EOF
server.bind = "$address"
server.port = $port
EOF
    cp "$package/tools/xkm-web.sh" "$unit"
    chmod 755 "$unit"
    sh "$package/tools/https.sh" bootstrap 9>&- 7>&- 6>&-
    # Verify a real authenticated CGI response, not only a 401 challenge.
    url="https://$address:$port/xkeen-manager/"
    reply=$(printf 'user = "admin:%s"\n' "$password" |
        curl -q --config - --digest --noproxy '*' -fsS --max-time 10 --cacert "$web_state/ca.pem" \
            -H 'X-XKeen-Manager: 1' "${url}failover-notifications.cgi") || fail 'Ошибка входа по HTTPS.'
    printf '%s' "$reply" | jq -e 'type == "object" and .writable == true' >/dev/null ||
        fail 'CGI не подтвердил HTTPS.'
    unset reply
}

read_cron() {
    if LC_ALL=C "$prefix/bin/crontab" -l > "$1" 2>"$work/cron.err"; then
        [ ! -s "$work/cron.err" ] || fail 'Проверьте предупреждение crontab.'
    else
        [ ! -s "$cronfile" ] && grep -qi 'no crontab' "$work/cron.err" ||
            fail 'Не удалось прочитать crontab Entware.'
        : > "$1"
    fi
}

prepare_schedule() {
    cron_init=''
    for daemon in cron crond; do
        [ -x "$prefix/sbin/$daemon" ] || continue
        for init in "$prefix"/etc/init.d/S[0-9][0-9]"$daemon"; do
            [ -x "$init" ] || continue
            [ -z "$cron_init" ] || fail 'Найдены две службы cron Entware. Уточните расписание.'
            cron_init=$init
            cron_name=$daemon
        done
    done
    [ -n "$cron_init" ] && ! grep -Eq '^ENABLED=(no|0)' "$cron_init" ||
        fail 'Нет включённой службы cron Entware.'
    [ ! -L "$cronfile" ] || fail 'Проверьте ссылку crontab.'
    read_cron "$work/root.before"
    cp "$work/root.before" "$work/root.after"
    [ ! -s "$work/root.before" ] || [ "$(tail -c 1 "$work/root.before" | wc -l)" -eq 1 ] ||
        fail 'Нет переноса строки в конце crontab. Проверьте расписание.'
    for job in failover autocheck traffic; do
        case "$job" in
            failover) interval='* * * * *';;
            autocheck) interval='* * * * *';;
            traffic) interval='*/5 * * * *';;
        esac
        path="/opt/$manager/$job.sh"
        count=$(awk -v cmd="$path" '
            /^[[:space:]]*#/ { next }
            { sub(/[[:space:]]+#.*/, ""); for(i=1;i<=NF;i++) if($i==cmd) {n++;break} }
            END{print n+0}' "$work/root.before")
        case "$count" in
            0) if [ "$job" = autocheck ]; then path="$path --tick"; fi
               printf '%s %s >/dev/null 2>&1 # xkm-auto\n' "$interval" "$path" >> "$work/root.after";;
            1) if [ "$job" = autocheck ]; then upgrade_autocheck; fi
               echo "Сохранено расписание: $job";;
            *) fail "В crontab несколько заданий $job. Проверьте вручную.";;
        esac
    done
}

# Only migrate our exact default entry. Preserve user-defined schedules.
upgrade_autocheck() {
    awk '
        $0=="0 * * * * /opt/etc/xkeen-manager/autocheck.sh >/dev/null 2>&1 # xkm-auto" {
            $0="* * * * * /opt/etc/xkeen-manager/autocheck.sh --tick >/dev/null 2>&1 # xkm-auto"
        }
        {print}
    ' "$work/root.after" > "$work/root.next"
    mv "$work/root.next" "$work/root.after"
}

activate_schedule() {
    if ! pidof "$cron_name" >/dev/null; then
        "$cron_init" start 6>&- 7>&- 9>&- || fail 'Не запущен cron Entware.'
        cron_started=yes
        pidof "$cron_name" >/dev/null || fail 'Проверьте службу cron.'
    fi
    publish_schedule
}

publish_schedule() {
    if ! cmp -s "$work/root.before" "$work/root.after"; then
        read_cron "$work/root.now"
        cmp -s "$work/root.before" "$work/root.now" || fail 'Расписание изменилось во время установки.'
        # A writer can fail after replacing the file. Check what actually survived.
        cron_attempted=yes
        "$prefix/bin/crontab" "$work/root.after" || fail 'Ошибка записи crontab.'
        "$prefix/bin/crontab" -l > "$work/root.now"
        cmp -s "$work/root.now" "$work/root.after" || fail 'Проверка crontab не пройдена.'
    fi
}

auto_finish() {
    if [ -n "$echo_mode" ]; then stty "$echo_mode" || echo "stty: проверьте эхо терминала" >&2; fi
    [ "$committed" = no ] || return 0
    restore_failed=0
    if [ "$cron_attempted" = yes ]; then
        # Run read_cron in a subshell: a read error must not abort file rollback.
        if ! (read_cron "$work/root.now"); then
            restore_failed=1
        elif cmp -s "$work/root.before" "$work/root.now"; then
            :
        elif cmp -s "$work/root.after" "$work/root.now"; then
            "$prefix/bin/crontab" "$work/root.before" || :
            (read_cron "$work/root.now") &&
                cmp -s "$work/root.before" "$work/root.now" || restore_failed=1
        else
            # Preserve a concurrent edit and leave backups for manual recovery.
            restore_failed=1
        fi
        if [ "$restore_failed" = 1 ]; then
            printf 'Cannot verify crontab rollback. Original: %s\n' "$work/root.before" >&2
        fi
    fi
    if [ "$cron_started" = yes ]; then "$cron_init" stop || restore_failed=1; fi
    if [ "$web_created" = yes ]; then
        [ "$dedicated" = "$prefix/etc/xkm-web" ] && [ "$web_state" = "$prefix/etc/xkeen-manager-https" ] || return 1
        if [ -x "$unit" ]; then "$unit" stop || return 1; fi
        rm -f "$unit" || return 1
        rm -rf "$dedicated" || return 1
        if [ "$state_created" = yes ]; then rm -rf "$web_state" || return 1; fi
    fi
    return "$restore_failed"
}

# Run the same HTTPS requests as a signed-in browser, with credentials on
# stdin only. A 401 challenge or a static HTML response cannot pass as JSON.
check_panel() (
    set +x
    set -eu
    case "$url" in
        https://*) echo "Проверяю локальный HTTPS $url" ;;
        *) echo 'Проверьте HTTPS-адрес Manager.' >&2; return 1 ;;
    esac
    # Only a new installation has the password entered in this process.
    panel_pass=${password:?}
    case "$panel_pass" in *'\'*|*'"'*|*[![:print:]]*) echo 'Проверьте символы пароля.'; return 1;; esac
    if [ -e "$prefix/$first_state" ]; then
        targets="first-run.cgi"
    else
        targets="index.html profiles.cgi routing-v140.cgi sources-v140.cgi routing-profiles-v140.cgi"
    fi
    umask 077
    report=$(mktemp "$prefix/tmp/xkm-http.XXXXXX") || return 1
    trap 'rm -f "$report"' EXIT
    trap 'exit 1' HUP INT TERM
    for target in $targets; do
        status=$(printf 'user = "admin:%s"\n' "$panel_pass" |
            curl -q --config - --digest --noproxy '*' -sS --max-time 20 --cacert "$web_state/ca.pem" \
                -H 'X-XKeen-Manager: 1' -o "$report" -w '%{http_code}' "$url$target") ||
            {
                case "$?" in
                    7) echo "TCP: подключение к $url отклонено. Проверьте порт и lighttpd." >&2 ;;
                    28) echo "Истекло время ожидания $url$target. Проверьте доступ из домашней сети." >&2 ;;
                    35|60) echo "Ошибка TLS на $url. Проверьте сертификат, адрес и время." >&2 ;;
                    *) echo "Не удалось подключиться к $target по HTTPS. Проверьте службу и сертификат." >&2 ;;
                esac
                return 1
            }
        [ "$status" = 200 ] || { echo "Панель: $target — HTTP $status. Проверьте вход admin и службу CGI." >&2; return 1; }
        case "$target" in
            index.html) grep -Fq '<title>XKeen Manager' "$report" ;;
            first-run.cgi) grep -Fq 'id="wizard"' "$report" ;;
            profiles.cgi) jq -e 'type=="array"' "$report" >/dev/null ;;
            routing-v140.cgi) jq -e '.options.mode | type=="string"' "$report" >/dev/null ;;
            routing-profiles-v140.cgi) jq -e '.profiles|type=="array"' "$report" >/dev/null ;;
            sources-v140.cgi) jq -e '.installed | type=="array" and length>0' "$report" >/dev/null ;;
        esac || { echo "Панель: $target не вернул ожидаемые данные. Проверьте журнал lighttpd." >&2; return 1; }

    done
    if [ -f "$prefix/$first_state" ]; then
        echo 'Мастер первого подключения отвечает по HTTPS.'
        first_vpn_https_hint
    else
        echo 'Панель проверена по HTTPS: VPN-профили, маршрутизация, источники и профили маршрутизации.'
    fi
)

# Run only after committing Manager. Keep listeners local and preserve the
# operator's policy levels: Xray replaces policy rather than merging its fields.
configure_local_stats() (
    set -eu
    set +x
    set +f
    umask 077
    dir=$prefix/etc/xray/configs
    stats_file=$dir/98_xkm-stats.json
    library=$prefix/etc/xkeen-manager/v140
    engine=$prefix/sbin/xray
    control=$prefix/sbin/xkeen
    [ ! -e "$prefix/$first_state" ] || exit 0
    [ -x "$control" ] && [ -x "$engine" ] || exit 0
    input=$dir/06_policy.json
    [ -s "$input" ] && [ ! -L "$input" ] || {
        echo 'Статистику настроить не удалось. Проверьте файл 06_policy.json.'
        exit 0
    }
    if sample=$(timeout 4 "$engine" api statsquery --server=127.0.0.1:10085 -pattern 'outbound>>>vless-reality>>>traffic>>>' 9>&- 2>/dev/null); then
        if printf '%s' "$sample" | jq -e '(.stat|map(.name)) as $names |
            all(("uplink","downlink"); . as $direction | $names |
                index("outbound>>>vless-reality>>>traffic>>>"+$direction)!=null)' >/dev/null 2>&1; then
            echo 'Статистика уже включена.'
        else
            echo 'Xray отвечает, но нет данных о трафике VPN. Проверьте настройки статистики Xray.'
        fi
        exit 0
    fi
    [ ! -e "$stats_file" ] && [ ! -L "$stats_file" ] || {
        echo 'Файл 98_xkm-stats.json уже есть. Проверьте запуск Xray.'
        exit 0
    }
    exec 9>>"$prefix/var/run/xkeen-manager.flock"
    flock -n 9 || { echo 'Manager занят. Повторите запуск.'; exit 1; }
    scratch=$(mktemp -d "$prefix/tmp/xkm-stats.XXXXXX")
    published=no
    restart=no
    cleanup_stats() {
        rc=$?
        trap - EXIT INT TERM HUP
        if [ "$published" = yes ] && [ "$stats_file" -ef "$scratch/fragment" ]; then
            rm -f "$stats_file" || echo 'Проверьте удаление 98_xkm-stats.json.' >&2
            if [ "$restart" = yes ]; then
                XKEEN_FOREGROUND=1 "$control" -restart 9>&- > "$scratch/restore" 2>&1 &&
                    pidof xray >/dev/null || echo 'Не удалось подтвердить восстановление Xray. Проверьте xkeen -status.' >&2
            fi
        fi
        rm -rf "$scratch"
        exit "$rc"
    }
    trap cleanup_stats EXIT
    trap 'exit 1' INT TERM HUP
    stop_stats() { echo "$1" >&2; exit 1; }
    previous=$(pidof xray || :)
    case "$previous" in ''|*' '*) stop_stats 'Для статистики нужен один работающий процесс Xray. Проверьте запуск XKeen.' ;; esac
    listeners=$(netstat -lnt) || stop_stats 'Не удалось проверить локальный порт статистики.'
    if printf '%s\n' "$listeners" | awk '$1~/^tcp/ && $4~/:10085$/ {seen=1} END{exit !seen}'; then
        stop_stats 'Порт 10085 уже занят. Проверьте существующий API Xray.'
    fi
    . "$library/backend/xray-config-snapshot.sh"
    mkdir "$scratch/configs" || stop_stats 'Не удалось создать временную папку.'
    copy_xray_config_snapshot "$dir" "$scratch/configs" 98_xkm-stats.json "$scratch/live" ||
        stop_stats 'Не удалось сохранить снимок конфигурации Xray.'
    . "$library/backend/stats-setup.sh"
    xkm_stage_stats "$scratch/configs" "$scratch" "$library" "$engine" "$prefix/etc/xray/dat" || exit 1
    rm "$scratch/configs/98_xkm-stats.json" || exit 1
    xray_config_snapshot_matches "$dir" "$scratch/configs" 98_xkm-stats.json "$scratch/live" &&
        [ "$(pidof xray || :)" = "$previous" ] || stop_stats 'Настройки Xray изменились. Повторите запуск.'
    [ ! -e "$stats_file" ] && [ ! -L "$stats_file" ] || stop_stats 'Имя файла статистики занято.'
    echo 'Чтобы работала статистика, добавляю файл 98_xkm-stats.json. VPN прервётся на несколько секунд.'
    published=yes
    ln "$scratch/fragment" "$stats_file" || stop_stats 'Не удалось добавить файл 98_xkm-stats.json.'
    restart=yes
    XKEEN_FOREGROUND=1 "$control" -restart 9>&- > "$scratch/restart" 2>&1 || stop_stats 'Не удалось запустить XKeen. Возвращаю прежние настройки.'
    for attempt in 1 2 3 4 5; do
        sleep 2
        current=$(pidof xray || :)
        if [ -n "$current" ] && [ "$current" != "$previous" ] &&
            timeout 4 "$engine" api statsquery --server=127.0.0.1:10085 -pattern 'outbound>>>vless-reality>>>traffic>>>' 9>&- > "$scratch/sample" 2>/dev/null &&
            jq -e '(.stat|map(.name)) as $names |
                all(("uplink","downlink"); . as $direction | $names | index("outbound>>>vless-reality>>>traffic>>>"+$direction)!=null)' "$scratch/sample" >/dev/null 2>&1 &&
            [ "$(pidof xray || :)" = "$current" ]; then
            published=no
            echo 'Статистика включена.'
            "$prefix/etc/xkeen-manager/traffic.sh" --locked > "$prefix/var/log/xkeen-manager-traffic.log" 2>&1 ||
                echo 'Проверьте журнал xkeen-manager-traffic.log после очередного сбора.'
            exit 0
        fi
    done
    stop_stats 'Не удалось включить статистику. Возвращаю прежние настройки XKeen.'
)
