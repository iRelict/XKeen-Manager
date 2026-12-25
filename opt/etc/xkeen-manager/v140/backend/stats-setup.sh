# Both the automatic installer and the HTTPS wizard use this on a private
# config snapshot. Never change the live files during preparation.
xkm_stage_stats() (
    set -eu
    set +f
    umask 077
    cfgdir=$1
    scratch=$2
    library=$3
    engine=$4
    datadir=$5
    stop_stats() { echo "$1" >&2; exit 1; }
    [ -s "$cfgdir/06_policy.json" ] && [ ! -L "$cfgdir/06_policy.json" ] || exit 1
    [ ! -e "$cfgdir/98_xkm-stats.json" ] && [ ! -L "$cfgdir/98_xkm-stats.json" ] || exit 1
    # Refuse to take over custom APIs, stats and policy fragments, including
    # a disabled API on another port. Only the standard levels-only policy is eligible.
    for f in "$cfgdir/"* "$cfgdir/".*; do
        is_xray_config "$f" || continue
        case "$f" in
            */06_policy.json) continue ;;
            *.json|*.jsonc)
                awk -f "$library/jsonc-strip.awk" "$f" > "$scratch/part" &&
                jq -es 'length==1 and (.[0] | type=="object" and (has("api") or has("stats") or has("policy") | not))' \
                    "$scratch/part" >/dev/null 2>&1 || stop_stats 'Есть особая конфигурация API или policy. Проверьте её вручную.' ;;
            *) stop_stats 'Обнаружен нестандартный формат конфигурации Xray.' ;;
        esac
    done
    awk -f "$library/jsonc-strip.awk" "$cfgdir/06_policy.json" > "$scratch/policy" ||
        stop_stats 'Не удалось прочитать 06_policy.json.'
    jq -ces 'select(length==1) | .[0] |
        select(keys==["policy"] and (.policy|keys==["levels"]) and (.policy.levels|type=="object")) |
        .policy.system={statsOutboundUplink:true,statsOutboundDownlink:true} |
        .stats={} | .api={tag:"xkm-local-stats",listen:"127.0.0.1:10085",services:["StatsService"]}
    ' "$scratch/policy" > "$scratch/fragment" || stop_stats 'Для автоматической настройки требуется стандартный 06_policy.json с policy.levels.'
    XRAY_LOCATION_ASSET="$datadir" "$engine" run -dump -confdir "$cfgdir" > "$scratch/previous" 2>/dev/null ||
        stop_stats 'Xray не смог прочитать исходную конфигурацию.'
    cp "$scratch/fragment" "$cfgdir/98_xkm-stats.json" || exit 1
    XRAY_LOCATION_ASSET="$datadir" "$engine" run -test -confdir "$cfgdir" > "$scratch/test" 2>&1 ||
        stop_stats 'Xray отклонил пробную конфигурацию. Исходные файлы сохранены.'
    XRAY_LOCATION_ASSET="$datadir" "$engine" run -dump -confdir "$cfgdir" > "$scratch/merged" 2>/dev/null &&
        jq -e --slurpfile previous "$scratch/previous" '
            .api.listen=="127.0.0.1:10085" and .api.services==["StatsService"] and
            .policy.levels==$previous[0].policy.levels and
            .policy.system.statsOutboundUplink and .policy.system.statsOutboundDownlink and
            any(.outbounds[]; .tag=="vless-reality")
        ' "$scratch/merged" >/dev/null 2>&1 || stop_stats 'Не удалось проверить локальный API и правила policy в итоговой конфигурации.'
)

# First connection: use the same validated fragment and the scheduled VPN
# start. No service restart from CGI and no untrusted shell input.
xkm_first_stats() (
    set -eu
    dir=$1
    work=$2
    library=$3
    engine=$4
    datadir=$5
    [ -s "$dir/06_policy.json" ] && [ ! -L "$dir/06_policy.json" ] || exit 1
    [ ! -e "$dir/98_xkm-stats.json" ] && [ ! -L "$dir/98_xkm-stats.json" ] || exit 1
    listeners=$(netstat -lnt 2>/dev/null) || exit 1
    if printf '%s\n' "$listeners" | awk '$1~/^tcp/ && $4~/:10085$/ {busy=1} END{exit !busy}'; then exit 1; fi
    mkdir "$work" || exit 1
    # Keep the transaction's validated snapshot unchanged for its race check.
    cp -R "$dir" "$work/configs" || exit 1
    xkm_stage_stats "$work/configs" "$work" "$library" "$engine" "$datadir" >/dev/null 2>&1 || exit 1
)
