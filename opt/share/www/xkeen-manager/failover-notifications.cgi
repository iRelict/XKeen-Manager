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

# Collapsed summary: saved switches and optional display name only. Do not query interfaces or
# transmit account names, addresses, tokens or access confirmation codes.
if [ "${REQUEST_METHOD:-}" = GET ] && [ "${QUERY_STRING:-}" = summary ]; then
    read_config
    headers '200 OK'
    jq -cs '
        def active: type=="object" and .enabled!=false;
        (.[0] // {}) | {telegram:{enabled:(.telegram|active)},smtp:{enabled:(.smtp|active)}} +
        (if (.routerName|type)=="string" then {routerName} else {} end)
    ' "$source"
    exit 0
fi

# Enumerate kernel names locally; never take a device list from the browser.
interfaces=$(
    for device in /sys/class/net/*; do
        [ -d "$device" ] || continue
        name=${device##*/}
        case "$name" in lo|*[!A-Za-z0-9_.-]*|.*) continue ;; esac
        printf '%s\n' "$name"
    done | jq -Rsc 'split("\n") | map(select(length > 0 and length <= 15)) | sort'
) || fail '500 Internal Server Error' notification_file_error

# Join the addresses of active Linux devices to Keenetic's connection descriptions.
# Only names and availability leave the CGI; the kernel list remains the save allowlist.
route_info='{}'
if [ "${REQUEST_METHOD:-}" = GET ]; then
    route_info=$(
        {
            for family in -4 -6; do
                ip -o "$family" addr show up scope global 2>/dev/null |
                    awk '!/ tentative | dadfailed / {sub(/@.*/, "", $2); split($4, ip, "/"); print "addr", $2, ip[1]}'
                ip "$family" route show table all 2>/dev/null |
                    awk '$1 == "default" && !/ linkdown| dead/ {for (i=1;i<NF;i++) if ($i=="dev") print "route", $(i+1)}'
            done
            timeout 3 ndmc -c 'show interface' 2>/dev/null | awk '
                function emit() {
                    if (id == "") return
                    if (!dev && id ~ /^Wireguard[0-9]+$/) dev = "nwg" substr(id,10)
                    if (!dev && id ~ /^Bridge[0-9]+$/) dev = "br" substr(id,7)
                    title = desc ? desc : alias
                    if (!title) title = id
                    gsub(/[[:cntrl:]]/, " ", title)
                    print "ndm", (dev ? dev : "-"), (addr ? addr : "-"),
                        (state == "up" && link == "up" && connected == "yes" && global == "yes"), title
                }
                /^Interface,/ {emit(); id=dev=addr=desc=alias=state=link=connected=global=""; next}
                {
                    sub(/\r$/, "")
                    # Keenetic aligns top-level colons in column 18. Skip nested ports and IPv6 records.
                    if (index($0,$1) + length($1) > 19) next
                    if ($1 == "id:") id=$2
                    if ($1 == "interface-name:") alias=$2
                    if ($1 == "system-name:") dev=$2
                    if ($1 == "address:") addr=$2
                    if ($1 == "description:") {sub(/^[ ]*description:[ ]*/, ""); desc=$0}
                    if ($1 == "link:") link=$2
                    if ($1 == "state:") state=$2
                    if ($1 == "connected:") connected=$2
                    if ($1 == "global:") global=$2
                }
                END {emit()}'
        } | awk '
            $1 == "addr" {
                active[$2]=1
                if ($3 in owner && owner[$3] != $2) owner[$3]="-"
                else owner[$3]=$2
            }
            $1 == "route" {route[$2]=1}
            $1 == "ndm" {
                name = $2 == "-" ? owner[$3] : $2
                if (!name || name == "-") next
                online[name]=$4
                sub(/^ndm [^ ]+ [^ ]+ [^ ]+ /, "")
                labels[name]=$0
            }
            END {
                for (name in active) {
                    if (route[name] && (!(name in online) || online[name])) print "1", name, labels[name]
                    else if (name in labels) print "0", name, labels[name]
                }
                for (name in labels) if (!(name in active)) print "0", name, labels[name]
            }' |
            jq -Rsc 'split("\n") | map(select(length > 0) | split(" ") |
                {key:.[1],value:{active:(.[0]=="1"),title:(.[2:]|join(" ")|.[:128])}}) | from_entries'
    ) || route_info='{}'
