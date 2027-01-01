#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

DIR=/opt/etc/xkeen-manager
RESULTS="$DIR/results.json"
LOCK=/opt/var/run/xkeen-manager.flock
PROBE_LOCK=/opt/var/run/xkeen-manager-probe.flock

reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n' "$1"
    jq -n --arg message "$2" --arg code "${3:-}" \
        '{message:$message} + (if $code=="" then {} else {code:$code} end)'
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

[ "$CONTENT_LENGTH" -le 1024 ] ||
    reply "413 Payload Too Large" "Запрос слишком большой"

body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)
name=$(printf '%s' "$body" | jq -r '.name' 2>/dev/null)

case "$name" in
    ''|before_*|*[!a-zA-Z0-9_-]*)
        reply "400 Bad Request" "Некорректный профиль" ;;
esac

file="/opt/etc/xray/04_outbounds_${name}.bak"
diagnostic=$(printf '%s' "$body" | jq -er 'if has("diagnostic") then .diagnostic else "" end | select(.=="" or .=="live" or .=="fresh" or .=="stability")') ||
    reply "400 Bad Request" "Некорректный режим диагностики"
after_connect=false
printf '%s' "$body" | jq -e '.afterConnect==true' >/dev/null 2>&1 && after_connect=true
dashboard=false
printf '%s' "$body" | jq -e '.dashboard == true' >/dev/null 2>&1 && [ -z "$diagnostic" ] && dashboard=true

