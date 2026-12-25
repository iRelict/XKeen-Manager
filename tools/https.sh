#!/bin/sh
# Invoked via sh install.sh https. Only manages its own include and the dedicated
# Manager port. Do not source lighttpd files or shell code from saved settings.
set -eu
umask 077
fail() { printf 'Ошибка: %s\n' "$*" >&2; exit 1; }
ask() {
    printf '%s' "$1"
    IFS= read -r answer || fail 'Ввод прерван.'
    answer=${answer:-${2:-}}
}
. "$(dirname "$0")/prompts.sh"

root=$(CDPATH= cd -- "${XKM_OPT_DIR:-/opt}" && pwd)
export PATH="$root/sbin:$root/bin:$PATH"
dir=$root/etc/lighttpd
private=no
if [ -f "$root/etc/xkm-web/managed" ]; then
    dir=$root/etc/xkm-web
    private=yes
fi
main=$dir/lighttpd.conf
panel=$dir/conf.d/99-xkeen-manager.conf
tls=$dir/conf.d/zz-xkm-https.conf
set_service() {
    for init in "$root"/etc/init.d/S[0-9][0-9]lighttpd; do
        if [ -x "$init" ]; then service=$init; return 0; fi
    done
    fail 'Не найдена служба lighttpd в /opt/etc/init.d.'
}
if [ "$private" = yes ]; then
    service=$root/etc/init.d/S89xkm-web
else
    set_service
fi
state=$root/etc/xkeen-manager-https
wrapper=$dir/xkm-https-cgi.sh
challenge=$dir/xkm-https-confirm
backup=$root/var/backups/xkm-https
mode=${1:-setup}
case "$mode" in bootstrap|setup|check|renew|close-http|rollback) ;; *) fail 'Допустимо: setup, check, renew, close-http, rollback.';; esac
[ "$#" -le 1 ] || fail 'Укажите одно действие.'
mkdir -p "$root/var/run"
exec 8>>"$root/var/run/xkm-https.lock"
flock -n 8 || fail 'Мастер уже запущен.'
[ -f "$main" ] && [ -d "$dir/conf.d" ] && [ -x "$service" ] && [ -x "$root/sbin/lighttpd" ] ||
    fail 'Проверьте установку lighttpd, каталог conf.d и скрипт запуска lighttpd.'
[ -s "$root/share/www/xkeen-manager/failover-notifications.cgi" ] || fail 'Сначала установите Manager.'
for f in "$tls" "$panel" "$state" "$backup" "$wrapper" "$challenge"; do
    [ ! -L "$f" ] || fail "Обнаружена символическая ссылка: $f"
done
require_openssl() {
    if ! command -v openssl >/dev/null; then
        fail 'Нужен OpenSSL. Выполните opkg install openssl-util и повторите sh install.sh https.'
    fi
}
for tool in curl awk grep sed; do
    command -v "$tool" >/dev/null || fail "Не найден $tool. См. HTTPS.md."
done

valid_ip() {
    printf '%s\n' "$1" | awk -F. '
        NR!=1 || NF!=4 {exit 1}
        {for (i=1;i<=4;i++) if ($i !~ /^[0-9]+$/ || length($i)>3 || $i>255 || (length($i)>1 && $i~/^0/)) exit 1}
        !($1==10 || ($1==172 && $2>=16 && $2<=31) || ($1==192 && $2==168)) || $4==0 || $4==255 {exit 1}'
}
valid_port() {
    case "$1" in ''|0*|*[!0-9]*|??????*) return 1;; esac
    [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}
