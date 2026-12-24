#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager
CONFIG=$DIR/failover-notifications.json

headers() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
}

fail() {
    headers "$1"
    jq -cn --arg code "$2" '{code:$code}'
    exit 0
}

[ "${REMOTE_USER:-}" = admin ] && [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] &&
    [ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    fail '403 Forbidden' notification_forbidden

writable=false
if [ "${HTTPS:-}" = on ]; then
    writable=true
fi

read_config() {
    source=/dev/null
    if [ -e "$CONFIG" ] || [ -L "$CONFIG" ]; then
        [ -f "$CONFIG" ] && [ ! -L "$CONFIG" ] &&
            [ "$(LC_ALL=C ls -ldn "$CONFIG" | awk '$1 == "-rw-------" {print $3}')" = "$(id -u)" ] &&
            jq -es 'length == 1 and (.[0] | type == "object" and
                all(.telegram, .smtp; type == "object" or type == "null"))' "$CONFIG" >/dev/null 2>&1 ||
            fail '500 Internal Server Error' notification_file_error
        source=$CONFIG
    fi
}

# Enumerate kernel names locally; never take a device list from the browser.
interfaces=$(
    for device in /sys/class/net/*; do
        [ -d "$device" ] || continue
        name=${device##*/}
        case "$name" in lo|*[!A-Za-z0-9_.-]*|.*) continue ;; esac
        printf '%s\n' "$name"
    done | jq -Rsc 'split("\n") | map(select(length > 0 and length <= 15)) | sort'
) || fail '500 Internal Server Error' notification_file_error

