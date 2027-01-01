#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

BASE=/opt/etc/xray
ACTIVE="$BASE/configs/04_outbounds.json"
LOCK=/opt/var/run/xkeen-manager.flock
LOG=/opt/var/log/xkeen-manager-control.log
undo_id=
receipt=/opt/var/run/xkm-last-switch.json

reply() {
    printf 'Status: %s\r\n' "$1"
    printf 'Content-Type: application/json\r\n'
    printf 'Cache-Control: no-store\r\n\r\n'
    jq -n --arg message "$2" --arg undo "$undo_id" --arg code "${3:-}" \
        '{message:$message} + (if $undo=="" then {} else {undo:$undo} end) +
        (if $code=="" then {} else {code:$code} end)'
    exit
}

[ "$REMOTE_USER" = admin ] ||
    reply "403 Forbidden" "Нет авторизации"

[ "$REQUEST_METHOD" = POST ] ||
    reply "405 Method Not Allowed" "Требуется POST"

[ "$HTTP_X_XKEEN_MANAGER" = 1 ] ||
    reply "403 Forbidden" "Недопустимый запрос"

[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply "403 Forbidden" "Недопустимый адрес"

case "$CONTENT_LENGTH" in
    ''|*[!0-9]*) reply "400 Bad Request" "Некорректный запрос" ;;
esac

[ "$CONTENT_LENGTH" -le 1024 ] ||
    reply "413 Payload Too Large" "Запрос слишком большой"

body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)
action=$(printf '%s' "$body" | jq -er '.action' 2>/dev/null)
name=$(printf '%s' "$body" | jq -er '.name' 2>/dev/null)

# A stop request must be able to reach the worker while it holds the config lock.
# The unique request ID is only a signal, never permission to undo a session.
stop_file=/opt/var/run/xkm-cancel-switch
request_id=$(printf '%s' "$body" | jq -er '.requestId // "" | strings') ||
    reply "400 Bad Request" "Некорректный запрос"
if [ -n "$request_id" ] || [ "$action" = cancelPending ]; then
    case "$request_id" in *[!0-9a-f]*) reply "400 Bad Request" "Некорректный запрос" ;; esac
    [ "${#request_id}" = 32 ] || reply "400 Bad Request" "Некорректный запрос"
fi
if [ "$action" = cancelPending ]; then
    printf '%s\n' "$request_id" > "$stop_file" || reply "500 Internal Server Error" "Ошибка отмены"
    reply "200 OK" "Отмена запрошена"
fi
check_stop() {
    if [ -n "$request_id" ] && [ -f "$stop_file" ] && read -r stopped < "$stop_file" &&
        [ "$stopped" = "$request_id" ]; then
        printf 'Status: 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n{"cancelled":true}\n'
        exit 0
    fi
}

[ "$action" = connect ] || [ "$action" = reconnect ] || [ "$action" = cancel ] || [ "$action" = disconnect ] ||
    reply "400 Bad Request" "Неизвестное действие"

case "$name" in
    ''|before_*|*[!a-zA-Z0-9_-]*)
        reply "400 Bad Request" "Некорректное имя профиля" ;;
esac

file="$BASE/04_outbounds_${name}.bak"

[ -f "$file" ] && [ ! -L "$file" ] ||
    reply "404 Not Found" "Профиль не найден"

exec 9>"$LOCK" || reply "500 Internal Server Error" "Ошибка блокировки"
flock -n 9 || timeout 2 flock 9 ||
    reply "409 Conflict" "Другая операция XKeen ещё выполняется. Повторите переключение"

. /opt/etc/xkeen-manager/v140/backend/live.sh

# Only a successful automatic switch owns the running backup session.
owner=/opt/var/run/xkeen-manager-auto-reserve

