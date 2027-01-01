#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager
CONFIG=$DIR/failover-notifications.json
PENDING=$DIR/failover-delivery.json
LIMIT=3

if [ ! -f "$CONFIG" ]; then
    [ "${1:-}" != test ]
    exit $?
fi
if [ "${1:-}" = drain ] && [ ! -f "$PENDING" ]; then exit 0; fi
uid=$(id -u) || exit 1
[ -n "$uid" ] && [ ! -L "$CONFIG" ] &&
    [ "$(LC_ALL=C ls -ldn "$CONFIG" 2>/dev/null | awk '$1 == "-rw-------" {print $3}')" = "$uid" ] || {
    printf '%s\n' 'VPN notification settings must be owned by the job user with mode 600.' >&2
    exit 1
}
config=$(jq -ce 'select(type == "object")' "$CONFIG" 2>/dev/null) || {
    printf '%s\n' 'Invalid VPN notification settings.' >&2
    exit 1
}

write_pending() {
    tmp=$(mktemp "$DIR/.failover-delivery.XXXXXX") || return 1
    printf '%s\n' "$1" > "$tmp" && mv -f "$tmp" "$PENDING" || { rm -f "$tmp"; return 1; }
}

enabled_channels() {
    printf '%s' "$config" | jq -c '["telegram", "smtp"] as $keys | . as $settings |
        [$keys[] | select($settings[.] | type == "object" and .enabled != false)]'
}

case "${1:-}" in
    enqueue)
        channels=$(enabled_channels) || exit 1
        [ "$channels" != '[]' ] || exit 0
        pending=$(jq -cn --argjson event "$2" --argjson channels "$channels" \
            '{event:$event,channels:($channels | map({key:.,value:{attempts:0,status:"pending"}}) | from_entries)}') || exit 1
        write_pending "$pending"
        exit $?
        ;;
    drain|test) ;;
    *) exit 1 ;;
esac

if [ "$1" = drain ]; then
    pending=$(jq -ce 'select(type == "object")' "$PENDING") || exit 1
    queued=$(printf '%s' "$pending" | jq -r '.channels | to_entries[] | select(.value.status == "pending") | .key') || exit 1
    [ -n "$queued" ] || exit 0
else
    case "${2:-}" in telegram|smtp) ;; *) exit 1 ;; esac
fi
work=$(mktemp -d /opt/tmp/xkm-notify.XXXXXX) || exit 1
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

title() {
    jq -r --arg id "$1" '(.profiles[$id].title // $id) | tostring | .[:128]' "$DIR/meta.json" 2>/dev/null ||
        printf '%s\n' "$1"
}
notification_time() {
    # Shift the event instant only for display. Router TZ and tzdata are not required.
    offset=$(printf '%s' "$config" | jq -r '.utcOffsetMinutes |
        if type == "number" and . >= -720 and . <= 840 and . == floor and . % 15 == 0
        then floor else 0 end') || return 1
    case "$1" in ''|*[!0-9]*) return 1 ;; esac
    stamp=$(date -u -d "@$(($1 + offset * 60))" '+%Y-%m-%d %H:%M:%S' 2>/dev/null) || return 1
    if [ "$offset" -eq 0 ]; then
        printf '%s UTC' "$stamp"
    else
        sign=+
        if [ "$offset" -lt 0 ]; then sign=-; offset=$((-offset)); fi
        printf '%s UTC%s%02d:%02d' "$stamp" "$sign" "$((offset / 60))" "$((offset % 60))"
    fi
}

device_name=$(printf '%s' "$config" | jq -r '.routerName // empty' 2>/dev/null)
[ -n "$device_name" ] || device_name=$(hostname)
subject='XKeen Manager VPN failover'
if [ "$1" = test ]; then
    subject='XKeen Manager test notification'
    time=$(notification_time "$(date +%s)") || exit 1
    printf 'XKeen Manager · Тестовое уведомление\nУстройство: %s\nВремя: %s\n' "$device_name" "$time" > "$work/message" || exit 1
