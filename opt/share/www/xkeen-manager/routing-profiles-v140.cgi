#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin

umask 077

DIR=/opt/etc/xkeen-manager
BACKEND="$DIR/v140/backend"
ASSIGNMENT_DIR="$BACKEND"
. "$BACKEND/routing-assignment-state.sh"
DB="$DIR/routing-profiles.json"
LIVE=/opt/etc/xray/configs/05_routing.json

reply() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    jq -n --arg message "$2" '{message:$message}'
    exit
}

[ "$REMOTE_USER" = admin ] ||
    reply "403 Forbidden" "Нет авторизации"

[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply "403 Forbidden" "Недопустимый адрес"

if [ "$REQUEST_METHOD" = GET ]; then
    data=$(jq -ce 'select(.profiles | type == "array")' "$DB") ||
        reply "500 Internal Server Error" "Ошибка чтения профилей"

    printf 'Status: 200 OK\r\n'
    printf 'Content-Type: application/json\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    printf '%s\n' "$data"
    exit
fi

[ "$REQUEST_METHOD" = POST ] ||
    reply "405 Method Not Allowed" "Требуется POST"

[ "$HTTP_X_XKEEN_MANAGER" = 1 ] ||
    reply "403 Forbidden" "Недопустимый запрос"

case "$CONTENT_LENGTH" in
    ''|*[!0-9]*)
        reply "400 Bad Request" "Некорректный запрос"
        ;;
esac

[ "$CONTENT_LENGTH" -le 196608 ] ||
    reply "413 Payload Too Large" "Запрос слишком большой"

body=$(head -c "$CONTENT_LENGTH") ||
    reply "400 Bad Request" "Ошибка чтения запроса"

action=$(printf '%s' "$body" | jq -ser 'select(length == 1) | .[0] | .action | strings') ||
    reply "400 Bad Request" "Некорректное действие"

[ "$action" = update ] || [ "$action" = import ] || [ "$CONTENT_LENGTH" -le 4096 ] ||
    reply "413 Payload Too Large" "Запрос слишком большой"

id=$(printf '%s' "$body" | jq -r '.id | strings')

case "$action" in
    save|rename|import)
        name=$(printf '%s' "$body" | jq -er '
            .name |
            select(type == "string") |
            select(length > 0 and length <= 60) |
            select(all(explode[]; . >= 32 and . != 127))
        ') || reply "400 Bad Request" "Некорректное название"
        ;;
    update)
        [ -n "$id" ] || reply "400 Bad Request" "Некорректный профиль"
        ;;
    delete) ;;
    *) reply "400 Bad Request" "Неизвестное действие" ;;
esac

exec 9>/opt/var/run/xkeen-manager.flock ||
    reply "500 Internal Server Error" "Ошибка блокировки"

flock -n 9 ||
    reply "409 Conflict" "Другая операция уже выполняется"

tmp=$(mktemp "$DIR/.routing-profiles.XXXXXX") ||
    reply "500 Internal Server Error" "Ошибка создания файла"

trap 'rm -f "$tmp"' EXIT

