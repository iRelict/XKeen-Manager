# Sourced only by the interactive SSH installer. Never pass a URI in argv.
first_request() (
    set +x
    set -eu
    umask 077
    M=$prefix/$manager
    B=$prefix/$backend
    X=$prefix/etc/xray
    C=$X/configs
    pending=$M/first-run.pending
    out=04_outbounds.json
    route=05_routing.json
    saved=$M/first-run.backup
    # Recovery also works with the initial 1.6.18 build, before any web update.
    reply() { printf '%s\n' "$2"; [ "$1" = '200 OK' ] && exit 0; exit 1; }
    deny() { reply '409 Conflict' 'Конфигурация изменилась. Проверьте заготовки Xray и профили.'; }
    fail() { reply '500 Internal Server Error' "$1"; }
    CONTENT_LENGTH=$(wc -c < "$1")
    [ "$CONTENT_LENGTH" -gt 0 ] && [ "$CONTENT_LENGTH" -le 131072 ] || fail 'Проверьте размер профиля.'
    first_helpers=$package/opt/$backend/first-run.sh
    first_stats_helper=$package/opt/$backend/stats-setup.sh
    first_validator=$package/opt/$backend/first-profile.jq
    exec <"$1"
    . "$package/opt/$backend/first-apply.sh"
)

read_first_link() (
    set +x
    set -eu
    umask 077
    tty_mode=$(stty -g) || exit 1
    trap 'stty "$tty_mode" || :; printf "\n"' EXIT
    trap 'exit 1' INT TERM HUP
    echo 'Вставьте одну ссылку vless:// и нажмите Enter. Enter без ссылки — позже.'
    echo 'Чтобы видеть ссылку на экране, сначала введите V и нажмите Enter. Ссылка останется в истории терминала.'
    printf '%s' 'Ссылка (ввод скрыт) или V: '
    stty -echo || exit 1
    IFS= read -r uri || exit 1
    stty "$tty_mode" || exit 1
    printf '\n'
    case "$uri" in
        v|V)
            printf '%s' 'Ссылка (ввод виден): '
            IFS= read -r uri || exit 1 ;;
    esac
    [ -n "$uri" ] || exit 2
    printf 'Получено символов: %s. Проверяю ссылку.\n' "${#uri}"
    # jq writes only explicit diagnostics via halt_error. Discard its other errors.
    if printf '%s' "$uri" | jq -Rse -f "$package/opt/$backend/first-vless.jq" > "$1" 2>"$1.err"; then
        rm -f "$1.err"
        return 0
    else
        code=$?
        if [ "$code" = 3 ] && [ -s "$1.err" ] && ! grep -q '^jq:' "$1.err"; then
            cat "$1.err" >&2
        else
            echo 'Не удалось прочитать ссылку. Проверьте наличие jq и файла first-vless.jq.' >&2
        fi
        exit 3
    fi

)

first_wizard() (
    set +x
    umask 077
    request=$(mktemp "$prefix/tmp/xkm-vless.XXXXXX") || exit 1
    trap 'rm -f "$request" "$request.err"' EXIT
    trap 'exit 1' HUP TERM INT
    . "$package/opt/$backend/first-run.sh"
    profiles=$(xkm_saved "$prefix/etc/xray")
    if [ -n "$profiles" ]; then
        echo 'Сохранённые профили /opt/etc/xray:'
        i=0
        for id in $profiles; do i=$((i+1)); printf '%s. %s\n' "$i" "$id"; done
        while :; do
            printf '%s' 'Введите номер для проверки и запуска с режимом «Весь зарубежный трафик через VPN», V — новая ссылка, Enter — позже: '
            IFS= read -r choice || return 0
            case "$choice" in
                '') return 0 ;;
                v|V) break ;;
                *[!0-9]*|0*|??????*) echo 'Введите номер из списка.'; continue ;;
            esac
            selected=$(printf '%s\n' "$profiles" | sed -n "${choice}p")
            if [ -z "$selected" ]; then echo 'Такого номера нет.'; continue; fi
            jq -n --arg id "$selected" '{saved:$id,mode:"foreign"}' > "$request" || return 1
            if sh "$package/tools/first-vpn.sh" apply "$prefix" "$package" "$request" 9>&- 7>&- 6>&-; then
                return 0
            fi
        done
    fi
    echo 'Настройка первого VPN. Поддерживаются VLESS TCP/RAW с REALITY или TLS.'
    echo 'Профиль VPN-1 · Весь зарубежный трафик через VPN.'
    echo 'Локальные сети и российские IP — напрямую. Режим можно изменить в панели.'
    echo 'Если статистика ещё не включена, Manager сам добавит файл 98_xkm-stats.json.'
    echo 'Сначала проверим Xray и запрос через VPN. При успехе запустим или перезапустим XKeen.'
    if ! printf '%s' 'vless://demo@example.invalid:443?security=tls' |
        jq -Rse -f "$package/opt/$backend/first-vless.jq" > "$request" 2>/dev/null; then
        printf 'Тест ссылки не прошёл (%s). Скопируйте это сообщение без ссылки.\n' "$(jq --version 2>/dev/null || echo jq-unavailable)"
        return 0
    fi
    if ! jq -es -f "$package/opt/$backend/first-profile.jq" "$request" >/dev/null 2>&1; then
        printf 'Тест структуры профиля не прошёл (%s). Скопируйте это сообщение без ссылки.\n' "$(jq --version 2>/dev/null || echo jq-unavailable)"
        return 0
    fi
    while [ -f "$prefix/$first_state" ]; do
        if read_first_link "$request"; then
            echo 'Проверяю профиль и соединение. Это может занять до минуты.'
            # Release the installer locks; first-apply.sh takes the normal UI locks.
            if sh "$package/tools/first-vpn.sh" apply "$prefix" "$package" "$request" 9>&- 7>&- 6>&-; then
                return 0
            fi
        else
            case "$?" in
                3) : ;;
                *) return 0 ;;
            esac
        fi
        confirm 'Повторить ввод ссылки?' yes || return 0
    done
)

finish_first_vpn() {
    [ -s "$web_state/settings" ] && [ -f "$dedicated/managed" ] || fail 'Проверьте настройки службы Manager.'
    read -r addr port rest < "$web_state/settings" || fail 'Проверьте настройки HTTPS.'
    valid_ip "$addr" || fail 'Проверьте адрес панели.'
    case "$port" in ''|*[!0-9]*) fail 'Проверьте порт HTTPS.' ;; esac
    url="https://$addr:$port/xkeen-manager/"
    certificate_ports
    vpn_activated=no
    if [ -t 0 ] && [ -t 1 ]; then
        first_wizard || echo 'Ввод прерван. Можно повторно запустить мастер.'
    fi
    if [ -f "$prefix/$first_state" ]; then
        echo 'Настройка первого VPN не завершена. Запустите установщик заново и выберите 1.'
        printf 'Мастер в браузере: %sfirst-run.cgi\n' "$url"
    else
        vpn_activated=yes
        echo 'Профиль VPN активирован. Локальные сети и российские IP идут напрямую, остальной трафик XKeen — через VPN.'
    fi
}

if [ "${1:-}" = apply ]; then
    prefix=$(CDPATH= cd -- "$2" && pwd) || exit 1
    package=$3
    manager=etc/xkeen-manager
    backend=$manager/v140/backend
    export PATH="$prefix/sbin:$prefix/bin:$PATH"
    first_request "$4"
    exit "$?"
fi
