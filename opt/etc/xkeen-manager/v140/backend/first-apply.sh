# Shared transaction. The CGI authenticates the request. The SSH wizard
# runs as root and supplies the same JSON on stdin. Caller defines reply/fail/deny.
umask 077
optroot=${X%/etc/xray}
www=$optroot/share/www/xkeen-manager
exec 8>"$optroot"/var/run/xkeen-manager-probe.flock
flock -n 8 || reply '409 Conflict' 'Уже идёт проверка VPN.'
exec 9>"$optroot"/var/run/xkeen-manager.flock
flock -n 9 || reply '409 Conflict' 'Manager занят. Повторите попытку.'
. "${first_helpers:-$B/first-run.sh}"
. "$B/xray-config-snapshot.sh"
matches() {
    [ -f "$pending" ] && [ ! -L "$pending" ] &&
    xkm_factory_pair "$C" && (cd "$C" && sha256sum -c "$pending" >/dev/null 2>&1)
}
matches || deny
tmp=$(mktemp -d "$optroot"/tmp/xkm-first.XXXXXX) || fail 'Недоступна временная папка.'
dir=$tmp/probe
probe_pid=''
changed=no
restart=no
running=no
committed=no
base_pid=$(pidof xray || :)
[ -z "$base_pid" ] || running=yes
restore() {
    if [ -f "$tmp/stats/fragment" ] && [ "$C/98_xkm-stats.json" -ef "$tmp/stats/fragment" ]; then
        rm -f "$C/98_xkm-stats.json" || return 1
    fi
    for f in "$out" "$route"; do
        if cmp -s "$C/$f" "$tmp/config/$f"; then
            cp -p "$saved/$f" "$C/.xkm-restore-$$" && mv -f "$C/.xkm-restore-$$" "$C/$f" || return 1
        else
            cmp -s "$C/$f" "$saved/$f" || return 1
        fi
    done
    if [ "$reuse" = no ] && [ -e "$profile" ] && [ "$profile" -ef "$X/.xkm-profile-$$" ]; then
        cmp -s "$profile" "$tmp/config/$out" && rm -f "$profile" || return 1
    fi
    if cmp -s "$db" "$tmp/presets"; then
        cp -p "$tmp/presets.before" "$M/.xkm-routes-$$" && mv -f "$M/.xkm-routes-$$" "$db" || return 1
    else
        cmp -s "$db" "$tmp/presets.before" || return 1
    fi
    if [ -f "$www/panel-ready.html" ] && cmp -s "$www/index.html" "$www/panel-ready.html"; then
        cp -p "$www/first-run.html" "$www/.xkm-index-$$" &&
            mv -f "$www/.xkm-index-$$" "$www/index.html" || return 1
    fi
    if [ "$restart" = yes ]; then
        if [ "$running" = yes ]; then
            XKEEN_FOREGROUND=1 "$optroot"/sbin/xkeen -restart 8>&- 9>&- >/dev/null 2>&1 && pidof xray >/dev/null || return 1
        else
            XKEEN_FOREGROUND=1 "$optroot"/sbin/xkeen -stop 8>&- 9>&- >/dev/null 2>&1 || return 1
        fi
    fi
}
cleanup() {
    trap - EXIT
    trap '' HUP INT TERM
    if [ -n "$probe_pid" ]; then kill "$probe_pid" 2>/dev/null || :; wait "$probe_pid" 2>/dev/null || :; fi
    if [ "$changed" = yes ] && [ "$committed" = no ] && [ -f "$pending" ]; then
        if ! restore; then echo 'First setup rollback incomplete. Check first-run.backup.' >&2; fi
    fi
    rm -f "$www/.xkm-index-$$" "$M/.xkm-routes-$$" "$C/.xkm-first-$$" "$X/.xkm-profile-$$" "$C/.xkm-restore-$$"
    rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
abort() {
    msg=$1
    if [ "$changed" = yes ]; then
        changed=no
        restore || fail 'Не завершён откат. Проверьте копию /opt/etc/xkeen-manager/first-run.backup по SSH.'
    fi
    fail "$msg"
}

head -c "$CONTENT_LENGTH" > "$tmp/request" 2>/dev/null || :
[ "$(wc -c < "$tmp/request")" -eq "$CONTENT_LENGTH" ] ||
    reply '400 Bad Request' 'Получена часть профиля. Повторите отправку.'
reuse=no
if jq -es 'length==1 and (.[0]|type=="object" and has("saved"))' "$tmp/request" >/dev/null 2>&1; then
    name=$(jq -er '.saved | select(type=="string" and length>=1 and length<=80 and
        all(explode[]; (.>=65 and .<=90) or (.>=97 and .<=122) or (.>=48 and .<=57) or .==45 or .==95))' "$tmp/request") || deny
    xkm_id "$name" || deny
    profile=$X/04_outbounds_${name}.bak
    xkm_exit "$profile" || deny
    cp "$profile" "$tmp/out" && cmp -s "$profile" "$tmp/out" || deny
    jq -e '.mode|IN("selective","foreign")' "$tmp/request" >/dev/null ||
        reply '400 Bad Request' 'Выберите режим маршрутизации.'
    reuse=yes
else
validator=${first_validator:-$B/first-profile.jq}
jq -es -f "$validator" "$tmp/request" > "$tmp/out" 2>/dev/null || {
    case "$?" in
        3) fail 'jq не смог загрузить first-profile.jq. Проверьте версию jq и файлы Manager.' ;;
        10|4) reason='Ожидается один JSON с настройками профиля.' ;;
        11) reason='Имя профиля: 1–48 латинских букв, цифр, дефисов или подчёркиваний. Префикс before_ зарезервирован.' ;;
        12) reason='Выберите режим маршрутизации и повторите отправку.' ;;
        13) reason='Проверьте выход VLESS. В JSON нужен один сервер VLESS без дополнительных прокси.' ;;
        14) reason='Первый VPN не поддерживает цепочку прокси. Уберите proxySettings и dialerProxy.' ;;
        15) reason='Проверьте адрес сервера, порт (1–65535), ID пользователя и encryption=none. Нужен один сервер и один пользователь.' ;;
        16) reason='Этот транспорт не поддерживается. Выберите TCP или RAW.' ;;
        17) reason='Нужен параметр security=reality или security=tls.' ;;
        18) reason='REALITY: проверьте имя сервера sni (serverName). Уберите пробелы.' ;;
        19) reason='REALITY: проверьте публичный ключ pbk (publicKey). Уберите пробелы.' ;;
        20) reason='Проверьте параметры TLS. Встроенные сертификаты и allowInsecure=true запрещены.' ;;
        *) reason='Ошибка чтения структуры JSON. Проверьте поля settings и streamSettings.' ;;
    esac
    reply '400 Bad Request' "$reason"
}
name=$(jq -r '.name' "$tmp/request")
profile=$X/04_outbounds_${name}.bak
[ ! -e "$profile" ] && [ ! -L "$profile" ] || deny
fi
mkdir "$tmp/config" "$dir"
copy_xray_config_snapshot "$C" "$tmp/config" "$out" "$tmp/prev" || fail 'Не удалось прочитать конфигурацию Xray.'
cmp -s "$tmp/prev" "$C/$out" && cmp -s "$tmp/config/$route" "$C/$route" || deny
cp "$tmp/config/$route" "$tmp/route.before"
cp "$tmp/out" "$tmp/config/$out"
# Start only the two verified Re:filter entries when selective was chosen.
# The foreign preset stays empty so that its snapshot matches the live rules.
jq -ce --arg mode "$(jq -er '.mode' "$tmp/request")" '
    if $mode=="foreign" then [] else
        map(select((.kind=="domain" and .ref=="ext:geosite_refilter.dat:refilter") or
                   (.kind=="ip" and .ref=="ext:geoip_refilter.dat:refilter")))
    end
