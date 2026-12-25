# Interactive installer prompts, shared by auto setup and the HTTPS wizard.
confirm() {
    while :; do
        printf '%s\n' "$1"
        if [ "${2:-no}" = yes ]; then
            printf '%s ' 'Чтобы продолжить, нажмите Enter. Для отмены введите N и нажмите Enter.'
        else
            printf '%s ' 'Введите Y и нажмите Enter для подтверждения. Для отказа введите N или просто нажмите Enter.'
        fi
        IFS= read -r reply || return 1
        reply=$(printf '%s\n' "$reply" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//') || return 1
        case "$reply" in
            '') [ "${2:-no}" = yes ] && return 0; return 1 ;;
            y|Y) return 0 ;;
            n|N) return 1 ;;
            *) echo 'Ответ не распознан. Используйте латинские Y или N.' ;;
        esac
    done
}

# HTTPS needs a TCP listener. Check all local addresses, including IPv6
# wildcard sockets. Re-read the table after input in case the port was taken.
free_https_port() {
    listeners=$(netstat -lnt) || return 1
    printf '%s\n' "$listeners" | awk -v reserved="$1" -v start="$2" '
        $1 ~ /^tcp/ {n=split($4,a,":"); used[a[n]]=1}
        END {
            used[reserved]=1
            for (p=start;p<=65535;p++) if (!(p in used)) {print p; exit}
        }'
}

# Inspect local listeners only. External reachability requires an independent
# connection to the public hostname. Never change NAT, firewall or web services.
certificate_ports() (
    listeners=$(netstat -lnt 2>/dev/null) || { echo 'Не удалось прочитать локальные порты TCP.'; exit 0; }
    echo 'Для панели используется локальный сертификат Manager. Проверьте его отпечаток на компьютере.'
    for tcp in 80 443; do
        if printf '%s\n' "$listeners" | awk -v p="$tcp" '$1 ~ /^tcp/ {n=split($4,a,":"); if(a[n]==p) seen=1} END{exit !seen}'; then
            printf 'TCP %s: есть локальный слушатель.\n' "$tcp"
        else
            printf 'TCP %s: локальный слушатель не найден.\n' "$tcp"
        fi
    done
    echo 'Для Let’s Encrypt HTTP-01 нужен входящий TCP 80, TLS-ALPN-01 — TCP 443. DNS-01 обходится без входящих портов.'
    echo 'Доступ из интернета здесь не проверяется. Для панели в домашней сети открывать порты наружу не требуется.'
)

https_port() {
    certificate_ports
    xkm_reserved=${1:-0}
    while :; do
        suggested=$(free_https_port "$xkm_reserved" 8443) || fail 'Не удалось проверить порты TCP.'
        if [ -z "$suggested" ] || [ "$suggested" = 8443 ]; then
            suggested=8443
            echo 'Рекомендуемый порт HTTPS — 8443.'
        else
            printf 'Рекомендуемый порт 8443 занят. Свободен %s. Можно ввести свой порт.\n' "$suggested"
        fi
        printf 'Порт HTTPS [%s] (Enter — принять, 1024–65535 — свой порт, N — отменить): ' "$suggested"
        IFS= read -r port || fail 'Ввод прерван.'
        port=${port:-$suggested}
        case "$port" in
            n|N) return 1 ;;
            0*|*[!0-9]*|??????*) echo 'Введите номер порта от 1024 до 65535 без начальных нулей.'; continue ;;
        esac
        if [ "$port" -lt 1024 ] || [ "$port" -gt 65535 ]; then
            echo 'Введите номер порта от 1024 до 65535.'
            continue
        fi
        available=$(free_https_port "$xkm_reserved" "$port") || fail 'Не удалось проверить порты TCP.'
        if [ "$port" != "$available" ]; then
            printf 'Порт %s занят. Выберите другой.\n' "$port"
            continue
        fi
        return 0
    done
}