fi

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
            select(type == "object") | (.action // "save") | select(. == "save" or . == "test" or . == "lookup" or . == "probe")' 2>/dev/null) ||
            fail '400 Bad Request' notification_invalid
        if [ "$action" = probe ]; then
            # One request per route. Never pass credentials or mail data to NOOP.
            device=$(printf '%s' "$body" | jq -er --argjson devices "$interfaces" '
                select(keys == ["action","channel","interface"] and .channel == "smtp") |
                .interface | select(type == "string" and (. == "" or (. as $d | $devices | index($d) != null)))
            ' 2>/dev/null) || fail '400 Bad Request' notification_invalid
            read_config
            [ "$source" = "$CONFIG" ] || fail '400 Bad Request' notification_probe_save
            url=$(jq -er '
                .smtp | select((.host | type == "string" and length > 0 and length <= 253 and
                    all(explode[]; . == 45 or . == 46 or (. >= 48 and . <= 57) or
                        (. >= 65 and . <= 90) or (. >= 97 and . <= 122))) and
                    (.port | type == "number" and . == floor and . > 0 and . < 65536) and
                    (.tls == "starttls" or .tls == "implicit")) |
                (if .tls == "implicit" then "smtps://" else "smtp://" end) + .host + ":" + (.port | tostring)
            ' "$source" 2>/dev/null) || fail '400 Bad Request' notification_probe_save
            exec 8>>/opt/var/run/xkeen-manager-notification-test.flock ||
                fail '500 Internal Server Error' notification_file_error
            flock -n 8 || fail '409 Conflict' notification_busy
            set --
            [ -z "$device" ] || set -- --interface "if!$device"
            reply=$(curl -q --noproxy '*' --proto '=smtp,smtps' --ssl-reqd "$@" --silent \
                --connect-timeout 4 --max-time 10 --request NOOP --output /dev/null \
                --write-out '%{response_code}' "$url" 2>/dev/null)
            case "$?" in
                0) if [ "$reply" = 250 ]; then result=ok; else result=smtp; fi ;;
                6) result=dns ;;
                7) result=connect ;;
                28) result=timeout ;;
                35|51|58|59|60|77|83|90|91) result=tls ;;
                45) result=device ;;
                8|56) result=smtp ;;
                *) result=error ;;
            esac
            headers '200 OK'
            printf '{"result":"%s"}\n' "$result"
            exit 0
        fi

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
            "$DIR/failover-notify.sh" test "$channel" >/dev/null 2>&1 || {
                case "$channel:$?" in
                    telegram:20) fail '502 Bad Gateway' notification_telegram_network ;;
                    telegram:21) fail '502 Bad Gateway' notification_telegram_api ;;
                    *) fail '502 Bad Gateway' notification_test_failed ;;
                esac
            }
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
            if type=="object" and (has("routerName") or has("utcOffsetMinutes")) then
                select((keys - ["routerName","utcOffsetMinutes"]) == []) |
                select((has("routerName") | not) or
                    (.routerName | type=="string" and length<=80 and all(explode[]; .>=32 and .!=127))) |
                select((has("utcOffsetMinutes") | not) or
                    (.utcOffsetMinutes | type=="number" and . >= -720 and . <= 840 and . == floor and . % 15 == 0)) |
                ($stored[0] // {}) + .
            else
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
            end end
        ' > "$tmp" 2>/dev/null; then
            fail '400 Bad Request' notification_invalid
        fi
        mv -f "$tmp" "$CONFIG" || fail '500 Internal Server Error' notification_file_error
        source=$CONFIG
        ;;
    *) fail '405 Method Not Allowed' notification_forbidden ;;
esac

headers '200 OK'
confirm=''
if [ "$writable" = true ] && [ "$REQUEST_METHOD" = GET ]; then
    case "${XKM_HTTPS_CONFIRM:-}" in
        *[!0-9a-f]*) ;;
        ??????) confirm=$XKM_HTTPS_CONFIRM ;;
    esac
fi
jq --arg confirm "$confirm" -cs --argjson writable "$writable" --argjson interfaces "$interfaces" --argjson info "$route_info" '
    def enabled: type == "object" and .enabled != false;
    def string: if type == "string" then . else "" end;
    (.[0] // {}) |
    (if $confirm != "" then {httpsConfirm:$confirm} else {} end) +
    {routerName:(.routerName|string), utcOffsetMinutes:(.utcOffsetMinutes |
        if type=="number" and . >= -720 and . <= 840 and . == floor and . % 15 == 0 then . else 0 end),
     writable:$writable, interfaces:$interfaces,
     interfaceInfo:($info | with_entries(select(.key as $name | $interfaces | index($name) != null))),
     telegram:(.telegram | {enabled:enabled, chat_id:(.chat_id | string),
        hasSecret:(.token | string | length > 0)}),
     smtp:(.smtp | {enabled:enabled, host:(.host | string), interface:(.interface | string),
        port:(.port | if type == "number" then . else 587 end),
        tls:(if .tls == "implicit" then "implicit" else "starttls" end),
        username:(.username | string), from:(.from | string), to:(.to | string),
        hasSecret:(.password | string | length > 0)})}
' "$source"