setting() {
    awk -v key="$1" '$1==key && $2=="=" {gsub(/"/,"",$3); v=$3; n++} END {if(n==1) print v}' "$panel"
}
check_conf() { "$root/sbin/lighttpd" -tt -f "$main"; }
# Never send credentials in this probe. Check both the page and the CGI.
probe() {
    resources='failover-notifications.cgi'
    if [ "$mode" = check ]; then
        if [ -f "$root/etc/xkeen-manager/first-run.pending" ]; then
            resources="$resources first-run.cgi"
        else
            resources="$resources index.html profiles.cgi routing-v140.cgi sources-v140.cgi routing-profiles-v140.cgi"
        fi
    fi
    for resource in '' $resources; do
        status=$(curl -q --noproxy '*' -sS --connect-timeout 3 --max-time 8 -o /dev/null \
            -w '%{http_code}' "$@" "$url$resource") || return 1
        [ "$status" = 401 ] || return 1
    done
}
fingerprint() {
    fp=$(openssl x509 -in "$state/ca.pem" -noout -fingerprint -sha256) || fail 'Не удалось прочитать сертификат.'
    printf 'SHA-256: %s\n' "${fp#*=}"
}
show_info() {
    printf 'Панель: %s\n' "$url"
    printf 'Для Windows: .\\Trust-XKeen.ps1 -Router %s\n' "$ip"
    printf 'Публичный сертификат: /opt/etc/xkeen-manager-https/ca.pem\n'
    fingerprint
    expires=$(openssl x509 -in "$state/server.pem" -noout -enddate)
    printf 'Сертификат панели действует до %s\n' "${expires#*=}"
    printf '%s\n' 'Войдите в панель и раскройте уведомления. Проверьте зелёную строку «HTTPS подтверждён».'
    if [ "$private" = yes ]; then
        echo 'Включён только HTTPS.'
    elif [ "$kind" = dual ]; then
        printf 'После проверки входа: sh install.sh https close-http (HTTP %s)\n' "$old"
    else
        printf 'Прежний порт HTTP %s закрыт.\n' "$old"
    fi
}

# Preserve externally managed TLS, including pre-wizard installations.
printf '%s\n' 'XKeen Manager · HTTPS'
if [ "$mode" = bootstrap ]; then
    [ "$private" = yes ] && [ ! -e "$state/settings" ] && [ ! -e "$tls" ] ||
        fail 'Нужна новая выделенная служба Manager.'
    ip=$(setting server.bind)
    port=$(setting server.port)
    valid_ip "$ip" && valid_port "$port" && [ "$port" -ge 1024 ] || fail 'Проверьте адрес панели.'
    old=$port
    kind=only
    mode=setup
    url="https://$ip:$port/xkeen-manager/"
