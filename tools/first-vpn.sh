# The authenticated web wizard is the only entry point for the first VPN.
finish_first_vpn() {
    [ -s "$web_state/settings" ] && [ -f "$dedicated/managed" ] || fail 'Проверьте настройки службы Manager.'
    read -r addr port rest < "$web_state/settings" || fail 'Проверьте настройки HTTPS.'
    valid_ip "$addr" || fail 'Проверьте адрес панели.'
    case "$port" in ''|*[!0-9]*) fail 'Проверьте порт HTTPS.' ;; esac
    url="https://$addr:$port/xkeen-manager/"
    certificate_ports
    printf 'Для работы XKeen Manager нужен хотя бы один рабочий VPN.\n'
    printf 'Откройте мастер в браузере и добавьте VPN: %sfirst-run.cgi\n' "$url"
}

first_vpn_https_hint() {
    echo
    echo 'При первом входе браузер может предупредить, что соединение не защищено.'
    echo 'Панель уже работает по HTTPS. Браузер пока не доверяет локальному сертификату Manager.'
    if fingerprint=$(openssl x509 -in "$web_state/server.pem" -noout -fingerprint -sha256 2>/dev/null) &&
        [ -n "$fingerprint" ]; then
        printf 'Отпечаток SHA-256 сертификата панели: %s\n' "${fingerprint#*=}"
        echo 'Сверьте адрес и отпечаток в браузере. Если оба совпадают, нажмите «Дополнительно» → «Продолжить».'
    else
        echo 'Перед входом проверьте адрес панели и сертификат роутера.'
    fi
    echo 'Чтобы убрать предупреждение, после настройки VPN откройте «Сертификат HTTPS» и следуйте инструкции.'
}
