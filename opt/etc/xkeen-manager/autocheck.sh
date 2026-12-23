#!/bin/sh

export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
set -f

WEB=/opt/share/www/xkeen-manager

exec 8>/opt/var/run/xkeen-manager-autocheck.flock || exit 1
flock -n 8 || exit 0

names=$("$WEB/profiles.cgi" | sed '1,3d' | jq -er 'map(.name) | join("\n")') || exit 1

for name in $names; do
    case "$name" in
        ''|before_*|*[!a-zA-Z0-9_-]*) continue ;;
    esac

    body=$(jq -cn --arg name "$name" '{name:$name}')

    response=$(printf '%s' "$body" | env \
        REMOTE_USER=admin \
        REQUEST_METHOD=POST \
        HTTP_X_XKEEN_MANAGER=1 \
        XKM_ALLOWED_HOST=localhost HTTP_HOST=localhost \
        CONTENT_LENGTH="${#body}" \
        "$WEB/check.cgi" 8>&-)

    case "$response" in
        "Status: 200 OK"*) echo "$name: OK" ;;
        "Status: 409 Conflict"*) echo "$name: занято, пропуск" ;;
        *) echo "$name: ошибка проверки" ;;
    esac

    sleep 1
done
