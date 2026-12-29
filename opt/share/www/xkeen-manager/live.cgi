#!/bin/sh
# Probe configuration is shared by all profiles. Never accept addresses or routes.
export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
reply() {
    printf 'Status: %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n\r\n{"state":"%s"}\n' "$1" "$2"
    exit 0
}
[ "$REMOTE_USER" = admin ] && [ -n "$XKM_ALLOWED_HOST" ] && [ "$HTTP_HOST" = "$XKM_ALLOWED_HOST" ] &&
    [ "$HTTP_X_XKEEN_MANAGER" = 1 ] || reply '403 Forbidden' forbidden
dir=/opt/etc/xkeen-manager/v140/backend
. "$dir/live.sh"

# A stopped service may be configured without starting the VPN.
configured() {
    live_ready || return 1
    if live_identity >/dev/null; then
        reply '200 OK' ready
    elif pidof xray >/dev/null; then
        reply '409 Conflict' inactive
    else
        reply '200 OK' prepared
    fi
}
case "$REQUEST_METHOD" in
    GET) configured; reply '200 OK' missing ;;
    POST) ;;
    *) reply '405 Method Not Allowed' invalid ;;
esac
case "$CONTENT_LENGTH" in ''|*[!0-9]*) reply '400 Bad Request' invalid ;; esac
[ "$CONTENT_LENGTH" -le 128 ] || reply '413 Payload Too Large' invalid
op=$(dd bs=1 count="$CONTENT_LENGTH" 2>/dev/null | jq -ers '
    select(length==1) | .[0] |
    if .=={action:"validate"} then "--validate"
    elif .=={action:"apply",confirmed:true} then "--apply"
    else empty end' 2>/dev/null) || reply '400 Bad Request' invalid

configured
exec 7>>/opt/var/run/xkeen-manager-failover.flock || reply '503 Unavailable' busy
flock -n 7 || reply '409 Conflict' busy
log=$(mktemp /opt/tmp/xkm-live.XXXXXX) || reply '503 Unavailable' failed
trap 'rm -f "$log"' EXIT
# routing-prepare takes the configuration lock and revalidates on every apply.
if ! XKM_LIVE_MODE=on sh "$dir/routing-prepare.sh" '[]' "$op" 7>&- >"$log" 2>&1; then
    if grep -q '^Rollback OK$' "$log"; then reply '500 Internal Server Error' rolledback; fi
    if grep -Eq '^ERROR: (Rollback|Assignment restore)' "$log"; then reply '500 Internal Server Error' rollback_failed; fi
    if grep -q '^Another operation' "$log"; then reply '409 Conflict' busy; fi
    if grep -q '^Live port conflict' "$log"; then reply '409 Conflict' conflict; fi
    reply '409 Conflict' invalid_config
fi
configured
[ "$op" = --validate ] && reply '200 OK' validated
reply '500 Internal Server Error' failed