else
    event=$(printf '%s' "$pending" | jq -c '.event') || exit 1
    primary=$(printf '%s' "$event" | jq -r '.primary')
    reserve=$(printf '%s' "$event" | jq -r '.reserve')
    timestamp=$(printf '%s' "$event" | jq -r '.at')
    time=$(notification_time "$timestamp") || time=$timestamp
    heading='Переключение на резервный VPN'
    if printf '%s' "$event" | jq -e '.direction == "return"' >/dev/null; then
        heading='Возврат на основной VPN'
        subject='XKeen Manager VPN recovery'
    fi
    printf 'XKeen Manager · %s\nУстройство: %s\nОсновной: %s\nРезервный: %s\nВремя: %s\n' \
        "$heading" "$device_name" "$(title "$primary")" "$(title "$reserve")" "$time" > "$work/message"
fi

send_telegram() {
    # Keep the bot token out of curl's process arguments and suppress raw provider errors.
    printf '%s' "$config" | jq -er '
        def chars: all(explode[]; . == 45 or . == 95 or . == 58 or (. >= 48 and . <= 57) or
            (. >= 65 and . <= 90) or (. >= 97 and . <= 122));
        .telegram | .token | select(type == "string" and length > 0 and length <= 128 and chars) |
        "url = " + (("https://api.telegram.org/bot" + . + "/sendMessage") | @json)
    ' > "$work/curl.conf" 2>/dev/null || return 1
    printf '%s' "$config" | jq -ce --rawfile text "$work/message" '
        .telegram.chat_id | select(type == "string" and length > 0 and length <= 128) | {chat_id:., text:$text}
    ' > "$work/telegram.json" 2>/dev/null || return 1
    if [ -f "$DIR/telegram-via-vpn.enabled" ]; then
        telegram_via_vpn
    else
        telegram_request
    fi
}

# Snapshot the active outbound on every attempt. Keep the service configuration intact.
telegram_via_vpn() (
    active=/opt/etc/xray/configs/04_outbounds.json
    vpn="$work/vpn"
    mkdir "$vpn" || exit 20
    exec 9>>/opt/var/run/xkeen-manager.flock
    flock -n 9 || timeout 5 flock 9 || exit 20
    service=$(pidof xray) || exit 20
    [ -n "$service" ] || exit 20
    sha256sum "$active" > "$work/active.sha" || exit 20
    jq -ce '{
        log:{loglevel:"none"},
        inbounds:[{listen:"127.0.0.1",port:18082,protocol:"socks",settings:{auth:"noauth",udp:false}}],
        outbounds:[.outbounds[] | select(.tag=="vless-reality")]
    } | select((.outbounds|length)==1 and (.outbounds[0].protocol | IN("vless","hysteria")) and
        .outbounds[0].proxySettings==null and .outbounds[0].streamSettings.sockopt.dialerProxy==null)
    ' "$active" > "$vpn/out.json" 2>/dev/null || exit 20
    exec 9>&-

    if netstat -lnt | grep -q ':18082[[:space:]]'; then exit 20; fi
    ln -s /opt/sbin/xray "$vpn/xkm-probe" || exit 20
    XRAY_LOCATION_ASSET=/opt/etc/xray/dat XRAY_LOCATION_CONFDIR="$vpn" \
        "$vpn/xkm-probe" run 8>&- >/dev/null 2>&1 &
    child=$!
    trap 'kill "$child" 2>/dev/null || :; wait "$child" 2>/dev/null || :' EXIT
    trap 'exit 20' HUP INT TERM
    sleep 2
    kill -0 "$child" 2>/dev/null || exit 20
    netstat -lntp 2>/dev/null | awk -v p="$child" '
        $4=="127.0.0.1:18082" && index($7,p"/")==1 {found=1} END{exit !found}' || exit 20
    sha256sum -c "$work/active.sha" >/dev/null 2>&1 || exit 20
    kill -0 "$service" 2>/dev/null || exit 20
    telegram_request --noproxy '' --proxy socks5h://127.0.0.1:18082
)

telegram_request() {
    curl -q --config "$work/curl.conf" --proto '=https' "$@" --fail --silent --connect-timeout 4 --max-time 10 \
        --header 'Content-Type: application/json' --data-binary "@$work/telegram.json" \
        --output "$work/telegram-response.json" 2>/dev/null || {
            # Never include the API URL, provider response or bot token in diagnostics.
            case "$?" in
                6|7|28|35|51|60|77) return 20 ;;
                22) return 21 ;;
                *) return 1 ;;
            esac
        }
    jq -e '.ok == true' "$work/telegram-response.json" >/dev/null 2>&1
}

