#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin

umask 077

DIR=/opt/etc/xkeen-manager
ROUTING=/opt/etc/xray/configs/05_routing.json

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

[ -f "$ROUTING" ] ||
    reply "404 Not Found" "Конфигурация не найдена"

if [ "$REQUEST_METHOD" = POST ]; then

    [ "$HTTP_X_XKEEN_MANAGER" = 1 ] ||
        reply "403 Forbidden" "Недопустимый запрос"

    case "$CONTENT_LENGTH" in
        ''|*[!0-9]*)
            reply "400 Bad Request" "Некорректный запрос"
            ;;
    esac

    [ "$CONTENT_LENGTH" -le 196608 ] ||
        reply "413 Payload Too Large" "Запрос слишком большой"

    body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)

    if [ "$(printf '%s' "$body" | jq -r '.action')" = lookup_asn ]; then
        number=$(printf '%s' "$body" | jq -er -L "$DIR/v140/backend" '
            include "routing-asn"; .number | select(asn_number)
        ' 2>/dev/null) || reply "400 Bad Request" "Некорректный номер ASN"
        response=$(curl -fsS --connect-timeout 4 --max-time 12 --max-filesize 4194304 \
            "https://stat.ripe.net/data/ris-prefixes/data.json?resource=$number&types=o&list_prefixes=true&noise=filter") ||
            reply "502 Bad Gateway" "Не удалось получить подсети RIPEstat"
        result=$(printf '%s' "$response" | jq -ce -L "$DIR/v140/backend" --argjson number "$number" '
            include "routing-asn";
            select(.status == "ok") |
            {number:$number, enabled:false, action:"vpn",
             prefixes: ((.data.prefixes.v4.originating // []) + (.data.prefixes.v6.originating // []) | unique)} |
            {enabled:false,entries:[.]} | validate_asn | .entries[0]
        ' 2>/dev/null) || reply "422 Unprocessable Entity" "Нет подходящих подсетей либо список превышает лимит"
        printf 'Status: 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n%s\n' "$result"
        exit
    fi

    asn=$(printf '%s' "$body" | jq -cr -L "$DIR/v140/backend" '
        include "routing-asn"; .options.asn | if . == null then "" else validate_asn end
    ' 2>/dev/null) || reply "400 Bad Request" "Некорректные настройки ASN"

    enabled=$(printf '%s' "$body" | jq -ce '
        .enabled |
        select(type == "array") |
        select(all(.[]; type == "string"))
    ' 2>/dev/null) ||
        reply "400 Bad Request" "Некорректные источники"

    # XKM_CUSTOM_API

    custom=$(printf '%s' "$body" | jq -c '.custom')

    if [ "$custom" = null ]; then
        custom=""
    else
        custom=$(printf '%s' "$custom" |
            jq -ce -f "/opt/etc/xkeen-manager/v140/backend/routing-custom-validate.jq" 2>&1) || {
            case "$custom" in
                *"Conflicting blocked destination"*)
                    reply "400 Bad Request" "Один домен или IP-сеть указан и в блокировке, и в другом пользовательском поле"
                    ;;
                *) reply "400 Bad Request" "Некорректный домен или IP-подсеть" ;;
            esac
        }
    fi

    # XKM_OPTIONS_API

    options=$(printf '%s' "$body" | jq -c '.options')

    if [ "$options" = null ]; then
        options=""
    else
        options=$(printf '%s' "$options" | jq -ce '
            select(type == "object") |
            select(.mode == "selective" or .mode == "foreign") |
            select((.asnEnabled | type) == "boolean") |
            {mode,asnEnabled}
        ' 2>/dev/null) ||
            reply "400 Bad Request" "Некорректный режим"
    fi

    assignments=$(printf '%s' "$body" | jq -r '
        if .assignments == null then ""
        elif (.assignments | type) == "object" then (.assignments | tojson)
        else error("Invalid category assignments")
        end
    ' 2>/dev/null) || reply "400 Bad Request" "Некорректные назначения категорий"

    if result=$(printf '%s\n' "$custom" |
        "/opt/etc/xkeen-manager/v140/backend/routing-prepare.sh" "$enabled" --apply --custom-stdin "$options" "$assignments" "$asn" 2>&1); then
        printf '%s\n' "$result" > /opt/var/log/xkeen-manager-routing-api.log

        case "$result" in
            *"WARN: XKM_STATS_UNREACHABLE"*)
                reply "200 OK" "Маршрутизация применена. Статистика недоступна на 127.0.0.1:10085."
                ;;
            *"No changes required"*)
                reply "200 OK" "Нет изменений"
                ;;
            *"Category assignments saved"*)
                reply "200 OK" "Назначения категорий сохранены"
                ;;
            *)
                reply "200 OK" "Маршрутизация сохранена"
                ;;
        esac
    else
        printf '%s\n' "$result" > /opt/var/log/xkeen-manager-routing-api.log

        case "$result" in
            *"Traffic snapshot failed"*)
                reply "500 Internal Server Error" "Не удалось сохранить счётчики. Проверьте xkeen-manager-traffic.log. Правила сохранены в прежнем виде."
                ;;
            *"Xray changed before publication"*)
                reply "409 Conflict" "Xray перезапустился во время проверки. Обновите страницу."
                ;;
            *"Xray validation failed"*)
                reply "400 Bad Request" "Xray отклонил правила. Проверьте файлы GeoSite и GeoIP и выбранные категории."
                ;;
            *"Rollback restart failed"*|*"Rollback file restore failed"*|*"Assignment restore failed"*)
                reply "500 Internal Server Error" "Откат не завершён. Проверьте состояние XKeen и журнал маршрутизации."
                ;;
            *"Another operation is running"*)
                reply "409 Conflict" "Другая операция уже выполняется"
                ;;
            *"Routing configuration changed externally"*)
                reply "409 Conflict" "Конфигурация изменена вручную"
                ;;
            *"Invalid category assignments"*|*"Ambiguous category type"*)
                reply "400 Bad Request" "Проверьте назначения и доступность категорий"
                ;;
            *"Unexpected category routing priorities"*)
                reply "409 Conflict" "Порядок системных правил не позволяет безопасно применить назначения"
                ;;
            *"category blackhole outbound"*)
                reply "409 Conflict" "Проверьте отдельный выход blackhole для категорий"
                ;;
            *"Rollback OK"*)
                reply "500 Internal Server Error" "Ошибка запуска. Предыдущая конфигурация восстановлена"
                ;;
            *)
                reply "500 Internal Server Error" "Ошибка применения. Проверьте журнал маршрутизации"
                ;;
        esac
    fi