dashboard_allowed() {
    { [ ! -f "$DIR/failover.json" ] || jq -e --arg name "$name" '
        .enabled == false or (.enabled == true and (.primary | type == "string") and .primary != "" and .primary != $name)
    ' "$DIR/failover.json" >/dev/null 2>&1; } &&
    xkm_service_pids >/dev/null 2>&1 &&
    cmp -s "$file" /opt/etc/xray/configs/04_outbounds.json
}

# A retry belongs to one profile revision and one connection. Each HTTP
# request runs just one probe, so no lock is held during the 3/5 second pauses.
RETRIES=/opt/var/run/xkm-check-retries.json
series=false
token=''
if [ -z "$diagnostic" ] && [ -z "${XKM_PROBE_PRIORITY:-}" ] &&
    printf '%s' "$body" | jq -e '.series==true' >/dev/null; then
    series=true
    token=$(printf '%s' "$body" | jq -er '.retryToken // "" | strings') ||
        reply "400 Bad Request" "Некорректная серия проверок"
fi

# Interactive starts fail fast. A completed stability round can wait for
# a writer at publication, without repeating the network requests.
acquire() {
    flock -n "$1" && return 0
    [ "${XKM_PROBE_PRIORITY:-}" = failover ] || [ "${XKM_HOURLY:-}" = 1 ] ||
        { [ "$1" = 8 ] && [ -n "$token" ]; } ||
        { [ "${3:-}" = publish ] && [ "$diagnostic" = stability ]; } || return 1
    timeout "$2" flock "$1"
}

# Installation and removal still take the exclusive maintenance lock.
# The running Xray uses 18087/18088, independent probes share 18081.
# Select a lane before waiting, then verify it under the configuration lock.
. "$DIR/v140/backend/live.sh"
route=/opt/etc/xray/configs/05_routing.json
live_configured() {
    [ "$diagnostic" != fresh ] && [ "$diagnostic" != stability ] && grep -q 'xkm-health-' "$route" 2>/dev/null
}
uses_live() {
    cmp -s "$file" /opt/etc/xray/configs/04_outbounds.json &&
    { [ "$after_connect" = true ] || xkm_service_pids >/dev/null; }
}
exec 6>>"$PROBE_LOCK" || reply "500 Internal Server Error" "Ошибка блокировки проверки"
flock -s -n 6 || reply "409 Conflict" "Проверка VPN уже выполняется" probe_busy
lane=fresh
if live_configured && uses_live; then lane=live; fi
# Transfer tests must not delay either live checks or reserve probes.
probe_port=18081
probe_lock=$lane
if [ "$diagnostic" = stability ]; then
    probe_port=18089
    probe_lock=stability
fi
exec 8>>"/opt/var/run/xkeen-manager-probe-$probe_lock.flock" || reply "500 Internal Server Error" "Ошибка блокировки проверки"
# Give the browser time for its 1.5 s retry between scheduled rounds.
# A closed tab cannot leave a permanent reservation.
manual=/opt/var/run/xkm-stability-manual
interactive=false
if [ "$diagnostic" = stability ] && [ "${XKM_HOURLY:-}" != 1 ] &&
    printf '%s' "$body" | jq -e '.round==1 or .round==2 or .round==3' >/dev/null; then
    interactive=true
fi
if ! acquire 8 30; then
    [ "$interactive" = false ] || date +%s > "$manual"
    reply "409 Conflict" "Проверка VPN уже выполняется" probe_busy
fi
[ "$interactive" = false ] || date +%s > "$manual"

dir=""
probe_pid=""
tmp=""

cleanup() {
    if [ -n "$probe_pid" ]; then
        kill "$probe_pid" 2>/dev/null
        wait "$probe_pid" 2>/dev/null
    fi

    if [ -n "$dir" ]; then
        rm -f "$dir/test.json" "$dir/answer" "$dir/targets" "$dir/probe.log" "$dir/xkm-probe"
        rmdir "$dir"
    fi

    [ -z "$tmp" ] || rm -f "$tmp"

}

trap cleanup EXIT
trap 'exit 1' HUP INT TERM

dir=$(mktemp -d /opt/tmp/xkeen-probe.XXXXXX) ||
    reply "500 Internal Server Error" "Ошибка создания каталога"

# Protect the snapshot against concurrent profile changes.
exec 9>"$LOCK" || reply "500 Internal Server Error" "Ошибка блокировки"
acquire 9 10 || reply "409 Conflict" "Другая операция уже выполняется" manager_busy

[ -f "$file" ] && [ ! -L "$file" ] ||
    reply "404 Not Found" "Профиль не найден"

fingerprint=$(md5sum "$file") ||
    reply "500 Internal Server Error" "Ошибка чтения профиля"
fingerprint=${fingerprint%% *}

scope=fresh
session=""
# Never silently substitute a new session if a configured listener is missing.
check_path() {
    scope=fresh
    session=""
    if live_configured; then
        if uses_live; then
            live_ready || reply "409 Conflict" "Проверка рабочего Xray недоступна" live_config
            if ! session=$(live_identity); then
                # Only a pre-probe conflict is safe to retry. Never publish a stale result.
                [ "$1" = start ] || reply "409 Conflict" "Сеанс Xray изменился, результат пропущен"
                reply "409 Conflict" "Проверка рабочего Xray недоступна" live_not_ready
            fi
            scope=live
        elif [ "$after_connect" = true ]; then
            reply "409 Conflict" "Сеанс Xray изменился, результат пропущен"
        fi
    fi
    if [ "$diagnostic" = live ] && [ "$scope" != live ]; then
        reply "409 Conflict" "Для этого профиля нет активного туннеля с диагностикой"
    fi
}
save_progress() {
    src=$RETRIES
    [ -s "$src" ] || src=/dev/null
    tmp=$(mktemp /opt/var/run/.xkm-retries.XXXXXX) ||
        reply "500 Internal Server Error" "Ошибка создания файла"
    jq -cn --slurpfile progress "$src" --arg n "$name" --arg hash "$fingerprint" \
       --arg id "$identity" --arg token "${next:-}" --argjson step "$step" '
       ($progress[0] // {}) | with_entries(select(.value.until>now and .value.until<=now+65)) |
       if $step==0 then del(.[$n])
       else .[$n]={hash:$hash,id:$id,step:$step,token:$token,until:(now+60)} end' > "$tmp" &&
       mv -f "$tmp" "$RETRIES" ||
       reply "500 Internal Server Error" "Ошибка сохранения серии"
    tmp=''
    if [ "$(cat "$RETRIES")" = '{}' ]; then rm -f "$RETRIES"; fi
}
connection_id() {
    if [ "$scope" = live ]; then printf 'live/%s' "$session"
    elif cmp -s "$file" /opt/etc/xray/configs/04_outbounds.json; then
        printf 'fresh/%s' "$(xkm_service_pids 2>/dev/null)"
    else printf 'fresh/idle'
    fi
}
check_path start
[ "$scope" = "$lane" ] || reply "409 Conflict" "Профиль изменился до начала проверки"
identity=""
if [ "$series" = true ]; then identity=$(connection_id); fi
step=0
if [ -n "$token" ]; then
    step=$(jq -er --arg n "$name" --arg hash "$fingerprint" --arg id "$identity" --arg t "$token" '
        .[$n] | select(.hash==$hash and .id==$id and .token==$t and .until>now and .until<=now+65)
        | .step | select(.==1 or .==2)' "$RETRIES" 2>/dev/null) ||
        reply "200 OK" "skipped"
    if printf '%s' "$body" | jq -e '.cancel==true' >/dev/null; then
        step=0
        save_progress
        reply "200 OK" "cancelled"
    fi
fi
initial="$scope/$session"

# The probe and configuration locks are held. Concurrent tabs either see a busy probe or reuse its result.
started=$(date +%s)
if [ "$dashboard" = true ]; then
    dashboard_allowed || reply "200 OK" "skipped"
    # Allow for a few seconds of cron jitter without skipping a whole minute.
    reuse=60
    if [ "${XKM_STRICT_TICK:-}" = 1 ]; then reuse=55; fi
    if jq -e --arg name "$name" --arg hash "$fingerprint" --argjson now "$started" --argjson reuse "$reuse" --arg scope "$scope" --arg session "$session" '
        .[$name] | select(.fingerprint == $hash and (.scope // "fresh")==$scope and (.session // "")==$session) |
        ($now - (.started_at // .checked_at)) as $age | $age >= 0 and $age < $reuse
    ' "$RESULTS" >/dev/null 2>&1; then
        reply "200 OK" "cached"
    fi
fi

if [ "$scope" = fresh ]; then
if netstat -lnt | grep -q ":$probe_port[[:space:]]"; then
    reply "409 Conflict" "Тестовый порт занят"
fi

level=warning
[ -z "$diagnostic" ] || level=info
jq --arg level "$level" --argjson port "$probe_port" '{
    log:{loglevel:$level},
    inbounds:[{
        listen:"127.0.0.1",
        port:$port,
        protocol:"socks",
        settings:{auth:"noauth"}
    }],
    outbounds:[
        .outbounds[] | select(.tag=="vless-reality")
    ]
}' "$file" > "$dir/test.json" ||
    reply "400 Bad Request" "Некорректный конфиг"

# The independent probe must not block profile switching.
exec 9>&-

jq -e '
    (.outbounds | length == 1) and
    ((.outbounds[0].protocol | IN("vless","hysteria"))) and
    (.outbounds[0].proxySettings == null) and
    (.outbounds[0].streamSettings.sockopt.dialerProxy == null)
' "$dir/test.json" >/dev/null 2>&1 ||
    reply "400 Bad Request" "Независимая проверка не поддерживается"

ln -s /opt/sbin/xray "$dir/xkm-probe" ||
    reply "500 Internal Server Error" "Ошибка подготовки теста"

XRAY_LOCATION_ASSET=/opt/etc/xray/dat \
XRAY_LOCATION_CONFDIR="$dir" \
"$dir/xkm-probe" run 6>&- 8>&- > "$dir/probe.log" 2>&1 &

probe_pid=$!

# Only the hourly sweep polls for readiness. Never use another process's SOCKS port.
polling=no
polls=1
if [ "${XKM_HOURLY:-}" = 1 ] && command -v usleep >/dev/null 2>&1; then
    polling=yes
    polls=10
else
    sleep 2
fi
while :; do
    if [ "$polling" = yes ]; then
        usleep 200000 || { sleep 2; polls=1; }
    fi
    kill -0 "$probe_pid" 2>/dev/null ||
        reply "500 Internal Server Error" "Тестовый Xray не запустился"
    netstat -lntp 2>/dev/null | awk -v p="$probe_pid" -v addr="127.0.0.1:$probe_port" '
        $4==addr && index($7,p"/")==1 {found=1} END{exit !found}' && break
    polls=$((polls-1))
    [ "$polls" -gt 0 ] || reply "409 Conflict" "Тестовый порт недоступен"
done
else
    exec 9>&-
fi

available=false
latency=null
hosts="www.gstatic.com api.ipify.org"
if [ "$diagnostic" = stability ]; then
    hosts="www.gstatic.com speed.cloudflare.com github.com"
fi
for host in $hosts; do
    limit=1024
    case "$host" in
        www.gstatic.com) port=18087; url=https://www.gstatic.com/generate_204; expected=204 ;;
        speed.cloudflare.com) url='https://speed.cloudflare.com/__down?bytes=524288'; expected=200; limit=524288 ;;
        github.com) url=https://github.com/robots.txt; expected=200; limit=131072 ;;
        api.ipify.org) port=18088; url=https://api.ipify.org; expected=200 ;;
    esac
    if [ "$scope" = live ]; then
        set -- --noproxy '*' --connect-to "::127.0.0.1:$port"
    else
        set -- --noproxy '' --socks5-hostname "127.0.0.1:$probe_port"
    fi
    # Retry only a failed target, once, on the same connection path.
    # Bound a round to 3 * (12 + 5) seconds of network waits.
    retried=false
    seconds=12
    while :; do
        offset=0
        if [ -f "$dir/probe.log" ]; then offset=$(wc -c < "$dir/probe.log"); fi
        if [ "$diagnostic" = stability ]; then
            : > "$dir/answer" || reply "500 Internal Server Error" "Ошибка создания файла"
        fi
        rc=0
        result=$(
            exec 6>&- 8>&-
            curl -q "$@" --proto '=https' --connect-timeout 8 --max-time "$seconds" \
                --max-filesize "$limit" -s -o "$dir/answer" -w '%{http_code} %{time_total}' "$url"
        ) || rc=$?
        code=${result%% *}
        ms=$(printf '%s\n' "$result" | awk 'END{printf "%.0f", $2*1000}')
        reason=""
        bytes=0
        if [ "$diagnostic" = stability ]; then
            bytes=$(wc -c < "$dir/answer") || reply "500 Internal Server Error" "Ошибка чтения ответа"
        fi
        case "$rc" in
            0) if [ "$code" != "$expected" ]; then reason=http
               elif [ "$host" = speed.cloudflare.com ] && [ "$bytes" -ne 524288 ]; then reason=body
               elif [ "$host" = github.com ] && ! grep -qi '^User-agent:' "$dir/answer"; then reason=body
               elif [ "$host" = api.ipify.org ] && ! jq -Re 'split(".")|length==4 and all(.[];length>=1 and length<=3 and all(explode[]; .>=48 and .<=57) and tonumber<=255)' "$dir/answer" >/dev/null 2>&1; then reason=body
               fi ;;
            28) reason=timeout ;;
            35|60) reason=tls ;;
            7|97) reason=connect ;;
            *) reason=transfer ;;
        esac
        ok=false
        if [ -z "$reason" ]; then
            ok=true
            if [ "$available" = false ]; then available=true; latency=$ms; fi
        elif [ -n "$diagnostic" ] && [ "$reason" != http ] && [ -f "$dir/probe.log" ]; then
            hint=$(tail -c "+$((offset+1))" "$dir/probe.log" | awk '
                /no recent network activity|handshake timeout/{h="handshake"}
                /x509:|certificate verify failed/{h="certificate"}
                /authentication failed|authentication rejected/{h="auth"}
                END{print h}')
            [ -z "$hint" ] || reason=$hint
        fi
        if [ "$diagnostic" = stability ] && [ "$ok" = false ] && [ "$retried" = false ]; then
            # A site refusal is final for this round. Do not retry a rate limit.
            case "$reason:$code" in http:403|http:429) break ;; esac
            retried=true
            seconds=5
            continue
        fi
        break
    done
    if [ "$ok" = true ] && [ -z "$diagnostic" ]; then break; fi
    if [ -n "$diagnostic" ]; then
        jq -cn --argjson retried "$retried" --arg host "$host" --arg http "$code" --arg reason "$reason" \
            --argjson ok "$ok" --argjson ms "$ms" --argjson bytes "$bytes" --arg mode "$diagnostic" '
            {host:$host,ok:$ok,http:$http,ms:$ms,reason:$reason} +
            (if $mode=="stability" then {bytes:$bytes,retried:$retried} else {} end)' >> "$dir/targets" ||
            reply "500 Internal Server Error" "Ошибка диагностики"
    fi