if [ "$action" = save ]; then

    count=$(jq '.profiles | length' "$DB")

    [ "$count" -lt 50 ] ||
        reply "409 Conflict" "Достигнут лимит профилей"

    enabled=$(jq -ce '[
        .routing.rules[] |
        select(.outboundTag == "vless-reality") |
        ((.domain // []) + (.ip // []))[] |
        select(startswith("ext:"))
    ]' "$LIVE") ||
        reply "500 Internal Server Error" "Ошибка чтения маршрутизации"

    snapshot=$(jq -Sc . "$LIVE") ||
        reply "500 Internal Server Error" "Ошибка чтения маршрутизации"
    category_state=$(read_assignments "$snapshot") ||
        reply "500 Internal Server Error" "Ошибка чтения назначений категорий"

    custom=$(jq -ce -L "$BACKEND" 'include "routing-custom-read"; read_custom' "$LIVE") ||
        reply "500 Internal Server Error" "Ошибка чтения правил"

    options=$(jq -ce -f "$BACKEND/routing-options-read.jq" "$LIVE") ||
        reply "500 Internal Server Error" "Ошибка чтения режима"

    if ! printf '%s\n%s\n' "$custom" "$category_state" | jq -se --slurpfile db "$DB" --arg id "$(date +%s)-$$" \
        --arg name "$name" \
        --argjson enabled "$enabled" \
        --argjson options "$options" \
        '
        .[1] as $category_state | .[0] as $custom | $db[0] |
        if any(.profiles[]; .name == $name) then
            error("Duplicate profile")
        else
            .profiles += [{
                id:$id,
                name:$name,
                enabled:$enabled,
                custom:($custom + ($category_state.paused // {})),
                options: ($options + {asn:$category_state.asn}),
                assignments:$category_state.assignments
            }]
        end
    ' > "$tmp"; then
        reply "409 Conflict" "Профиль с таким названием уже существует"
    fi

    message="Профиль сохранён"

else

    if [ "$action" = import ]; then
        id="$(date +%s)-$$"
        jq -e --arg id "$id" --arg name "$name" '
            (.profiles|length)<50 and all(.profiles[]; .name!=$name and .id!=$id)
        ' "$DB" >/dev/null || reply "409 Conflict" "Профиль уже существует или достигнут лимит"
    else
    jq -e --arg id "$id" '
        any(.profiles[]; .id == $id)
    ' "$DB" >/dev/null ||
        reply "404 Not Found" "Профиль не найден"

    fi
    if [ "$action" = rename ]; then

        jq --arg id "$id" --arg name "$name" '
            if any(.profiles[]; .name == $name and .id != $id) then
                error("Duplicate profile")
            else
                (.profiles[] | select(.id == $id) | .name) = $name
            end
        ' "$DB" > "$tmp" ||
            reply "409 Conflict" "Название уже используется"

        message="Профиль переименован"
    elif [ "$action" = update ] || [ "$action" = import ]; then
        settings=$(printf '%s' "$body" | jq -ce -L "$BACKEND" \
            --slurpfile profiles "$DB" --arg id "$id" \
            --slurpfile original "$DIR/routing-original.json" \
            --slurpfile catalog "$BACKEND/routing-catalog.json" \
            --slurpfile live "$LIVE" '
            include "routing-assignments";
            include "routing-asn";
            (($original[0] | vpn_refs) + [$catalog[0][].ref]) as $available |
            (($original[0] | vpn_domain_refs) + [$catalog[0][] | select(.kind == "domain") | .ref]
                | ad_candidates) as $ad_allowed |
            select(.options | type == "object" and
                (.mode == "selective" or .mode == "foreign") and
                (.asnEnabled | type == "boolean")) |
            select(.enabled | type == "array" and
                length == (unique | length) and all(.[]; type == "string")) |
            select(.options.asnEnabled == false or
                any($live[0].routing.rules[]; .ruleTag == "custom-asn-vpn")) |
            select(.options.mode == "foreign" or all(.enabled[];
                . as $source | ($available | index($source)) != null)) |
            . as $request |
            (first($profiles[0].profiles[] | select(.id == $id)) // {}) as $old_profile |
            $old_profile.assignments as $previous |
            ($request.assignments //
                (if $previous == null then null
                 elif .options.mode == "foreign" then $previous
                 else $previous | .vpn = $request.enabled |
                    .direct -= $request.enabled | .block -= $request.enabled
                 end)) as $assignments |
            {
                enabled: (if .options.mode == "foreign" then []
                    else ($assignments.vpn // .enabled) end),
                options: (.options | {mode, asnEnabled} +
                    (if .asn != null then {asn:(.asn | validate_asn)}
                     elif $old_profile.options.asn != null then {asn:$old_profile.options.asn}
                     else {} end))
            } +
            (if $assignments == null then {}
             else {assignments: ($assignments | validate_assignments($available; $ad_allowed))}
             end)
        ' 2>/dev/null) || reply "400 Bad Request" "Некорректные источники или режим профиля"

        custom=$(printf '%s' "$body" | jq -c '.custom' |
            jq -ce -f "$BACKEND/routing-custom-validate.jq" 2>&1) || {
            case "$custom" in
                *"Conflicting blocked destination"*)
                    reply "400 Bad Request" "Один домен или IP-сеть указан и в блокировке, и в другом пользовательском поле"
                    ;;
                *) reply "400 Bad Request" "Некорректный домен или IP-подсеть" ;;
            esac
        }

        printf '%s\n%s\n' "$settings" "$custom" |
            jq -se --slurpfile db "$DB" --arg id "$id" --arg action "$action" --arg name "$name" '
                (.[0] + {custom: .[1]}) as $settings |
                $db[0] |
                if $action=="import" then .profiles += [$settings + {id:$id,name:$name}] else (.profiles[] | select(.id == $id)) += $settings end
            ' > "$tmp" ||
            reply "500 Internal Server Error" "Ошибка обновления профиля"

        message="Профиль обновлён"
    else
        jq --arg id "$id" '
            .profiles |= map(select(.id != $id))
        ' "$DB" > "$tmp" ||
            reply "500 Internal Server Error" "Ошибка удаления"

        message="Профиль удалён"
    fi
fi

mv -f "$tmp" "$DB" ||
    reply "500 Internal Server Error" "Ошибка сохранения"

reply "200 OK" "$message"