case "${REQUEST_METHOD:-}" in
    GET) read_config ;;
    POST)
        [ "$writable" = true ] || fail '403 Forbidden' notification_https
        case "${CONTENT_LENGTH:-}" in
            ''|*[!0-9]*) fail '400 Bad Request' notification_invalid ;;
        esac
        [ "$CONTENT_LENGTH" -gt 0 ] && [ "$CONTENT_LENGTH" -le 4096 ] ||
            fail '400 Bad Request' notification_invalid

        body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)
        action=$(printf '%s' "$body" | jq -ers 'select(length == 1) | .[0] |
            select(type == "object") | (.action // "save") | select(. == "save" or . == "test" or . == "lookup")' 2>/dev/null) ||
            fail '400 Bad Request' notification_invalid
        if [ "$action" = lookup ]; then
            read_config
            # Keep credentials out of process arguments, files and error responses.
            request_config=$(printf '%s' "$body" | jq -er --slurpfile stored "$source" '
                select(.channel == "telegram" and (.token | type == "string")) |
                (if .token == "" then $stored[0].telegram.token else .token end) |
                select(type == "string" and length <= 128 and
                    (split(":") | length == 2 and
                    (.[0] | length > 0 and all(explode[]; . >= 48 and . <= 57)) and
                    (.[1] | length > 0 and all(explode[]; . == 45 or . == 95 or
                        (. >= 48 and . <= 57) or (. >= 65 and . <= 90) or (. >= 97 and . <= 122))))) |
                "url = " + (("https://api.telegram.org/bot" + . + "/getUpdates") | @json)
            ' 2>/dev/null) || fail '400 Bad Request' notification_lookup_token

            # No offset, no webhook changes and no persistent allowed_updates filter.
            response=$(printf '%s\n' "$request_config" |
                curl -q --config - --proto '=https' --silent --connect-timeout 4 --max-time 12 --max-filesize 4194304 --data 'timeout=0&limit=100' 2>/dev/null |
                jq -ces '
                    select(length == 1) | .[0] |
                    if .ok == true and (.result | type == "array") then
                        {chats:([.result[].message.chat | select(.type == "private" and (.id | type == "number")) |
                            {id:(.id | tostring), name:([.first_name, .last_name,
                                (if (.username | type) == "string" then "@" + .username else null end)] |
                                map(select(type == "string" and length > 0)) | join(" ") | .[:160])}]
                            | unique_by(.id))}
                    elif .error_code == 401 or .error_code == 404 then {code:"notification_lookup_token"}
                    elif .error_code == 409 then {code:"notification_lookup_conflict"}
                    else {code:"notification_lookup_error"} end
                ' 2>/dev/null) || fail '502 Bad Gateway' notification_lookup_error
            case "$(printf '%s' "$response" | jq -r '.code // ""')" in
                notification_lookup_token) fail '400 Bad Request' notification_lookup_token ;;
                notification_lookup_conflict) fail '409 Conflict' notification_lookup_conflict ;;
                notification_lookup_error) fail '502 Bad Gateway' notification_lookup_error ;;
            esac
            headers '200 OK'
            printf '%s\n' "$response"
            exit 0
        fi

        if [ "$action" = test ]; then
            channel=$(printf '%s' "$body" | jq -er 'select(keys == ["action", "channel"]) |
                .channel | select(. == "telegram" or . == "smtp")' 2>/dev/null) ||
                fail '400 Bad Request' notification_invalid
            read_config
            [ "$source" = "$CONFIG" ] || fail '400 Bad Request' notification_test_unsaved
            exec 8>>/opt/var/run/xkeen-manager-notification-test.flock ||
                fail '500 Internal Server Error' notification_file_error
            flock -n 8 || fail '409 Conflict' notification_busy
            "$DIR/failover-notify.sh" test "$channel" >/dev/null 2>&1 ||
                fail '502 Bad Gateway' notification_test_failed
            headers '200 OK'
            printf '{"code":"notification_test_sent"}\n'
            exit 0
        fi

        exec 9>>/opt/var/run/xkeen-manager.flock || fail '500 Internal Server Error' notification_file_error
        flock -n 9 || fail '409 Conflict' notification_busy
        read_config
        tmp=$(mktemp "$DIR/.failover-notifications.XXXXXX") || fail '500 Internal Server Error' notification_file_error
        trap 'rm -f "$tmp"' EXIT
        trap 'exit 1' HUP INT TERM
        if ! printf '%s' "$body" | jq -ces --argjson interfaces "$interfaces" --slurpfile stored "$source" '
            def plain: type == "string" and length > 0 and length <= 256 and
                all(explode[]; . >= 32 and . != 127);
            def digit: . >= 48 and . <= 57;
            def letter: (. >= 65 and . <= 90) or (. >= 97 and . <= 122);
            def name_char: digit or letter or . == 45 or . == 95;
            def digits: length > 0 and all(explode[]; digit);
            def address: plain and (split("@") | length == 2 and
                (.[0] | length > 0 and all(explode[]; name_char or . == 46 or . == 43)) and
                (.[1] | length > 0 and all(explode[]; name_char or . == 46)));
            def chat_id: plain and length <= 128 and
                (if startswith("@") then .[1:] | length > 0 and all(explode[]; digit or letter or . == 95)
                 elif startswith("-") then .[1:] | digits
                 else digits end);
            def token: plain and length <= 128 and (split(":") | length == 2 and
                (.[0] | digits) and (.[1] | length > 0 and all(explode[]; name_char)));
            def valid_telegram:
                (.chat_id | chat_id) and (.token | token);
            def valid_smtp:
                (.host | plain and length <= 253 and all(explode[]; digit or letter or . == 45 or . == 46)) and
                (.port | type == "number" and . == floor and . >= 1 and . <= 65535) and
                (.tls == "starttls" or .tls == "implicit") and
                (.username | plain and (contains(":") | not)) and (.password | plain) and
                (.from | address) and (.to | address);
            select(length == 1) | .[0] |
            select(type == "object" and (.channel == "telegram" or .channel == "smtp") and
                (.enabled | type == "boolean")) as $input |
            ($stored[0] // {}) |
            if $input.enabled == false and ($input | has("chat_id") or has("host") | not) then
                .[$input.channel] = ((.[$input.channel] // {}) + {enabled:false})
            elif $input.channel == "telegram" then
                .telegram = ({enabled:$input.enabled, chat_id:$input.chat_id,
                    token:(if $input.token == "" then .telegram.token else $input.token end)} |
                    select(valid_telegram))
            else
                .smtp = ($input | {enabled,host,port,tls,username,from,to,password}) |
                .smtp.password = (if $input.password == "" then $stored[0].smtp.password else $input.password end) |
                (if $input | has("interface") then $input.interface else ($stored[0].smtp.interface // "") end) as $dev |
                select(($dev | type == "string") and
                    ($dev == "" or ($interfaces | index($dev)) != null or $dev == $stored[0].smtp.interface)) |
                (if $dev != "" then .smtp.interface = $dev else . end) |
                select(.smtp | valid_smtp)
            end
        ' > "$tmp" 2>/dev/null; then
            fail '400 Bad Request' notification_invalid
        fi
        mv -f "$tmp" "$CONFIG" || fail '500 Internal Server Error' notification_file_error
        source=$CONFIG
        ;;
    *) fail '405 Method Not Allowed' notification_forbidden ;;
esac

headers '200 OK'
jq -cs --argjson writable "$writable" --argjson interfaces "$interfaces" '
    def enabled: type == "object" and .enabled != false;
    def string: if type == "string" then . else "" end;
    (.[0] // {}) |
    {writable:$writable, interfaces:$interfaces,
     telegram:(.telegram | {enabled:enabled, chat_id:(.chat_id | string),
        hasSecret:(.token | string | length > 0)}),
     smtp:(.smtp | {enabled:enabled, host:(.host | string), interface:(.interface | string),
        port:(.port | if type == "number" then . else 587 end),
        tls:(if .tls == "implicit" then "implicit" else "starttls" end),
        username:(.username | string), from:(.from | string), to:(.to | string),
        hasSecret:(.password | string | length > 0)})}
' "$source"