done

if [ -n "$probe_pid" ]; then
    kill "$probe_pid" 2>/dev/null ||
        reply "409 Conflict" "Проверка VPN прервана, результат пропущен"
    wait "$probe_pid" 2>/dev/null
    probe_pid=""
fi

# Serialize the result update with profile changes and pruning.
exec 9>"$LOCK" || reply "500 Internal Server Error" "Ошибка блокировки"
acquire 9 10 publish ||
    reply "409 Conflict" "Другая операция уже выполняется, результат проверки пропущен"

[ -f "$file" ] && [ ! -L "$file" ] &&
    current_fingerprint=$(md5sum "$file" 2>/dev/null) &&
    [ "$fingerprint" = "${current_fingerprint%% *}" ] ||
    reply "409 Conflict" "Профиль изменён во время проверки, результат пропущен"

check_path finish
if [ "$series" = true ] && [ "$identity" != "$(connection_id)" ]; then
    if [ -n "$token" ]; then step=0; save_progress; fi
    reply "200 OK" "skipped"
fi
[ "$initial" = "$scope/$session" ] ||
    reply "409 Conflict" "Сеанс Xray изменился, результат пропущен"

# Publish only completed stability runs for the profile statistics. Keep this
# separate from the availability history and the failover controller.
run=''
if [ "$diagnostic" = stability ] && printf '%s' "$body" | jq -e 'has("round")' >/dev/null; then
    cache=/opt/var/run/xkm-stability.json
    previous=/dev/null
    [ ! -s "$cache" ] || previous=$cache
    run=$(printf '%s' "$body" | jq -er --arg id "${dir##*.}" '
        if .round==1 then $id else .run | strings | select(length>0 and length<=32) end') ||
        reply "400 Bad Request" "Некорректная серия проверок"
    tmp=$(mktemp /opt/var/run/.xkm-stability.XXXXXX) ||
        reply "500 Internal Server Error" "Ошибка создания файла"
    jq -ecn --slurpfile prev "$previous" --slurpfile targets "$dir/targets" \
        --arg hourly "${XKM_HOURLY:-0}" --argjson request "$body" --arg name "$name" --arg hash "$fingerprint" --arg run "$run" '
        ($prev[0] // {}) |
        $request.round as $round |
        (if $hourly=="1" then "scheduledPending" else "pending" end) as $slot |
        (if $hourly=="1" then 300 else 120 end) as $ttl |
        .[$name][$slot] as $p |
        select(($targets|length)==3 and ($round==1 or
            (($round==2 or $round==3) and $p.round==($round-1) and $p.run==$run and
             $p.hash==$hash and $p.until>=now and $p.until<=now+$ttl))) |
        ([$targets[]|select(.ok)]|length) as $passed |
        ((if $round==1 then [] else $p.rounds end) + [$passed]) as $rounds |
        ((if $round==1 then 0 else $p.retries end) + ([$targets[]|select(.retried)]|length)) as $retries |
        ((if $round==1 then [] else $p.times end) + [$targets[0]|select(.ok)|.ms]) as $times |
        ((if $round==1 then [] else ($p.issues // []) end) +
         [$targets[]|select(.ok|not)|{host,reason,http}] | unique) as $issues |
        if $round==3 then
            .[$name] as $entry |
            (if $entry.last.hash==$hash then
                ($entry.history // [($entry.last | {hits,at})])
             else [] end) as $history |
            {hits:($rounds|add),at:(now|floor),rounds:$rounds,retries:$retries,issues:$issues,
             hourly:($hourly=="1"),latency:($times|sort|.[length/2|floor])} as $score |
            .[$name] |= (. + {last:($score+{hash:$hash}),history:(($history+[$score])[-12:])} | del(.[$slot]))
        else .[$name][$slot]={hash:$hash,run:$run,round:$round,rounds:$rounds,times:$times,retries:$retries,issues:$issues,until:(now+$ttl)} end
    ' > "$tmp" || reply "409 Conflict" "Серия проверок изменилась. Повторите проверку."
    mv -f "$tmp" "$cache" || reply "500 Internal Server Error" "Ошибка сохранения проверки"
    tmp=''
    if [ "$interactive" = true ]; then
        if printf '%s' "$body" | jq -e '.round==3' >/dev/null; then
            : > "$manual"
        else
            date +%s > "$manual"
        fi
    fi
fi
if [ -n "$diagnostic" ]; then
    printf 'Status: 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n'
    if [ "$diagnostic" = stability ]; then
        jq -s --arg rev "$fingerprint" --arg run "$run" '{scope:"stability",revision:$rev,run:$run,targets:.}' "$dir/targets"
    else
        jq -s --arg scope "$scope" '{scope:$scope,targets:.}' "$dir/targets"
    fi
    exit
fi
if [ "$dashboard" = true ]; then
    dashboard_allowed || reply "200 OK" "skipped"
fi

# Publish only a final result. The short-lived progress is kept separate
# from saved history, failover decisions and strict KillSwitch checks.
# step counts prior misses. Save the total before clearing the pending retry.
attempts=$((step+1))
if [ "$series" = true ] && [ "$available" = false ] && [ "$step" -lt 2 ]; then
    step=$((step+1))
    next=${dir##*.}
else
    step=0
fi
if [ "$step" -gt 0 ] || [ -s "$RETRIES" ]; then
    save_progress
    if [ "$step" -gt 0 ]; then
        printf 'Status: 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n'
        jq -cn --arg t "$next" --argjson step "$step" '{retryToken:$t,retry:$step}'
        exit
    fi
fi
checked_at=$(date +%s)
tmp=$(mktemp "$DIR/.results.XXXXXX") ||
    reply "500 Internal Server Error" "Ошибка создания файла"

jq --arg name "$name" \
   --arg fingerprint "$fingerprint" \
   --arg scope "$scope" --arg session "$session" \
   --argjson started_at "$started" \
   --argjson available "$available" \
   --argjson latency "$latency" \
   --argjson checked_at "$checked_at" \
   --argjson attempts "$attempts" --argjson series "$series" \
   '(.[$name] | if .fingerprint==$fingerprint then (.history // []) else [] end) as $old |
   # Only final live results establish the current profile’s working interval.
   .[$name] as $prev |
   .[$name] = {
       scope:$scope,session:$session,
       live_since:(if $scope!="live" or ($available|not) then null
           elif $prev.scope=="live" and $prev.available==true and
               $prev.session==$session and $prev.fingerprint==$fingerprint and
               ($prev.live_since|type)=="number" and $prev.live_since>0 and
               $prev.live_since<=$prev.checked_at and $prev.checked_at<=$checked_at
           then $prev.live_since else $checked_at end),
       attempts:$attempts,
       history:(($old + [{at:$checked_at,ms:$latency,attempts:$attempts} +
           (if $series then {} else {single:true} end)])[-32:]),
       available:$available,
       latency:$latency,
       started_at:$started_at,
       checked_at:$checked_at,
       fingerprint:$fingerprint
   }' "$RESULTS" > "$tmp" &&
mv -f "$tmp" "$RESULTS" ||
    reply "500 Internal Server Error" "Ошибка сохранения результата"

# Only an active profile can change strict protection. Release the probe
# lock descriptor in the child (guard.sh uses its own lock on fd 8).
if [ -f "$DIR/killswitch.json" ] && cmp -s "$file" /opt/etc/xray/configs/04_outbounds.json &&
    jq -e '.mode=="strict"' "$DIR/killswitch.json" >/dev/null; then
    "$DIR/guard.sh" restore 6>&- 8>&- || logger -t xkm-guard 'Cannot apply active probe result'
fi

printf 'Status: 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n'
if [ "$scope" = live ] && [ "$available" = false ] && [ -z "${XKM_PROBE_PRIORITY:-}" ] &&
   [ "$after_connect" = true ] &&
   jq -e --arg n "$name" '.profiles[$n].reconnect | IN("normal","persistent")' "$DIR/meta.json" >/dev/null; then
    nohup "$DIR/reconnect.sh" --wake "$name" "$session" </dev/null >/dev/null 2>&1 6>&- 8>&- 9>&- &
fi
jq -n --argjson available "$available" --argjson attempts "$attempts" --arg fingerprint "$fingerprint" \
   '{message:"Проверка завершена",available:$available,attempts:$attempts,fingerprint:$fingerprint}'
