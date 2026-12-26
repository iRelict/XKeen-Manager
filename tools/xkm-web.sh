#!/bin/sh
# Entware init script. Never use killall/rc.func: other lighttpd instances may exist.
set -eu
umask 077
root=/opt
PATH=$root/sbin:$root/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
conf=$root/etc/xkm-web/lighttpd.conf
pidfile=$root/var/run/xkm-web.pid
running() {
    [ -s "$pidfile" ] || return 1
    read -r pid < "$pidfile" || return 1
    case "$pid" in ''|*[!0-9]*|0*|1) return 1;; esac
    [ -r "/proc/$pid/cmdline" ] || return 1
    [ "$(readlink "/proc/$pid/exe")" = "$root/sbin/lighttpd" ] &&
        tr '\000' '\n' < "/proc/$pid/cmdline" | grep -Fxq "$conf"
}
stop() {
    if running; then
        # Ownership was verified before TERM. Once the process starts exiting,
        # cmdline may disappear while tr is still reading it (ESRCH).
        kill -TERM "$pid" || [ ! -e "/proc/$pid" ] || return 1
        for n in 1 2 3 4 5; do
            kill -0 "$pid" 2>/dev/null || return 0
            sleep 1
        done
        ! kill -0 "$pid" 2>/dev/null
    fi
}
start() {
    if running; then return; fi
    [ -s "$root/share/www/xkeen-manager/index.html" ] || exit 1
    [ -s "$root/etc/xkm-web/conf.d/zz-xkm-https.conf" ] || exit 1
    "$root/sbin/lighttpd" -tt -f "$conf"
    "$root/sbin/lighttpd" -f "$conf"
}
case "${1:-}" in
    start) start;;
    stop) stop;;
    restart) stop; start;;
    status|check) running;;
    *) exit 1;;
esac