' "$B/routing-catalog.json" > "$tmp/defaults" || fail 'Проверьте каталог источников.'
jq -ce --argjson catalog "$(cat "$tmp/defaults")" -f "$B/routing-catalog.jq" "$B/routing-original.json" > "$tmp/base" ||
    fail 'Проверьте шаблон первого запуска.'
jq -ce --argjson options "$(jq -c '{mode,asnEnabled:false}' "$tmp/request")" -f "$B/routing-options.jq" "$tmp/base" > "$tmp/config/$route" || fail 'Ошибка шаблона маршрутизации.'
# Activate only the three verified list references in the first profile.
known=$(jq -ce '{domain:[.[]|select(.kind=="domain").ref],ip:[.[]|select(.kind=="ip").ref]}' "$B/routing-catalog.json")
ads=$(printf '%s' "$known" | jq -ce '[.domain[]|select(test("^ext:geosite_((v2fly|xkm_v2fly-geosite)\\.dat:category-ads-(all|and-telemetry)|(xkm_loyalsoldier-geosite|loyalsoldier)\\.dat:category-ads-all)$"))]|unique')
jq -ce -L "$B" --argjson known "$known" --argjson options "$(cat "$tmp/request" | jq -c '{mode}')" \
    --argjson assignments "$(jq -cn --argjson ads "$ads" '{vpn:[],direct:[],block:[],ads:$ads}')" \
    -f "$B/routing-category-rules.jq" "$tmp/config/$route" > "$tmp/with-ads" || fail 'Проверьте категории рекламы.'