# Undo only the exact session this browser started. Store no profile credentials.
undo_pid=
auto_from=
track=false
if [ "$action" = cancel ]; then
    rejected() { reply "409 Conflict" "Подключение уже изменилось. Обновите список профилей"; }
    ticket=$(printf '%s' "$body" | jq -er '.undo|strings|select(length>0)') || rejected
    undo_pid=$(xkm_service_pids) && cmp -s "$file" "$ACTIVE" || rejected
    current_hash=$(md5sum "$ACTIVE") || rejected
    prior=$(jq -er --arg ticket "$ticket" --arg pid "$undo_pid" --arg name "$name" \
        --arg hash "${current_hash%% *}" '
        select(.id==$ticket and .pid==$pid and .name==$name and .hash==$hash and
               .until>=now and .until<=now+300) | .prior | strings' "$receipt" 2>/dev/null) || rejected
    action=disconnect
    case "$prior" in
        '') ;;
        before_*|*[!a-zA-Z0-9_-]*) rejected ;;
        *)
            prior_file="$BASE/04_outbounds_${prior}.bak"
            prior_hash=$(jq -er '.priorHash' "$receipt") || rejected
            if [ -f "$prior_file" ] && [ ! -L "$prior_file" ] &&
                [ "$(md5sum "$prior_file")" = "$prior_hash  $prior_file" ]; then
                action=connect
                file=$prior_file
                auto_from=$(jq -r '.autoFrom // ""' "$receipt")
            else
                reply "409 Conflict" "Предыдущий профиль изменён или удалён. Выберите VPN вручную"
            fi ;;
    esac
elif [ "$action" = connect ] && [ -z "${XKM_RECONNECT_SESSION:-}${XKM_FAILOVER_REVISION:-}" ] &&
    printf '%s' "$body" | jq -e '.allowUndo==true' >/dev/null; then
    track=true
fi

# Manual reconnect must never activate a stale selection or a stopped service.
if [ "$action" = reconnect ]; then
    reconnect_pid=$(xkm_service_pids) || reply "409 Conflict" "Профиль больше не активен"
    case "$reconnect_pid" in *" "*) reply "409 Conflict" "Не удалось определить процесс Xray" ;; esac
    cmp -s "$file" "$ACTIVE" || reply "409 Conflict" "Профиль больше не активен"
fi

# Failover uses the same transaction as manual switching. Its expectations are
# passed by the local job, never read from HTTP request headers or JSON.
failover_pid_matches() (
    ids=$(xkm_service_pids 2>/dev/null) || exit 1
    case "$ids" in *" "*) sleep 1; ids=$(xkm_service_pids 2>/dev/null) || exit 1 ;; esac
    [ "$ids" = "$XKM_FAILOVER_PID" ]
)
failover_snapshot_matches() {
    source_file="$BASE/04_outbounds_${XKM_FAILOVER_FROM}.bak"
    [ "$action" = connect ] && [ -f "$source_file" ] && [ ! -L "$source_file" ] &&
        [ -f "$file" ] && [ ! -L "$file" ] && cmp -s "$source_file" "$ACTIVE" &&
        failover_pid_matches &&
        jq -e --arg revision "$XKM_FAILOVER_REVISION" --arg from "$XKM_FAILOVER_FROM" --arg to "$name" \
            --arg direction "$XKM_FAILOVER_DIRECTION" --arg primary "${XKM_FAILOVER_PRIMARY:-}" '
            def allowed($candidate):
                if .strategy=="fastest" then .reserve=="" and $candidate!=.primary
                elif .strategy=="preferred" then (.reserve|length)>0 and .reserve!=.primary and $candidate!=.primary
                else (.strategy // "fixed")=="fixed" and .reserve==$candidate end;
            .enabled == true and .revision == $revision and
            (if $direction == "return" then .autoReturn == true and .primary == $to and allowed($from)
             else $direction == "backup" and allowed($to) and
                (.primary == $from or (.primary == $primary and (.strategy|IN("preferred","fastest")) and allowed($from))) end)' \
            /opt/etc/xkeen-manager/failover.json >/dev/null 2>&1 || return 1
    from_hash=$(md5sum "$source_file") && to_hash=$(md5sum "$file") &&
        [ "${from_hash%% *}" = "$XKM_FAILOVER_FROM_HASH" ] &&
        [ "${to_hash%% *}" = "$XKM_FAILOVER_TO_HASH" ] &&
        [ "$XKM_FAILOVER_FROM_HASH" != "$XKM_FAILOVER_TO_HASH" ] || return 1
    if [ "$XKM_FAILOVER_DIRECTION" = backup ] && [ "${XKM_FAILOVER_PRIMARY:-$XKM_FAILOVER_FROM}" != "$XKM_FAILOVER_FROM" ]; then
        # A replacement must still own the exact old backup and original primary.
        case "$XKM_FAILOVER_PRIMARY" in ''|before_*|*[!a-zA-Z0-9_-]*) return 1 ;; esac
        origin="$BASE/04_outbounds_${XKM_FAILOVER_PRIMARY}.bak"
        [ -f "$origin" ] && [ ! -L "$origin" ] && origin_hash=$(md5sum "$origin") &&
            [ "${origin_hash%% *}" = "$XKM_FAILOVER_PRIMARY_HASH" ] &&
            [ "$XKM_FAILOVER_TO_HASH" != "$XKM_FAILOVER_PRIMARY_HASH" ] &&
            boot=$(cat /proc/sys/kernel/random/boot_id) && [ -n "$boot" ] &&
            [ "$(cat "$owner" 2>/dev/null)" = "$boot $XKM_FAILOVER_PID $XKM_FAILOVER_PRIMARY_HASH $XKM_FAILOVER_FROM_HASH" ]
    elif [ "$XKM_FAILOVER_DIRECTION" = return ]; then
        boot=$(cat /proc/sys/kernel/random/boot_id) && [ -n "$boot" ] &&
            [ "$(cat "$owner" 2>/dev/null)" = "$boot $XKM_FAILOVER_PID $XKM_FAILOVER_TO_HASH $XKM_FAILOVER_FROM_HASH" ]
    fi
}