send_smtp() {
    # Only the envelope addresses are used for headers. Credentials go through a private config file.
    printf '%s' "$config" | jq -er '
        def plain: type == "string" and length > 0 and length <= 256 and all(explode[]; . >= 32 and . != 127);
        def host: type == "string" and length > 0 and length <= 253 and all(explode[];
            . == 45 or . == 46 or (. >= 48 and . <= 57) or (. >= 65 and . <= 90) or (. >= 97 and . <= 122));
        def address: plain and (split("@") | length == 2 and all(.[]; length > 0)) and
            all(explode[]; . == 43 or . == 45 or . == 46 or . == 64 or . == 95 or
                (. >= 48 and . <= 57) or (. >= 65 and . <= 90) or (. >= 97 and . <= 122));
        .smtp | select((.host | host) and (.port | type == "number" and . == floor and . > 0 and . < 65536) and
            (.tls == "starttls" or .tls == "implicit") and (.username | plain and (contains(":") | not)) and
            (.password | plain) and (.from | address) and (.to | address)) |
        (if .tls == "implicit" then "smtps://" else "smtp://" end) as $scheme |
        "url = " + (($scheme + .host + ":" + (.port | tostring)) | @json),
        "user = " + ((.username + ":" + .password) | @json),
        "mail-from = " + (.from | @json), "mail-rcpt = " + (.to | @json)
    ' > "$work/curl.conf" 2>/dev/null || return 1
    from=$(printf '%s' "$config" | jq -r '.smtp.from')
    to=$(printf '%s' "$config" | jq -r '.smtp.to')
    base64 < "$work/message" > "$work/message.b64" || return 1
    {
        printf 'From: <%s>\r\nTo: <%s>\r\nSubject: %s\r\n' "$from" "$to" "$subject"
        printf 'Date: %s\r\n' "$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')"
        printf 'MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n'
        awk '{for (i=1; i<=length($0); i+=76) printf "%s\r\n", substr($0,i,76)}' "$work/message.b64"
    } > "$work/email.eml" || return 1
    device=$(printf '%s' "$config" | jq -er '.smtp.interface | if . == null then "" else select(type == "string") end') || return 1
    set --
    if [ -n "$device" ]; then
        case "$device" in .*|*[!A-Za-z0-9_.-]*) return 1 ;; esac
        [ "${#device}" -le 15 ] && [ -d "/sys/class/net/$device" ] || return 1
        set -- --interface "if!$device"
    fi
    curl -q --config "$work/curl.conf" --proto '=smtp,smtps' --ssl-reqd "$@" --silent \
        --connect-timeout 4 --max-time 10 --upload-file "$work/email.eml" >/dev/null 2>&1
}

if [ "$1" = test ]; then
    "send_$2"
    exit $?
fi

for channel in $queued; do
    reason=''
    case "$channel" in telegram|smtp) ;; *) continue ;; esac
    if ! printf '%s' "$config" | jq -e --arg channel "$channel" '.[$channel] | type == "object" and .enabled != false' >/dev/null; then
        status=cancelled
    elif "send_$channel"; then
        status=sent
    else
        rc=$?
        status=pending
        case "$channel:$rc" in
            telegram:20) reason=network ;;
            telegram:21) reason=api ;;
        esac
    fi
    pending=$(printf '%s' "$pending" | jq -ce --arg reason "$reason" --arg channel "$channel" --arg status "$status" --argjson limit "$LIMIT" '
        .channels[$channel] |= (
            del(.reason) | (if $reason != "" then .reason = $reason else . end) |
            .attempts += 1 | .status = (if $status == "pending" and .attempts >= $limit then "failed" else $status end)
        )') || exit 1
    write_pending "$pending" || exit 1
    printf 'VPN notification %s: %s\n' "$channel" \
        "$(printf '%s' "$pending" | jq -r --arg channel "$channel" '.channels[$channel].status')"
done