mv "$tmp/with-ads" "$tmp/config/$route"
db=$M/routing-profiles.json
[ -f "$db" ] && [ ! -L "$db" ] && jq -e '.profiles == []' "$db" >/dev/null || deny
cp -p "$db" "$tmp/presets.before"
jq -ce -f "$B/routing-options-read.jq" "$tmp/config/$route" > "$tmp/options" ||
    fail 'Не удалось прочитать режим маршрутизации.'
jq -ce -L "$B" --arg preset "$(date +%s)-$$" --slurpfile options "$tmp/options" '
    include "routing-custom-read";
    include "routing-assignments";
    {profiles:[{
        id:$preset,name:(if $options[0].mode=="foreign" then "Весь зарубежный трафик через VPN" else "Выборочная" end),
        enabled:[], custom:read_custom,
        options:($options[0] + {asn:{enabled:false,entries:[]}}),
        assignments:active_assignments
    }]}
' "$tmp/config/$route" > "$tmp/presets" 2>/dev/null || fail 'Не удалось собрать профиль маршрутизации.'
XRAY_LOCATION_ASSET="$X/dat" "$optroot"/sbin/xray run -test -confdir "$tmp/config" >"$tmp/test.log" 2>&1 ||
    reply '400 Bad Request' 'Xray отклонил конфигурацию. Проверьте профиль и базы GeoIP.'
# Test the candidate before interrupting an existing XKeen process.
file=$tmp/out
. "$B/vpn-probe.sh"
if netstat -lnt | grep -q ':18081[[:space:]]'; then fail 'Порт проверки занят.'; fi
probe_config "$file" || fail 'Не удалось подготовить профиль для проверки VPN.'
probe_vpn || fail 'Не удалось запустить проверочный процесс Xray. Проверьте установку Xray и порт 18081.'
if [ "$available" != true ]; then
    case "${probe_reason:-}" in
        timeout) fail 'Истекло время ожидания ответа через VPN. Проверьте интернет на роутере, адрес и порт VPN-сервера.' ;;
        local) fail 'Нет подключения к локальному прокси Xray на порту 18081. Повторите проверку.' ;;
        tls) fail 'Не удалось установить защищённое соединение с проверочными сайтами. Проверьте дату и время на роутере и сертификаты Entware.' ;;
        socks) fail 'Прокси Xray не смог открыть соединение. Проверьте доступность VPN-сервера и параметры VLESS, включая SNI.' ;;
        http) fail 'Проверочные сайты ответили через VPN неожиданным кодом HTTP. Повторите проверку позже.' ;;
        *) fail 'Не удалось получить ответ от проверочных сайтов через VPN. Проверьте интернет на роутере, адрес сервера, порт и параметры VLESS.' ;;
    esac