if [ -n "${XKM_FAILOVER_REVISION:-}" ]; then
    case "${XKM_FAILOVER_FROM:-}" in
        ''|before_*|*[!a-zA-Z0-9_-]*) reply "409 Conflict" "Настройки резервирования изменились" ;;
    esac
    failover_snapshot_matches || reply "409 Conflict" "Настройки резервирования изменились"
fi

# Scheduled reconnects are conditional on the same live session and failed probe.
# Variables come only from the local job, never from a browser payload.
reconnect_matches() {
    [ "$action" = connect ] && [ -z "${XKM_FAILOVER_REVISION:-}" ] &&
    [ "$XKM_RECONNECT_SESSION" = "$(live_identity)" ] && live_ready &&
    [ "$(xkm_service_pids)" = "${XKM_RECONNECT_SESSION%%:*}" ] &&
    [ ! -L "$file" ] && cmp -s "$file" "$ACTIVE" &&
    [ "$(md5sum "$file")" = "$XKM_RECONNECT_HASH  $file" ] &&
    jq -e --arg n "$name" --arg m "$XKM_RECONNECT_MODE" '
        ($m|IN("normal","persistent")) and .profiles[$n].reconnect==$m' /opt/etc/xkeen-manager/meta.json >/dev/null &&
    jq -e --arg n "$name" --arg h "$XKM_RECONNECT_HASH" --arg s "$XKM_RECONNECT_SESSION" '
        .[$n] | .available==false and .scope=="live" and .session==$s and .fingerprint==$h and
        .checked_at<=now and .checked_at>=now-30' /opt/etc/xkeen-manager/results.json >/dev/null &&
    [ -n "$XKM_RECONNECT_DOWN" ] && [ "$XKM_RECONNECT_DOWN" = "$(live_downlink)" ]
}
if [ -n "${XKM_RECONNECT_SESSION:-}" ]; then
    reconnect_matches || reply "409 Conflict" "Условия восстановления изменились"
fi

dir=""
candidate=""
rollback=""
keep_rollback=no

cleanup() {
    if [ -n "$dir" ]; then
        rm -rf "$dir"
    fi
    [ -z "$candidate" ] || rm -f "$candidate"
    if [ "$keep_rollback" = no ] && [ -n "$rollback" ]; then
        rm -f "$rollback"
    fi
}

trap cleanup EXIT

