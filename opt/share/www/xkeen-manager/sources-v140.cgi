#!/bin/sh

PATH=/opt/bin:/opt/sbin:/bin:/sbin:/usr/bin:/usr/sbin

DAT=/opt/etc/xray/dat
ORIGINAL=/opt/etc/xkeen-manager/routing-original.json
LIVE=/opt/etc/xray/configs/05_routing.json

error() {
    printf 'Status: %s\n' "$1"
    printf 'Content-Type: application/json\n'
    printf 'Cache-Control: no-store\n\n'

    jq -cn --arg message "$2" '{message:$message}'
    exit 0
}

[ "${REQUEST_METHOD:-GET}" = GET ] ||
    error '405 Method Not Allowed' 'Only GET is supported'

[ -d "$DAT" ] && [ -r "$ORIGINAL" ] && [ -r "$LIVE" ] ||
    error '500 Internal Server Error' 'Source configuration unavailable'

[ "$REMOTE_USER" = admin ] ||
    error '403 Forbidden' 'Authentication required'

[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    error '403 Forbidden' 'Invalid host'

CATDIR=/opt/etc/xkeen-manager/v140/backend

catalog=$(jq -ce 'select(type == "array")' \
    "$CATDIR/routing-catalog.json") ||
    error '500 Internal Server Error' 'Cannot read catalog'

effective=$(jq -ce --argjson catalog "$catalog" \
    -f "$CATDIR/routing-catalog.jq" "$ORIGINAL") ||
    error '500 Internal Server Error' 'Cannot build catalog'

rows=$(
    for file in "$DAT/"*.dat; do
        [ -f "$file" ] || continue
        [ -L "$file" ] && continue

        name=${file##*/}

        size=$(ls -ln "$file" | awk '{print $5}')
        modified=$(date -r "$file" +%s 2>/dev/null)

        aliases=$(
            for link in "$DAT/"*.dat; do
                [ -L "$link" ] || continue

                target=$(readlink -f "$link" 2>/dev/null)

                if [ "$target" = "$file" ]; then
                    printf '%s\n' "${link##*/}"
                fi
            done | jq -Rsc 'split("\n") | map(select(length > 0))'
        )

        case "$name" in
            geoip_*) kind=ip ;;
            geosite_*) kind=domain ;;
            *) kind=unknown ;;
        esac

        metadata=null

        case "$name" in
            geoip_xkm_*.dat|geosite_xkm_*.dat)
                meta="/opt/etc/xkeen-manager/v140/source-metadata/$name.json"

                if [ -f "$meta" ]; then
                    metadata=$(jq -ce --arg file "$name" '
                        select(type == "object" and .file == $file)
                    ' "$meta" 2>/dev/null) || metadata=null
                fi
                ;;
        esac

        jq -cn \
            --arg file "$name" \
            --arg size "$size" \
            --arg modified "$modified" \
            --arg kind "$kind" \
            --argjson aliases "$aliases" \
            --argjson metadata "$metadata" \
            '{
                file:$file,
                aliases:$aliases,
                metadata:$metadata,
                kind:$kind,
                size:($size | tonumber? // null),
                modified:($modified | tonumber? // null)
            }' || exit 1
    done
) || error '500 Internal Server Error' 'Cannot enumerate databases'

result=$(
    printf '%s\n' "$rows" |

    jq -cs -L "$CATDIR" \
        --argjson original "$effective" \
        --argjson catalog "$catalog" \
        --slurpfile live "$LIVE" '

        include "routing-ad-defaults";

        def refs:
            .routing.rules[] |
            . as $rule |
            (
                ((.domain // [])[] | {ref:.,type:"domain"}),
                ((.ip // [])[] | {ref:.,type:"ip"})
            ) |
            select(.ref | startswith("ext:")) |
            . + {
                outbound:$rule.outboundTag,
                file:(.ref | split(":")[1]),
                category:(.ref | split(":")[2])
            };

        [$original | refs] as $available |
        [$live[0] | refs | .ref] as $active |
        ($catalog | map({key:.ref,value:{name,description}}) | from_entries) as $editable |

        {
            installed: map(
                . as $db |
                . + {
                    categories: [
                        $available[] |
                        . as $ref |
                        select(
                            .file == $db.file or
                            ($db.aliases | index($ref.file)) != null
                        ) |
                        ($ref.ref | protected_ad_category) as $ad |
                        . + {
                            active:(($active | index($ref.ref)) != null),
                            system:($ad or .outbound != "vless-reality"),
                            adDefault:$ad,
                            removable:(.outbound == "vless-reality" and $editable[$ref.ref] != null and
                                       ($ad | not))
                        } + ($editable[$ref.ref] // {}) |
                        if .system then del(.name,.description) | .removable = false else . end
                    ] | unique_by(.ref)
                }
            )
        }
    '
) || error '500 Internal Server Error' 'Cannot read categories'

printf 'Status: 200 OK\n'
printf 'Content-Type: application/json\n'
printf 'Cache-Control: no-store\n\n'
printf '%s\n' "$result"