fi
# Refuse to overwrite edits made while the user was filling out the form.
stats_ready=no
stats_helper=${first_stats_helper:-$B/stats-setup.sh}
if [ -r "$stats_helper" ] && [ -f "$tmp/config/06_policy.json" ]; then
    . "$stats_helper"
    if xkm_first_stats "$tmp/config" "$tmp/stats" "$M/v140" "$optroot/sbin/xray" "$X/dat"; then
        stats_ready=yes
    fi
fi
cp "$tmp/config/$route" "$tmp/route.new"
cp "$tmp/route.before" "$tmp/config/$route"
matches && xray_config_snapshot_matches "$C" "$tmp/config" "$out" "$tmp/prev" || deny
mv "$tmp/route.new" "$tmp/config/$route"
[ "$(pidof xray || :)" = "$base_pid" ] || deny
if [ ! -e "$saved" ]; then mkdir "$saved"; fi
[ -d "$saved" ] && [ ! -L "$saved" ] || deny
for f in "$out" "$route"; do
    [ ! -L "$saved/$f" ] || deny
    if [ -e "$saved/$f" ]; then cmp -s "$C/$f" "$saved/$f" || deny
    else cp -p "$C/$f" "$saved/$f" || fail 'Не удалось сохранить заготовки.'; fi
done
matches || deny
if [ "$reuse" = yes ]; then
    [ ! -L "$profile" ] && cmp -s "$profile" "$tmp/out" || deny
fi
changed=yes
if [ "$stats_ready" = yes ]; then
    [ ! -e "$C/98_xkm-stats.json" ] && [ ! -L "$C/98_xkm-stats.json" ] &&
        ln "$tmp/stats/fragment" "$C/98_xkm-stats.json" ||
        abort 'Не удалось добавить файл статистики. Повторите настройку.'
fi
for f in "$out" "$route"; do
    cp "$tmp/config/$f" "$C/.xkm-first-$$" && mv -f "$C/.xkm-first-$$" "$C/$f" || abort 'Ошибка записи конфигурации Xray.'
done
if [ "$reuse" = no ]; then
    cp "$tmp/config/$out" "$X/.xkm-profile-$$" && ln "$X/.xkm-profile-$$" "$profile" || abort 'Не удалось записать профиль.'
fi
verb=-start
if [ "$running" = yes ]; then verb=-restart; fi
restart=yes
XKEEN_FOREGROUND=1 "$optroot"/sbin/xkeen "$verb" 8>&- 9>&- >"$tmp/start.log" 2>&1 ||
    abort 'XKeen не запустился. Восстановлены прежние файлы.'
sleep 2
pid=$(pidof xray || :)
[ -n "$pid" ] && [ "$pid" != "$base_pid" ] || abort 'Не удалось подтвердить запуск Xray. Прежние файлы восстановлены.'
cmp -s "$C/$out" "$profile" && cmp -s "$C/$route" "$tmp/config/$route" &&
[ "$(pidof xray || :)" = "$pid" ] || abort 'Профиль или процесс Xray изменился.'
cmp -s "$db" "$tmp/presets.before" || abort 'Профили маршрутизации изменились.'
cp "$tmp/presets" "$M/.xkm-routes-$$" && mv -f "$M/.xkm-routes-$$" "$db" ||
    abort 'Не удалось сохранить профиль маршрутизации.'
# Initial 1.6.18 installations already have the normal index; keep it.
if [ -f "$www/panel-ready.html" ]; then
    [ ! -L "$www/panel-ready.html" ] && cmp -s "$www/index.html" "$www/first-run.html" ||
        abort 'Страница первого запуска изменена. Проверьте копию.'
    cp -p "$www/panel-ready.html" "$www/.xkm-index-$$" &&
        mv -f "$www/.xkm-index-$$" "$www/index.html" || abort 'Ошибка открытия панели.'
fi
rm -f "$pending" || abort 'Ошибка завершения. Прежние файлы восстановлены.'
committed=yes
rm -f "$www/panel-ready.html" || :
if [ "$stats_ready" = yes ]; then
    reply '200 OK' 'XKeen запущен. Для статистики добавлен 98_xkm-stats.json.'
fi
reply '200 OK' 'XKeen запущен. Пробный запрос через VPN прошёл.'
