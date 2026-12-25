#!/bin/sh
# Export the public CA of this installation only. No path is supplied by the client.
set -eu
PATH=/opt/sbin:/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
umask 077
state=/opt/etc/xkeen-manager-https
reject() {
    printf 'Status: %s\r\nCache-Control: no-store\r\nContent-Type: text/plain\r\n\r\n' "$1"
    exit 0
}
[ "${HTTPS:-}" = on ] && [ "${REMOTE_USER:-}" = admin ] &&
[ "${HTTP_X_XKEEN_MANAGER:-}" = 1 ] && [ -n "${XKM_ALLOWED_HOST:-}" ] &&
[ "${HTTP_HOST:-}" = "$XKM_ALLOWED_HOST" ] || reject '403 Forbidden'
[ "${REQUEST_METHOD:-}" = GET ] || reject '405 Method Not Allowed'
[ -z "${QUERY_STRING:-}" ] || reject '400 Bad Request'
[ -f /opt/etc/xkm-web/managed ] && [ ! -L "$state" ] || reject '404 Not Found'
for f in ca.pem server.pem settings; do
    [ -s "$state/$f" ] && [ -f "$state/$f" ] && [ ! -L "$state/$f" ] || reject '404 Not Found'
done
read -r ip port rest < "$state/settings" || reject '409 Conflict'
[ "$ip:$port" = "$HTTP_HOST" ] || reject '409 Conflict'
openssl verify -purpose sslserver -verify_ip "$ip" -CAfile "$state/ca.pem" "$state/server.pem" >/dev/null 2>&1 ||
    reject '409 Conflict'
tmp=$(mktemp /opt/tmp/xkm-public.XXXXXX) || reject '500 Internal Server Error'
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' HUP TERM INT
openssl x509 -in "$state/ca.pem" -outform DER -out "$tmp" 2>/dev/null || reject '500 Internal Server Error'
printf 'Status: 200 OK\r\nContent-Type: application/pkix-cert\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Disposition: attachment; filename="XKeen-Manager-CA.cer"\r\n\r\n'
cat "$tmp"