fi

[ "$REQUEST_METHOD" = GET ] ||
    reply "405 Method Not Allowed" "Требуется GET или POST"

presets=$(jq -ce ".profiles | arrays" "$DIR/routing-profiles.json" 2>/dev/null || printf "[]")
CATDIR=/opt/etc/xkeen-manager/v140/backend
ASSIGNMENT_DIR="$CATDIR"
. "$CATDIR/routing-assignment-state.sh"

snapshot=$(jq -Sc . "$ROUTING") ||
    reply "500 Internal Server Error" "Ошибка чтения конфигурации"
category_state=null
if [ -e "$ASSIGNMENT_DIR/routing-assignments.json" ]; then
    category_state=$(read_assignments "$snapshot") ||
        reply "500 Internal Server Error" "Ошибка чтения назначений категорий"
fi

catalog=$(jq -ce 'select(type == "array")' \
    "$CATDIR/routing-catalog.json") ||
    reply "500 Internal Server Error" "Ошибка каталога"

effective=$(jq -ce --argjson catalog "$catalog" \
    -f "$CATDIR/routing-catalog.jq" \
    "$DIR/routing-original.json") ||
    reply "500 Internal Server Error" "Ошибка построения каталога"

dat=/opt/etc/xray/dat
source_aliases=$(
    for link in "$dat/"*.dat; do
        [ -L "$link" ] || continue
        target=$(readlink -f "$link" 2>/dev/null) || continue
        [ -f "$target" ] && [ "${target%/*}" = "$dat" ] || continue
        case "${link##*/}:${target##*/}" in *[!A-Za-z0-9._:-]*) continue ;; esac
        printf '%s\t%s\n' "${link##*/}" "${target##*/}"
    done | jq -Rnc '[inputs | split("\t") | {key:.[0],value:.[1]}] | from_entries'
) || source_aliases='{}'

