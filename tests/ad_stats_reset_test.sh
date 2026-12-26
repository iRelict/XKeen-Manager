#!/bin/sh
# Run with Entware sh, jq, awk, flock. Only temporary fixtures are changed.
set -eu
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d /tmp/xkm-counter-test.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
mkdir live
sed -e "s|^state=.*|state=$tmp/total|" -e "s|^run=.*|run=$tmp/live|" \
    -e "s|/opt/var/run/xkm-adstats.lock|$tmp/test.lock|g" \
    -e "s|^service=.*|service=$tmp/service|" \
    "$root/opt/etc/xkeen-manager/v140/backend/ad-stats.sh" > tool
sed -e "s|^state=.*|state=$tmp/total|" -e "s|^run=.*|run=$tmp/live|" \
    -e "s|/opt/etc/xkeen-manager/v140/backend/ad-stats.sh|$tmp/tool|g" \
    "$root/opt/share/www/xkeen-manager/ad-stats.cgi" > cgi
grep -q "sh $tmp/tool reset" cgi
grep -q "^state=$tmp/total" tool
grep -q "^run=$tmp/live" tool
grep -q "^run=$tmp/live" cgi
grep -q "^state=$tmp/total" cgi
grep -q "^service=$tmp/service" tool
echo '32 1798308961' > total
echo 1798308961 > live/since
echo 47 > live/count
export REMOTE_USER=admin HTTP_HOST=local XKM_ALLOWED_HOST=local REQUEST_METHOD=POST CONTENT_TYPE=application/json
post() {
    printf %s "$1" | CONTENT_LENGTH=${#1} sh ./cgi > result
    grep -q "^Status: $2 " result
}
body='{"reset":true,"since":1798308961}'
unset HTTP_X_XKEEN_MANAGER
post "$body" 403
export HTTP_X_XKEEN_MANAGER=1
post '{}' 400
post '{"reset":true,"since":1798308961,"other":true}' 400
test "$(cat total)" = "32 1798308961"
post "$body" 200
tail -1 result | jq -e '.hits==0 and .since>1798308961' >/dev/null
read -r saved since < total
test "$saved" = 0
echo 48 > live/count
post "$body" 409
sh tool save
test "$(cat total)" = "1 $since"
mv live old
REQUEST_METHOD=GET sh cgi | tail -1 | jq -e --argjson epoch "$since" '.hits==1 and .since==$epoch and .active==false' >/dev/null
post "{\"reset\":true,\"since\":$since}" 200
read -r saved since < total
test "$saved" = 0
echo 'PASS authorized reset, stale request, next hit, save, paused reset'
