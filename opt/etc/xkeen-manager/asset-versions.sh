#!/bin/sh
# Usage: asset-versions.sh STAGED_WEB_DIR, or --refresh after a local hotfix.
# The installer already holds the manager lock and publishes staged HTML last.
set -eu
umask 077
case "$#" in 1) ;; *) exit 2;; esac
if [ "$1" = --refresh ]; then
    export PATH=/opt/bin:/opt/sbin:$PATH
    exec 9>>/opt/var/run/xkeen-manager.flock
    flock -n 9 || exit 1
    cd /opt/share/www/xkeen-manager
else
    cd "$1"
fi

tmp=$(mktemp -d .xkm-assets.XXXXXX)
clean() {
    rm -f "$tmp/hashes" "$tmp/index.html" "$tmp/index-v140.html" "$tmp/first-run.html" "$tmp/panel-ready.html"
    rmdir "$tmp"
}
trap clean EXIT
trap 'exit 1' HUP INT TERM
for f in *.js *.css; do
    [ -f "$f" ] && [ ! -L "$f" ] || exit 1
done
sha256sum ./*.js ./*.css > "$tmp/hashes"

pages='first-run.html index-v140.html index.html'
if [ -e panel-ready.html ]; then pages="panel-ready.html $pages"; fi
for page in $pages; do
    [ -f "$page" ] && [ ! -L "$page" ] || exit 1
    # Match the same local src/href attributes as tools/build_release.py.
    LC_ALL=C awk '
        NR==FNR {
            if (length($1)!=64 || $1 ~ /[^0-9a-f]/) exit 1
            sub(/^\.\//, "", $2)
            hash[$2]=substr($1,1,16)
            next
        }
        {
            text=$0
            out=""
            while (match(text, /(src|href)="[a-zA-Z0-9_.-]+\.(js|css)(\?v=[^"]*)?"/)) {
                ref=substr(text,RSTART,RLENGTH)
                out=out substr(text,1,RSTART-1)
                text=substr(text,RSTART+RLENGTH)
                file=ref
                sub(/^[^"]*"/,"",file)
                sub(/[?"].*$/,"",file)
                if (!(file in hash)) {
                    print "Missing panel asset: " file > "/dev/stderr"
                    exit 1
                }
                sub(/(\?v=[^"]*)?"$/, "?v=" hash[file] "\"", ref)
                out=out ref
                count++
            }
            print out text
        }
        END {if (!count) exit 1}
    ' "$tmp/hashes" "$page" > "$tmp/$page"
done
# No partially generated pages if an asset is missing or hashing failed.
for page in $pages; do
    if ! cmp -s "$tmp/$page" "$page"; then
        chmod 644 "$tmp/$page"
        mv -f "$tmp/$page" "$page"
    fi
done
