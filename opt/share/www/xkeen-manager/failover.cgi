#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager
CONFIG=$DIR/failover.json
STATE=$DIR/failover-state.json

headers() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
}

reply() {
    headers "$1"
    jq -n --arg message "$2" '{message:$message}'
    exit
}

[ "${REMOTE_USER:-}" = admin ] && [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] &&
    [ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply '403 Forbidden' 'Недопустимый запрос'

case "$REQUEST_METHOD" in
    GET) ;;
    POST)
        case "$CONTENT_LENGTH" in
            ''|*[!0-9]*) reply '400 Bad Request' 'Некорректный запрос' ;;
        esac
        [ "$CONTENT_LENGTH" -le 1024 ] || reply '413 Payload Too Large' 'Запрос слишком большой'
        body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)
        config=$(printf '%s' "$body" | jq -ces '
            def valid_name: type == "string" and length > 0 and length <= 128 and
                all(explode[]; . == 45 or . == 95 or (. >= 48 and . <= 57) or
                    (. >= 65 and . <= 90) or (. >= 97 and . <= 122)) and (startswith("before_") | not);
            select(length == 1) | .[0] |
            select((.enabled | type) == "boolean") |
            select((has("strategy") | not) or .strategy=="fixed" or .strategy=="preferred" or .strategy=="fastest") |
            .strategy //= "fixed" |
            if .strategy=="fastest" then
                .reserve="" | if (.primary | valid_name) then . else select(.enabled==false) | .primary="" end
            elif (.primary | valid_name) and (.reserve | valid_name) and .primary != .reserve then .
            else select(.enabled == false) | .primary = "" | .reserve = "" end |
            select((has("autoReturn") | not) or (.autoReturn | type == "boolean")) |
            {enabled,primary,reserve,strategy,autoReturn:(.enabled and .autoReturn == true)}
        ') || reply '400 Bad Request' 'Выберите два разных VPN-профиля'

        exec 9>>/opt/var/run/xkeen-manager.flock || reply '500 Internal Server Error' 'Ошибка блокировки'
        flock -n 9 || reply '409 Conflict' 'Другая операция уже выполняется'
        if [ "$(printf '%s' "$config" | jq -r '.enabled')" = true ]; then
            for name in $(printf '%s' "$config" | jq -r '.primary,.reserve'); do
                profile=/opt/etc/xray/04_outbounds_${name}.bak
                [ -f "$profile" ] && [ ! -L "$profile" ] || reply '404 Not Found' 'Профиль не найден'
            done
            primary=$(printf '%s' "$config" | jq -r '.primary')
            reserve=$(printf '%s' "$config" | jq -r '.reserve')
            if [ -z "$reserve" ]; then
                found=false
                for file in /opt/etc/xray/04_outbounds_*.bak; do
                    [ -f "$file" ] && [ ! -L "$file" ] || continue
                    id=${file##*/04_outbounds_}
                    id=${id%.bak}
                    case "$id" in ''|before_*|*[!a-zA-Z0-9_-]*) continue ;; esac
                    [ "${#id}" -le 128 ] || continue
                    if ! cmp -s "/opt/etc/xray/04_outbounds_${primary}.bak" "$file"; then found=true; break; fi
                done
                [ "$found" = true ] || reply '400 Bad Request' 'Нет других VPN-профилей для резерва'
            elif cmp -s "/opt/etc/xray/04_outbounds_${primary}.bak" "/opt/etc/xray/04_outbounds_${reserve}.bak"; then
                reply '400 Bad Request' 'Выберите два разных VPN-профиля'
            fi
        fi
        # A new pair must never inherit an automatic switch by the previous pair.
        if ! jq -e --argjson new "$config" '
            $new.enabled and .enabled and .primary == $new.primary and .reserve == $new.reserve and
            (.strategy // "fixed") == $new.strategy
        ' "$CONFIG" >/dev/null 2>&1; then
            rm -f /opt/var/run/xkeen-manager-auto-reserve || reply '500 Internal Server Error' 'Ошибка сохранения файла'
        fi
        tmp=$(mktemp "$DIR/.failover.XXXXXX") || reply '500 Internal Server Error' 'Ошибка сохранения файла'
        trap 'rm -f "$tmp"' EXIT
        trap 'exit 1' HUP INT TERM
        printf '%s' "$config" | jq --arg revision "${tmp##*.}" '. + {revision:$revision}' > "$tmp" &&
            mv -f "$tmp" "$CONFIG" || reply '500 Internal Server Error' 'Ошибка сохранения файла'
        ;;
    *) reply '405 Method Not Allowed' 'Недопустимый запрос' ;;
esac

config='{"enabled":false,"primary":"","reserve":""}'
if [ -f "$CONFIG" ]; then
    config=$(jq -ce 'select(type == "object")' "$CONFIG") ||
        reply '500 Internal Server Error' 'Ошибка чтения файла'
fi
state=null
if [ -f "$STATE" ]; then
    state=$(jq -c --argjson config "$config" 'select(.revision == $config.revision)' "$STATE" 2>/dev/null) || state=null
    state=${state:-null}
fi
headers '200 OK'
jq -n --argjson config "$config" --argjson status "$state" '{config:($config + {autoReturn:($config.enabled == true and $config.autoReturn == true)}),status:$status}'
