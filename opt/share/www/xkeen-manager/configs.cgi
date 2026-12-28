#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

BASE=/opt/etc/xray
ACTIVE="$BASE/configs/04_outbounds.json"
LOCK=/opt/var/run/xkeen-manager.flock

reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
    jq -n --arg message "$2" '{message:$message}'
    exit
}

[ "$REMOTE_USER" = admin ] &&
[ "$REQUEST_METHOD" = POST ] &&
[ "$HTTP_X_XKEEN_MANAGER" = 1 ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply "403 Forbidden" "Недопустимый запрос"

case "$CONTENT_LENGTH" in
    ''|*[!0-9]*) reply "400 Bad Request" "Некорректный запрос" ;;
esac

[ "$CONTENT_LENGTH" -le 131072 ] ||
    reply "413 Payload Too Large" "Конфиг слишком большой"

body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)

printf '%s' "$body" | jq -es 'length == 1 and (.[0]|type == "object")' >/dev/null 2>&1 ||
    reply "400 Bad Request" "Некорректный JSON"

action=$(printf '%s' "$body" | jq -r '.action')
name=$(printf '%s' "$body" | jq -r '.name')

case "$name" in
    ''|before_*|*[!a-zA-Z0-9_-]*)
        reply "400 Bad Request" "Некорректное имя профиля" ;;
esac

[ "${#name}" -le 80 ] ||
    reply "400 Bad Request" "Слишком длинное имя"

case "$action" in
    get|create|update|delete|restore-meta) ;;
    *) reply "400 Bad Request" "Неизвестное действие" ;;
esac

file="$BASE/04_outbounds_${name}.bak"

exec 9>"$LOCK" || reply "500 Internal Server Error" "Ошибка блокировки"
flock -n 9 ||
    reply "409 Conflict" "Другая операция уже выполняется"

dir=""
candidate=""

cleanup() {
    if [ -n "$dir" ]; then
        rm -rf "$dir"
    fi
    [ -z "$candidate" ] || rm -f "$candidate"
}

trap cleanup EXIT

if [ "$action" = create ]; then
    [ ! -e "$file" ] && [ ! -L "$file" ] ||
        reply "409 Conflict" "Профиль уже существует"
else
    [ -f "$file" ] && [ ! -L "$file" ] ||
        reply "404 Not Found" "Профиль не найден"
fi

if [ "$action" = restore-meta ]; then
    # Compare under the same lock used by both profile and metadata writers.
    # An ID alone is not evidence that these are the same VPN.
    meta=/opt/etc/xkeen-manager/meta.json
    printf '%s' "$body" | jq -e --slurpfile saved "$file" '
        ($saved|length)==1 and (.config==$saved[0]) and
        (.config.outbounds|type=="array" and length>0) and
        ((has("reconnect")|not) or (.reconnect|IN("off","normal","persistent"))) and
        ([.title, (.comment // "")] | all(.[]; type=="string" and length<=1000))
    ' >/dev/null || reply "409 Conflict" "Профиль с этим ID отличается от копии. Данные не изменены."
    candidate=$(mktemp "$meta.XXXXXX") || reply "500 Internal Server Error" "Ошибка создания файла"
    printf '%s' "$body" | jq -e --slurpfile meta "$meta" '
        . as $p | $meta[0] | select(.profiles|type=="object") |
        .profiles[$p.name] |= (
            if ((.title // "")=="" or .title==$p.name) and $p.title!="" and $p.title!=$p.name
            then .title=$p.title else . end |
            if (.comment // "")=="" and ($p.comment // "")!="" then .comment=$p.comment else . end |
            if .reconnect==null and $p.reconnect!=null then .reconnect=$p.reconnect else . end
        ) |
        if .profiles[$p.name]==null then del(.profiles[$p.name]) else . end
    ' > "$candidate" || reply "500 Internal Server Error" "Ошибка чтения метаданных"
    if jq -e --slurpfile old "$meta" '.==$old[0]' "$candidate" >/dev/null; then
        reply "200 OK" "unchanged"
    fi
    mv -f "$candidate" "$meta" || reply "500 Internal Server Error" "Ошибка сохранения"
    candidate=""
    reply "200 OK" "restored"
fi

if [ "$action" = get ]; then
    printf 'Content-Type: application/json\r\nCache-Control: no-store\r\n\r\n'
    jq '{config:.}' "$file"
    exit
fi

if [ "$action" = update ] || [ "$action" = delete ]; then
    if pidof xray >/dev/null 2>&1 && cmp -s "$file" "$ACTIVE"; then
        reply "409 Conflict" "Сначала переключись на другой профиль"
    fi
fi

if [ "$action" = delete ]; then
    rm -f "$file" ||
        reply "500 Internal Server Error" "Ошибка удаления"

    /opt/etc/xkeen-manager/prune.sh ||
        reply "500 Internal Server Error" "Профиль удалён, ошибка очистки метаданных"
    reply "200 OK" "Профиль удалён"
fi

candidate=$(mktemp "$BASE/.xkeen-manager.XXXXXX") ||
    reply "500 Internal Server Error" "Ошибка создания файла"

printf '%s' "$body" | jq -e '.config | {outbounds:.outbounds}' > "$candidate" ||
    reply "400 Bad Request" "Некорректный конфиг"

jq -e '
    (.outbounds | type == "array") and
    all(.outbounds[] | select(.protocol=="hysteria");
        (.settings.address|type=="string" and length>0) and
        (.settings.port|type=="number" and floor==. and .>=1 and .<=65535) and
        .streamSettings.tlsSettings.certificates==null and
        .settings.version==2 and .streamSettings.hysteriaSettings.version==2 and
        .streamSettings.network=="hysteria" and .streamSettings.security=="tls" and
        (.streamSettings.tlsSettings.allowInsecure//false)==false and
        .proxySettings==null and .streamSettings.sockopt.dialerProxy==null) and
    ([.outbounds[] | select(.tag == "direct" and .protocol == "freedom")] | length == 1) and
    ([.outbounds[] | select(.tag == "vless-reality" and (.protocol | IN("vless","hysteria")))] | length == 1)
' "$candidate" >/dev/null 2>&1 ||
    reply "400 Bad Request" "Нужны direct и vless-reality (VLESS или Hysteria 2 с TLS)"

dir=$(mktemp -d /opt/tmp/xkeen-test.XXXXXX) ||
    reply "500 Internal Server Error" "Ошибка проверки"

helper=/opt/etc/xkeen-manager/v140/backend/xray-config-snapshot.sh
[ -r "$helper" ] || reply "500 Internal Server Error" "Ошибка проверки"
. "$helper"
original="$dir/.original-outbounds"
copy_xray_config_snapshot "$BASE/configs" "$dir" 04_outbounds.json "$original" &&
cp "$candidate" "$dir/04_outbounds.json" ||
    reply "500 Internal Server Error" "Ошибка копирования"

XRAY_LOCATION_ASSET="$BASE/dat" \
/opt/sbin/xray run -test -confdir "$dir" >/dev/null 2>&1 ||
    reply "400 Bad Request" "Конфигурация Xray не прошла проверку"

xray_config_snapshot_matches "$BASE/configs" "$dir" 04_outbounds.json "$original" ||
    reply "409 Conflict" "Конфигурация изменена вручную"

chmod 600 "$candidate" &&
mv -f "$candidate" "$file" ||
    reply "500 Internal Server Error" "Ошибка сохранения"

reply "200 OK" "Конфигурация сохранена"
