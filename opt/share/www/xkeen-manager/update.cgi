#!/bin/sh
set -eu
umask 077
export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
reply() {
    printf 'Status: %s\r\nCache-Control: no-store\r\nContent-Type: application/json\r\n\r\n%s\n' "$1" "$2"
    exit 0
}
[ "${REMOTE_USER:-}" = admin ] && [ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] &&
[ -n "${XKM_ALLOWED_HOST:-}" ] && [ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] ||
    reply '403 Forbidden' '{}'
worker=/opt/etc/xkeen-manager/release.sh
state=/opt/var/run/xkm-update.json
case "${REQUEST_METHOD:-}:${QUERY_STRING:-}" in
    GET:daily|GET:manual)
        info=$("$worker" check "$QUERY_STRING") || reply '502 Bad Gateway' '{}'
        reply '200 OK' "$info" ;;
    GET:status)
        if [ -s "$state" ]; then reply '200 OK' "$(cat "$state")"; fi
        reply '200 OK' '{}' ;;
    POST:) ;;
    *) reply '405 Method Not Allowed' '{}' ;;
esac
[ "${HTTPS:-}" = on ] || reply '403 Forbidden' '{}'
case "${CONTENT_LENGTH:-}" in ''|*[!0-9]*) reply '400 Bad Request' '{}' ;; esac
[ "$CONTENT_LENGTH" -le 512 ] || reply '413 Payload Too Large' '{}'
body=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null)
tag=$(printf '%s' "$body" | jq -ers 'select(length==1)|.[0]|select(.confirmed==true)|.tag|strings') ||
    reply '400 Bad Request' '{}'
digest=$(printf '%s' "$body" | jq -er '.digest|strings') || reply '400 Bad Request' '{}'
case "$tag" in ''|*[!v0-9.]*) reply '400 Bad Request' '{}' ;; esac
case "$digest" in *[!0-9a-f]*) reply '400 Bad Request' '{}' ;; esac
[ "${#digest}" -eq 64 ] && printf '%s\n' "$tag" | grep -Eq '^v[0-9]{1,8}\.[0-9]{1,8}\.[0-9]{1,8}$' ||
    reply '400 Bad Request' '{}'
exec 6>/opt/var/run/xkm-update.flock
flock -n 6 || reply '409 Conflict' '{}'
command -v nohup >/dev/null || reply '503 Service Unavailable' '{}'
job=$(cat /proc/sys/kernel/random/uuid)
# Pass the lock to the worker. Client disconnects cannot interrupt the transaction.
nohup "$worker" install "$job" "$tag" "$digest" </dev/null >/opt/var/log/xkm-update.log 2>&1 &
reply '202 Accepted' "$(jq -cn --arg id "$job" '{job:$id}')"