elif [ ! -f "$state/settings" ]; then
    [ "$mode" = setup ] || [ "$mode" = check ] || fail 'Мастер ещё не настраивал HTTPS.'
    ip=$(setting server.bind 2>/dev/null || :)
    old=$(setting server.port 2>/dev/null || :)
    if grep -Eq '^[[:space:]]*ssl\.engine[[:space:]]*=[[:space:]]*"enable"' "$main" "$dir"/conf.d/*.conf; then
        printf '%s\n' 'Обнаружена существующая конфигурация TLS. Сертификаты сохранены.'
        port=$old
        if [ "$mode" = setup ]; then
            ask "Адрес панели [$ip]: " "$ip"; ip=$answer
            ask "Порт HTTPS [$old]: " "$old"; port=$answer
        fi
        valid_ip "$ip" && valid_port "$port" || fail 'Проверьте адрес и порт.'
        url="https://$ip:$port/xkeen-manager/"
        check_conf || fail 'Ошибка конфигурации lighttpd.'
        # Older installations may keep just the public leaf on the router.
        # Let curl verify the exact local anchor, IP and lifetime, without -k.
        anchor=''
        for cert in "$dir/xkeen-manager-https/ca.pem" "$dir/xkeen-manager-https/cert.pem"; do
            if [ -s "$cert" ]; then anchor=$cert; break; fi
        done
        if [ -n "$anchor" ]; then
            probe --cacert "$anchor" || fail "Проверьте сертификат и авторизацию: $url"
        else
            probe || fail "Проверьте доверие к существующему сертификату на роутере и вход: $url"
        fi
        printf 'HTTPS работает, вход защищён: %s\n' "$url"
        exit 0
    fi
    [ "$mode" = setup ] || fail 'HTTPS ещё не настроен.'
    [ -s "$panel" ] || fail 'Нужен действующий защищённый паролем маршрут lighttpd. См. HTTPS.md.'
    require_openssl
    [ ! -e "$wrapper" ] && [ ! -e "$challenge" ] && [ ! -e "$tls" ] && { [ ! -e "$state" ] || [ -f "$state/owned" ]; } || fail 'Обнаружены файлы предыдущей настройки. Проверьте резервную копию.'
    valid_ip "$ip" && valid_port "$old" || fail 'Требуется server.bind с локальным IPv4 и server.port в 99-xkeen-manager.conf.'
    url="http://$ip:$old/xkeen-manager/"
    probe || fail 'Проверьте адрес и аутентификацию панели (ожидается HTTP 401).'
    command -v netstat >/dev/null || fail 'Нужна утилита netstat.'
    printf 'Адрес домашней сети: %s (из lighttpd)\n' "$ip"
    https_port "$old" || exit 0
    url="https://$ip:$port/xkeen-manager/"
    kind=dual
    confirm "Включить $url и перезапустить lighttpd? HTTP пока сохранится." || exit 0
else
    require_openssl
    read -r ip port old kind < "$state/settings"
    valid_ip "$ip" && valid_port "$port" && valid_port "$old" || fail 'Некорректный адрес в настройках.'
    case "$kind" in dual|only) ;; *) fail 'Неизвестный режим TLS.';; esac
    url="https://$ip:$port/xkeen-manager/"
    [ -f "$tls" ] && [ -f "$panel" ] || fail 'Конфигурация lighttpd была удалена.'
    if [ "$mode" != rollback ]; then
        [ "$(setting server.bind)" = "$ip" ] || fail 'Проверьте адрес lighttpd. Изменился IP панели.'
    fi
    if [ "$mode" = setup ] || [ "$mode" = check ]; then
        if ! openssl x509 -checkend 2592000 -noout -in "$state/server.pem" >/dev/null; then
            if [ "$mode" = setup ]; then mode=renew
            else fail 'Пора продлить: sh install.sh https renew'; fi
        else
            check_conf && probe --cacert "$state/ca.pem" || fail 'Проверьте lighttpd, сертификат и авторизацию.'
            show_info
            exit 0
        fi
    fi
    if [ "$mode" = close-http ]; then
        [ "$kind" = dual ] || { echo 'HTTP уже закрыт.'; exit 0; }
        probe --cacert "$state/ca.pem" || fail 'HTTPS недоступен.'
        [ "$(setting server.port)" = "$old" ] && [ "$(setting server.bind)" = "$ip" ] ||
            fail 'Изменилась конфигурация HTTP.'
        printf 'Проверьте вход admin и зелёную строку в «Уведомлениях»: %s\n' "$url"
        [ -s "$challenge" ] || fail 'Нет кода подтверждения. Проверьте конфигурацию.'
        # TLS becomes the default listener when we retire the dedicated web port.
        for cfg in "$main" "$dir"/conf.d/*.conf; do
            [ "$cfg" != "$tls" ] && [ -f "$cfg" ] || continue
            if grep -Eq '^[[:space:]]*\$SERVER\["socket"\]' "$cfg"; then
                fail 'У lighttpd есть другие слушатели. Закрытие общего HTTP требует ручной проверки.'
            fi
        done
        ask "Если порт $old выделен только Manager, введите код из панели (Enter — отмена): "
        [ -n "$answer" ] || exit 0
        [ "$answer" = "$(cat "$challenge")" ] || fail 'Неверный код. HTTP сохранён.'
        kind=only
    fi
fi
# Record only wizard-owned files. Never copy the user database or CA signing key.
snapshot() {
    mkdir -p "$1"
    cp -p "$panel" "$1/panel"
    if [ -f "$wrapper" ]; then cp -p "$wrapper" "$1/cgi.sh"; fi
    if [ -f "$challenge" ]; then cp -p "$challenge" "$1/code"; fi
    if [ -f "$tls" ]; then cp -p "$tls" "$1/include"; fi
    for name in settings last server.pem server.key; do
        if [ -f "$state/$name" ]; then cp -p "$state/$name" "$1/$name"; fi
    done
}
restore() {
    if ! cmp -s "$1/panel" "$panel"; then
        cp -p "$1/panel" "$panel" || return 1
    fi
    if [ -f "$1/cgi.sh" ]; then cp -p "$1/cgi.sh" "$wrapper" || return 1
    else rm -f "$wrapper" || return 1; fi
    if [ -f "$1/code" ]; then cp -p "$1/code" "$challenge" || return 1
    else rm -f "$challenge" || return 1; fi
    if [ -f "$1/include" ]; then cp -p "$1/include" "$tls" || return 1
    else rm -f "$tls" || return 1; fi
    for name in settings last server.pem server.key; do
        if [ -f "$1/$name" ]; then cp -p "$1/$name" "$state/$name" || return 1
        else rm -f "$state/$name" || return 1; fi
    done
}
restart() {
    check_conf || return 1
    "$service" restart 8>&- || return 1
}
verify() {
    for delay in 1 2 3 4 5; do
        if probe --cacert "$state/ca.pem" 2>/dev/null; then return 0; fi
        sleep 1
    done
    return 1
}

if [ "$private" = no ] || [ "$mode" != setup ]; then
    check_conf || fail 'Исправьте текущую конфигурацию lighttpd.'
fi
mkdir -p "$backup"
save=$(mktemp -d "$backup/backup.XXXXXX")
snapshot "$save"
printf 'Резервная копия: %s\n' "$save"
rollback=no
restarted=no
mkdir -p "$root/tmp"
scratch=$(mktemp -d "$root/tmp/xkm-tls.XXXXXX")
cleanup() {
    rc=$?
    trap - EXIT
    trap '' HUP INT TERM
    if [ "$rollback" = yes ]; then
        if restore "$save" && check_conf && { [ "$restarted" = no ] || "$service" restart 8>&-; }; then
            echo 'Восстановлена предыдущая конфигурация lighttpd.' >&2
        else
            printf 'Ошибка отката! Резервная копия: %s\n' "$save" >&2
            rc=2
        fi
    fi
    rm -rf "$scratch"
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

if [ "$mode" = rollback ]; then
    [ -s "$state/last" ] || fail 'Нет предыдущего состояния.'
    last=$(cat "$state/last")
    case "$last" in *[!A-Za-z0-9.]*) fail "Ошибка имени копии";; backup.??????) ;; *) fail 'Повреждён указатель копии.';; esac
    [ -s "$backup/$last/panel" ] || fail 'Нет резервной копии.'
    [ "$private" = no ] || [ -s "$backup/$last/settings" ] || fail 'Нет предыдущего сертификата.'
    confirm 'Восстановить предыдущие настройки lighttpd и перезапустить службу?' || exit 0
    rollback=yes
    restore "$backup/$last"
    restarted=yes
    restart || fail 'Не удалось восстановить lighttpd.'
    if [ -f "$backup/$last/settings" ]; then
        verify || fail 'Восстановленная панель недоступна.'
    else
        url="http://$ip:$old/xkeen-manager/"
        probe || fail 'Не удалось проверить прежний вход.'
        rm -f "$state/settings"
    fi
    rollback=no
    printf 'Восстановлен вход: %s\n' "$url"
    exit 0
fi

if [ "$mode" = setup ]; then
    mkdir -p "$state"
    chmod 700 "$state"
    : > "$state/owned"
    if [ ! -f "$state/ca.pem" ] && [ ! -e "$state/ca.key" ]; then
        echo 'Создаю отдельный центр сертификации для этой панели…'
        id=$(openssl rand -hex 6)
        cat > "$scratch/ca.cnf" <<EOF
[req]
distinguished_name=subject
prompt=no
x509_extensions=ca
[subject]
CN=XKeen Manager Local $id
[ca]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
EOF
        openssl req -new -x509 -nodes -newkey rsa:3072 -sha256 -days 3650 \
            -config "$scratch/ca.cnf" -keyout "$scratch/ca.key" -out "$scratch/ca.pem" 2>"$scratch/ca.log" ||
            fail 'Не удалось создать локальный центр сертификации.'
        mv "$scratch/ca.key" "$state/ca.key"
        mv "$scratch/ca.pem" "$state/ca.pem"
    fi
fi
if [ "$mode" = renew ] || [ "$mode" = setup ]; then
    openssl x509 -in "$state/ca.pem" -noout -checkend 34560000 >/dev/null ||
        fail 'Срок действия корневого сертификата подходит к концу. Нужна плановая смена корня.'
    cat > "$scratch/leaf.cnf" <<EOF
[req]
distinguished_name=subject
prompt=no
[subject]
CN=$ip
[server]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:$ip
authorityKeyIdentifier=keyid
EOF
    openssl req -new -nodes -newkey rsa:2048 -config "$scratch/leaf.cnf" \
        -keyout "$scratch/server.key" -out "$scratch/request" 2>"$scratch/leaf.log" ||
        fail 'Не удалось создать ключ панели.'
    serial=$(openssl rand -hex 16)
    openssl x509 -req -in "$scratch/request" -CA "$state/ca.pem" -CAkey "$state/ca.key" \
        -set_serial "0x$serial" -days 365 -sha256 -extfile "$scratch/leaf.cnf" \
        -extensions server -out "$scratch/server.pem" || fail 'Не удалось подписать сертификат панели.'
    openssl verify -purpose sslserver -verify_ip "$ip" -CAfile "$state/ca.pem" "$scratch/server.pem" ||
        fail 'Проверьте время и имя сертификата.'
fi

# The original auth.require still protects the whole route. A separate CGI
# handler supplies a fixed authority only on the TLS listener.
if [ "$mode" = setup ]; then
    cat > "$scratch/cgi.sh" <<EOF
#!/bin/sh
if [ "\${HTTPS:-}" != on ] || [ "\${HTTP_HOST:-}" != "$ip:$port" ] || [ "\${REMOTE_USER:-}" != admin ]; then
    printf 'Status: 403 Forbidden\\r\\nContent-Type: text/plain\\r\\n\\r\\nForbidden\\n'
    exit 0
fi
if [ -f "$root/etc/xkeen-manager/first-run.pending" ]; then
    case "\${1##*/}:\${REQUEST_METHOD:-}" in
        first-run.cgi:*|failover-notifications.cgi:GET) ;;
        *) printf 'Status: 409 Conflict\\r\\nCache-Control: no-store\\r\\nContent-Type: text/plain\\r\\n\\r\\nComplete first VPN setup over HTTPS.\\n'; exit 0 ;;
    esac