# Read the custom rules from the same parsed snapshot used for the response.
data=$(jq -cse -L "$CATDIR" \
    --argjson original "$effective" --argjson catalog "$catalog" --argjson categoryState "$category_state" \
    --argjson sourceAliases "$source_aliases" '
    include "routing-assignments";
    include "routing-custom-read";
    def read_options:
.routing.rules | to_entries as $rules |

[$rules[] |
 select(
            (.value | del(.type) | keys) == ["inboundTag","outboundTag"] and
     (.value.inboundTag | sort) == ["redirect","tproxy"]
 )] as $fallback |

[$rules[] |
 select(.value.ruleTag == "custom-asn-vpn")] as $asn |

        if ($fallback | length) != 1 or ($asn | length) > 1 then
    error("Unknown routing structure")
else
    {
        mode: (
            if $fallback[0].value.outboundTag == "direct" then
                "selective"
            elif $fallback[0].value.outboundTag == "vless-reality" then
                "foreign"
            else
                error("Unknown routing mode")
            end
        ),
            asnEnabled: (($asn | length) == 1 and $asn[0].key < $fallback[0].key)
    }
end
    ;

    def system_exceptions($name):
        [.routing.rules | to_entries[] | .key as $position | .value |
         select(.outboundTag == "direct" and (.type // "field") == "field" and
             .ip == [("ext:geoip_v2fly.dat:" + $name)] and
             ((keys - ["type", "ruleTag", "inboundTag", "ip", "outboundTag"]) | length == 0) and
             ((.ruleTag // "") == "" or ($name == "private" and .ruleTag == "xkm-private-guard"))) |
         {position: ($position + 1), inbounds: (.inboundTag // [])}];

    .[1] as $presets | .[0] |
    # With no saved store, derive assignments from the snapshot already parsed here.
    ($categoryState // {
        assignments: (try active_assignments catch ("" | halt_error(43))),
        saved: false
    }) as $state |
    (try read_custom catch ("" | halt_error(42))) as $custom |
    .routing as $r |
    {
        options: (read_options + (if ($state.asn.entries // [] | length) > 0 or $state.asn.legacyAction != null
                                 then {asn:$state.asn} else {} end)),
        domainStrategy: $r.domainStrategy,
        defaultOutbound: (if (read_options | .mode) == "selective" then "direct" else "vless-reality" end),
        ruleCount: ($r.rules | length),
        systemExceptions: {private: system_exceptions("private"), ru: system_exceptions("ru")},
        available: ($original | vpn_refs), catalog: $catalog, sourceAliases: $sourceAliases,
        adCategories: ($original | vpn_domain_refs | ad_candidates),
        enabled: vpn_refs,
        assignments: $state.assignments,
        assignmentsSaved: $state.saved,
        categoryAssignmentsPending: (
            if $categoryState == null then false
            else (active_assignments | category_effects) != ($state.assignments | category_effects)
            end
        ),
        custom: $custom,
        rules: [
            $r.rules[] | {
                tag: (.ruleTag // ""),
                outbound: .outboundTag,
                inbounds: (.inboundTag // []),
                domainCount: ((.domain // []) | length),
                ipCount: ((.ip // []) | length),
                sources: (
                    ((.domain // []) + (.ip // [])) |
                    map(select(startswith("ext:")))
                )
            }
        ]
    }
    | . as $current |
    . + {
        activeProfile: (
            [
                $presets[] |
                select(
                    ($current.categoryAssignmentsPending | not) and
                    ((.assignments // {
                        vpn: (if .options.mode == "foreign" then $current.assignments.vpn else .enabled end),
                        direct: [], block: []
                    }) | map_values(sort)) == ($current.assignments | map_values(sort)) and
                    (.custom | .blockDomains //= [] | .blockIPs //= []) ==
                        ($current.custom | .blockDomains //= [] | .blockIPs //= []) and
                    (.options | del(.asn)) == ($current.options | del(.asn)) and
                    ((.options.asn // {enabled:false,entries:[]}) ==
                        ($current.options.asn // {enabled:false,entries:[]}))
                ) |
                .name
            ][0] // null
        )
    }
' 2>/dev/null <<XKM_GET_INPUT
$snapshot
$presets
XKM_GET_INPUT
) || {
    case "$?" in
        42) reply "500 Internal Server Error" "Ошибка чтения пользовательских правил" ;;
        43) reply "500 Internal Server Error" "Ошибка чтения назначений категорий" ;;
    esac
    reply "500 Internal Server Error" "Ошибка чтения конфигурации"
}

printf 'Status: 200 OK\r\n'
printf 'Content-Type: application/json\r\n'
printf 'Cache-Control: no-store\r\n\r\n'
printf '%s\n' "$data"
