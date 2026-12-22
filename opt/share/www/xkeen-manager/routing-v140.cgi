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

[ "$HTTP_HOST" = "192.168.1.1:8080" ] ||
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
        "/opt/etc/xkeen-manager/v140/backend/routing-prepare.sh" "$enabled" --apply --custom-stdin "$options" "$assignments" 2>&1); then
        printf '%s\n' "$result" > /opt/var/log/xkeen-manager-routing-api.log

        case "$result" in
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

# Read the custom rules from the same parsed snapshot used for the response.
data=$(jq -cse -L "$CATDIR" \
    --argjson original "$effective" --argjson catalog "$catalog" --argjson categoryState "$category_state" '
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

    def system_exceptions:
        reduce (.routing.rules | to_entries[]) as $entry ({private: [], ru: []};
            $entry.value as $rule |
            ($rule.ip |
                if . == ["ext:geoip_v2fly.dat:private"] then "private"
                elif . == ["ext:geoip_v2fly.dat:ru"] then "ru"
                else null
                end
            ) as $name |
            if $name != null and $rule.outboundTag == "direct" and
                ($rule.type // "field") == "field" and
                (($rule | keys - ["type", "ruleTag", "inboundTag", "ip", "outboundTag"]) | length == 0) and
                (($rule.ruleTag // "") == "" or ($name == "private" and $rule.ruleTag == "xkm-private-guard"))
            then .[$name] += [{position: ($entry.key + 1), inbounds: ($rule.inboundTag // [])}]
            else .
            end
        );

    .[1] as $presets | .[0] |
    # With no saved store, derive assignments from the snapshot already parsed here.
    ($categoryState // {
        assignments: (try active_assignments catch ("" | halt_error(43))),
        saved: false
    }) as $state |
    (try read_custom catch ("" | halt_error(42))) as $custom |
    .routing as $r |
    read_options as $options |
    {
        options: $options,
        domainStrategy: $r.domainStrategy,
        defaultOutbound: (if $options.mode == "selective" then "direct" else "vless-reality" end),
        ruleCount: ($r.rules | length),
        systemExceptions: system_exceptions,
        available: ($original | vpn_refs), catalog: $catalog,
        adCategories: ($original | vpn_domain_refs | ad_candidates),
        enabled: (if $categoryState == null then $state.assignments.vpn else vpn_refs end),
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
                    .options == $current.options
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