fi
export XKM_ALLOWED_HOST=$ip:$port
if [ -r "$challenge" ]; then
    export XKM_HTTPS_CONFIRM="\$(cat "$challenge")"
fi
exec /bin/sh "\$@"
EOF
fi
if [ "$mode" != renew ]; then
    {
        if ! grep -Eq '^[[:space:]]*server\.modules.*"mod_openssl"' "$main" "$dir"/conf.d/*.conf; then
            echo 'server.modules += ( "mod_openssl" )'
        fi
        if [ "$kind" = dual ]; then
            printf '$SERVER["socket"] == "%s:%s" {\n' "$ip" "$port"
        fi
        cat <<EOF
ssl.engine = "enable"
ssl.pemfile = "$state/server.pem"
ssl.privkey = "$state/server.key"
\$HTTP["scheme"] == "https" {
    \$HTTP["url"] =~ "^/xkeen-manager/" {
        cgi.assign = ( ".cgi" => "$wrapper" )
    }
}
EOF
        if [ "$kind" = dual ]; then echo '}'; fi
    } > "$scratch/include"
fi

rollback=yes
if [ "$mode" = setup ]; then
    cp -p "$scratch/cgi.sh" "$wrapper"
    chmod 755 "$wrapper"
    if [ "$kind" = dual ]; then
        openssl rand -hex 3 > "$challenge"
        chmod 644 "$challenge"
    fi
fi
if [ "$mode" = close-http ]; then
    rm -f "$challenge"
    sed "s/^[[:space:]]*server\\.port[[:space:]]*=[[:space:]]*$old[[:space:]]*$/server.port = $port/" "$panel" > "$scratch/panel"
    cat "$scratch/panel" > "$panel"
    [ "$(setting server.port)" = "$port" ] || fail 'Нестандартное объявление порта.'
fi
if [ "$mode" != renew ]; then
    cp "$scratch/include" "$tls"
    chmod 644 "$tls"
else
    echo 'Продлеваю сертификат с прежним корневым сертификатом.'
fi
if [ "$mode" != close-http ]; then
    for name in server.pem server.key; do
        cp "$scratch/$name" "$state/.$name.new"
        mv -f "$state/.$name.new" "$state/$name"
    done
fi
check_conf || fail 'Ошибка lighttpd. Проверьте lighttpd-mod-openssl.'
restarted=yes
"$service" restart 8>&- || fail 'Не удалось перезапустить lighttpd.'
verify || fail 'Сбой TLS или защиты паролем.'
if [ "$mode" = close-http ]; then
    listeners=$(netstat -lnt) || fail 'Не удалось проверить старый порт.'
    if printf '%s\n' "$listeners" | awk -v p="$old" '$4 ~ (":" p "$"){found=1} END{exit !found}'; then
        fail 'Старый порт всё ещё открыт.'
    fi
fi
printf '%s %s %s %s\n' "$ip" "$port" "$old" "$kind" > "$state/settings.new"
printf '%s\n' "${save##*/}" > "$state/last.new"
mv -f "$state/settings.new" "$state/settings"
mv -f "$state/last.new" "$state/last"
rollback=no
printf 'HTTPS проверен. Панель и CGI требуют авторизацию.\n'
show_info