# Record confirmed manager actions under the existing configuration lock.
# No periodic writes. Keep historical labels even after a profile is renamed.
record_transition() (
    base=/opt/etc/xkeen-manager
    history=$base/vpn-history.json
    config=$base/failover.json
    meta=$base/meta.json
    [ -s "$history" ] || history=/dev/null
    [ -s "$config" ] || config=/dev/null
    [ -s "$meta" ] || meta=/dev/null
    from=''
    target=$name
    kind=$action
    if [ "$action" = disconnect ]; then
        from=$name
        target=''
    elif [ -n "${XKM_FAILOVER_REVISION:-}" ]; then
        from=$XKM_FAILOVER_FROM
        kind=$XKM_FAILOVER_DIRECTION
    elif [ -n "$undo_pid" ]; then
        from=$name
        target=$prior
        kind=undo
    elif [ -n "${XKM_RECONNECT_SESSION:-}" ]; then
        from=$name
        kind=restart
    elif [ "$action" = reconnect ]; then
        from=$name
    elif [ "$track" = true ]; then
        from=$prior
    elif [ -n "$old_pid" ] && [ -s "$original" ]; then
        for f in "$BASE"/04_outbounds_*.bak; do
            [ -f "$f" ] && [ ! -L "$f" ] || continue
            key=${f##*/04_outbounds_}
            key=${key%.bak}
            case "$key" in ''|before_*|*[!a-zA-Z0-9_-]*) continue;; esac
            cmp -s "$f" "$original" || continue
            from=$key
            break
        done
    fi
    tmp=$(mktemp "$base/.vpn-history.XXXXXX") || exit 1
    trap 'rm -f "$tmp"' EXIT
    jq -ecn --slurpfile prev "$history" --slurpfile cfg "$config" --slurpfile meta "$meta" \
        --arg from "$from" --arg to "$target" --arg kind "$kind" '
        ($cfg[0] // {}) as $c |
        def role($n):
            if $n=="" then null
            elif $n==$c.primary then "primary"
            elif $n==$c.reserve then "reserve"
            elif $kind=="backup" or $kind=="return" then "temporary"
            else null end;
        {at:(now|floor),from:$from,to:$to,kind:$kind,
         fromTitle:$meta[0].profiles[$from].title,toTitle:$meta[0].profiles[$to].title,
         fromRole:role($from),role:role($to)} | with_entries(select(.value!=null)) as $row |
        (($prev[0] // []) + [$row])[-250:]
    ' > "$tmp" && mv -f "$tmp" "$base/vpn-history.json"
)
log_transition() {
    record_transition 2>/dev/null || logger -t xkm-control 'Cannot record VPN transition' || :
}

check_stop
guard=off
if [ -e /opt/etc/xkeen-manager/killswitch.json ]; then
    guard=$(/opt/etc/xkeen-manager/guard.sh prepare) ||
        reply "409 Conflict" "KillSwitch: правила защиты не подтверждены. Переключение отменено."
    case "$guard" in selective|strict) ;; *) reply "409 Conflict" "KillSwitch: неизвестный режим" ;; esac
fi

if [ "$action" = disconnect ]; then
    cmp -s "$file" "$ACTIVE" ||
        reply "409 Conflict" "Профиль больше не активен"
fi

if [ "$action" = disconnect ] && [ "$guard" = off ]; then
    rm -f "$owner" || reply "500 Internal Server Error" "Ошибка сброса автовозврата"
    /opt/etc/xkeen-manager/traffic.sh --locked >/opt/var/log/xkeen-manager-traffic.log 2>&1 || : # XKM_TRAFFIC_HOOK
    if [ -n "$undo_pid" ]; then
        [ "$(xkm_service_pids)" = "$undo_pid" ] && cmp -s "$file" "$ACTIVE" || rejected
    fi
    if XKEEN_FOREGROUND=1 /opt/sbin/xkeen -stop 9>&- >"$LOG" 2>&1 && ! xkm_service_pids >/dev/null 2>&1; then
        log_transition
        reply "200 OK" "XKeen остановлен"
    else
        reply "500 Internal Server Error" "Не удалось остановить XKeen"
    fi
fi

dir=$(mktemp -d /opt/tmp/xkeen-test.XXXXXX) ||
    reply "500 Internal Server Error" "Ошибка создания каталога"

helper=/opt/etc/xkeen-manager/v140/backend/xray-config-snapshot.sh
[ -r "$helper" ] || reply "500 Internal Server Error" "Ошибка проверки"
. "$helper"
original="$dir/.original-outbounds"
copy_xray_config_snapshot "$BASE/configs" "$dir" 04_outbounds.json "$original" &&
{
    if [ "$action" = disconnect ]; then
        # Keep the transparent proxy and routing rules, remove VPN credentials.
        # Reject custom layouts rather than leaving an unrecognised exit.
        cmp -s "$original" "$file" && jq -e --arg mode "$guard" '
            select((.outbounds|length)==2 and
                any(.outbounds[]; .tag=="direct" and .protocol=="freedom") and
                any(.outbounds[]; .tag=="vless-reality" and (.protocol | IN("vless","hysteria")))) |
            {outbounds:[.outbounds[] |
                if .tag=="direct" and $mode=="selective" then .
                else {tag:.tag,protocol:"blackhole",settings:{}} end]}
        ' "$original" > "$dir/04_outbounds.json"
    else
        if [ "$guard" != off ]; then
            jq -e '(.outbounds|length)==2 and
                any(.outbounds[];.tag=="direct" and .protocol=="freedom") and
                any(.outbounds[];.tag=="vless-reality" and (.protocol | IN("vless","hysteria")))' "$file" >/dev/null ||
                reply "409 Conflict" "KillSwitch: неподдерживаемые выходы профиля" candidate_rejected
        fi
        cp "$file" "$dir/04_outbounds.json"
    fi
} ||
    reply "500 Internal Server Error" "Не удалось подготовить конфигурацию Xray"

if ! XRAY_LOCATION_ASSET="$BASE/dat" \
     /opt/sbin/xray run -test -confdir "$dir" >/dev/null 2>&1; then
    reply "400 Bad Request" "Конфигурация Xray не прошла проверку" candidate_rejected
fi

/opt/etc/xkeen-manager/traffic.sh --locked >/opt/var/log/xkeen-manager-traffic.log 2>&1 || : # XKM_TRAFFIC_HOOK
candidate=$(mktemp "$BASE/configs/.xkeen-manager.XXXXXX") ||
    reply "500 Internal Server Error" "Ошибка создания файла"

if [ -f "$original" ]; then
    rollback=$(mktemp "$BASE/configs/.xkeen-manager-rollback.XXXXXX") &&
        cp -pP "$ACTIVE" "$rollback" ||
        reply "500 Internal Server Error" "Ошибка копирования"
    cmp -s "$rollback" "$original" ||
        reply "409 Conflict" "Конфигурация изменена вручную"
fi

: >"$LOG" ||
    reply "500 Internal Server Error" "Ошибка применения профиля"
cp "$dir/04_outbounds.json" "$candidate" &&
    chmod 600 "$candidate" ||
    reply "500 Internal Server Error" "Ошибка применения профиля"

old_pid=$(xkm_service_pids 2>/dev/null || :)
xray_config_snapshot_matches "$BASE/configs" "$dir" 04_outbounds.json "$original" ||
    reply "409 Conflict" "Конфигурация изменена вручную"
if [ -n "${XKM_FAILOVER_REVISION:-}" ]; then
    failover_snapshot_matches && cmp -s "$file" "$candidate" ||
        reply "409 Conflict" "Настройки резервирования изменились"
fi

if [ -n "${XKM_RECONNECT_SESSION:-}" ]; then
    reconnect_matches || reply "409 Conflict" "Условия восстановления изменились"
fi
if [ "$action" = reconnect ]; then
    [ "$reconnect_pid" = "$old_pid" ] && cmp -s "$candidate" "$original" &&
        cmp -s "$file" "$original" || reply "409 Conflict" "Профиль больше не активен"
fi
if [ -n "$undo_pid" ]; then
    [ "$undo_pid" = "$old_pid" ] && [ "$(md5sum "$ACTIVE")" = "$current_hash" ] || rejected
    if [ "$action" = connect ]; then
        [ "$(md5sum "$candidate")" = "$prior_hash  $candidate" ] || rejected
    fi
fi
if [ "$track" = true ]; then
    prior=
    prior_hash=
    if [ -n "$old_pid" ] && [ -s "$original" ]; then
        for backup in "$BASE"/04_outbounds_*.bak; do
            [ -f "$backup" ] && [ ! -L "$backup" ] || continue
            key=${backup##*/04_outbounds_}
            key=${key%.bak}
            case "$key" in ''|before_*|*[!a-zA-Z0-9_-]*) continue ;; esac
            cmp -s "$backup" "$original" || continue
            prior=$key
            prior_hash=$(md5sum "$original")
            prior_hash=${prior_hash%% *}
            break
        done
        if [ -s "$owner" ] && read -r boot pid from to < "$owner" &&
            [ "$boot" = "$(cat /proc/sys/kernel/random/boot_id)" ] &&
            [ "$pid" = "$old_pid" ] && [ "$to" = "$prior_hash" ]; then
            auto_from=$from
        fi
    fi
    target_hash=$(md5sum "$candidate") || reply "500 Internal Server Error" "Ошибка проверки"
fi
# Last safe point before changing outbounds. Later cancellations use the receipt.
check_stop
# Retain the previous file if rollback cannot complete.
keep_rollback=yes
if ! mv -f "$candidate" "$ACTIVE"; then
    keep_rollback=no
    reply "500 Internal Server Error" "Ошибка применения профиля"
fi
candidate=""

restart_xkeen() {
    XKEEN_FOREGROUND=1 /opt/sbin/xkeen -restart 9>&- >>"$LOG" 2>&1 || return 1
    new_pid=$(xkm_service_pids 2>/dev/null || :)
    [ -n "$new_pid" ] && [ "$new_pid" != "$1" ] && return 0
    printf '%s\n' 'Xray restart was not confirmed' >>"$LOG"
    return 1
}

# Only a reconnect of the same automatically selected reserve keeps auto-return.
refresh_owner() {
    if { [ "$action" = reconnect ] || [ -n "${XKM_RECONNECT_SESSION:-}" ]; } &&
        [ -s "$owner" ] && read -r oldboot previous from to < "$owner" &&
        [ "$previous" = "$old_pid" ] && [ "$oldboot" = "$(cat /proc/sys/kernel/random/boot_id)" ] &&
        [ "$(md5sum "$ACTIVE")" = "$to  $ACTIVE" ]; then
        printf '%s\n' "$oldboot $new_pid $from $to" > "$owner" ||
            echo 'Cannot update automatic backup session' >>"$LOG"
    else
        rm -f "$owner"
    fi
}

if restart_xkeen "$old_pid"; then
    keep_rollback=no
    refresh_owner
    if [ -n "$undo_pid" ] && [ -n "$auto_from" ] && [ "$action" = connect ]; then
        printf '%s\n' "$(cat /proc/sys/kernel/random/boot_id) $new_pid $auto_from $prior_hash" > "$owner" ||
            echo 'Cannot restore automatic backup session' >>"$LOG"
    fi
    if [ -n "${XKM_FAILOVER_REVISION:-}" ] && [ "$XKM_FAILOVER_DIRECTION" = backup ]; then
        boot=$(cat /proc/sys/kernel/random/boot_id) && [ -n "$boot" ] &&
            printf '%s\n' "$boot $new_pid ${XKM_FAILOVER_PRIMARY_HASH:-$XKM_FAILOVER_FROM_HASH} $XKM_FAILOVER_TO_HASH" > "$owner" ||
            echo 'Cannot record automatic backup session' >>"$LOG"
    fi
    if [ "$guard" != off ]; then
        /opt/etc/xkeen-manager/guard.sh prepare >/dev/null ||
            reply "503 Service Unavailable" "Xray перезапущен, но правила KillSwitch не подтверждены"
    fi
    log_transition
    if [ "$action" = disconnect ]; then
        reply "200 OK" "VPN отключён. KillSwitch включён"
    fi
    if [ "$track" = true ]; then
        id="$new_pid-${dir##*.}"
        if jq -cn --arg id "$id" --arg pid "$new_pid" --arg name "$name" --arg hash "${target_hash%% *}" \
            --arg prior "$prior" --arg priorHash "$prior_hash" --arg autoFrom "$auto_from" \
            '{id:$id,pid:$pid,name:$name,hash:$hash,prior:$prior,priorHash:$priorHash,autoFrom:$autoFrom,until:(now+300)}' > "$receipt"; then
            undo_id=$id
        fi
    fi
    reply "200 OK" "Перезапуск XKeen завершён"
fi

printf '%s\n' 'VPN switch failed. Restoring previous outbounds.' >>"$LOG"
restore_outbounds() {
    if [ -e "$ACTIVE" ] || [ -L "$ACTIVE" ]; then
        [ ! -L "$ACTIVE" ] && cmp -s "$ACTIVE" "$dir/04_outbounds.json" || return 1
    fi
    if [ -n "$rollback" ]; then
        mv -f "$rollback" "$ACTIVE"
    else
        rm -f "$ACTIVE"
    fi
}

if ! restore_outbounds; then
    printf 'Outbounds rollback failed. Previous file: %s\n' "${rollback:-absent}" >>"$LOG"
    reply "500 Internal Server Error" "Не удалось восстановить предыдущую конфигурацию VPN"
fi
keep_rollback=no

if [ -n "$old_pid" ]; then
    restart_xkeen "$(xkm_service_pids 2>/dev/null || :)" ||
        reply "500 Internal Server Error" "Конфигурация VPN восстановлена. Не удалось восстановить состояние XKeen"
    if [ "$action" = reconnect ]; then refresh_owner; fi
elif ! XKEEN_FOREGROUND=1 /opt/sbin/xkeen -stop 9>&- >>"$LOG" 2>&1 || xkm_service_pids >/dev/null 2>&1; then
    reply "500 Internal Server Error" "Конфигурация VPN восстановлена. Не удалось восстановить состояние XKeen"
fi

reply "500 Internal Server Error" "Ошибка запуска. Предыдущая конфигурация восстановлена"
