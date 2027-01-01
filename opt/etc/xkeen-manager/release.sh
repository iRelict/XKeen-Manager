#!/bin/sh
# Shared by the read-only release check and the detached installation worker.
# The repository, URL and asset name are never supplied by the browser.
set -eu
umask 077
export PATH=/opt/sbin:/opt/bin:/opt/usr/sbin:/opt/usr/bin:/usr/sbin:/usr/bin:/sbin:/bin
repo=iRelict/XKeen-Manager
api=https://api.github.com/repos/$repo/releases/latest
web=/opt/share/www/xkeen-manager
download() {
    curl -q --proto '=https' --proto-redir '=https' --fail --silent --show-error \
        --location --max-redirs 4 --connect-timeout 8 --max-time "$1" --max-filesize "$2" \
        -A XKeen-Manager -o "$3" "$4"
}
latest() {
    download 18 2097152 "$1/meta" "$api" || return 1
    jq -ce '
        select(.draft==false and .prerelease==false and (.tag_name|type=="string")) |
        .tag_name as $v | ("xkeen-manager-"+$v+".tar.gz") as $file |
        [.assets[]? | select(.name==$file and .state=="uploaded")] as $a |
        {tag_name:$v, body:((.body//"")[:65536]),
         digest:(if ($a|length)==1 then ($a[0].digest//"") else "" end)}
    ' "$1/meta"
}
if [ "$1" = check ]; then
    cache=/opt/etc/xkeen-manager/release-cache.json
    exec 5>/opt/var/run/xkm-release.flock
    timeout 20 flock 5
    now=$(date +%s)
    if [ "$2" = daily ] && [ -f "$cache" ] &&
        jq -e --argjson t "$now" '(.at <= $t and ($t-.at)<86400)' "$cache" >/dev/null; then
        jq -ce '.release' "$cache"
        exit 0
    fi
    dir=$(mktemp -d /opt/tmp/xkm-release.XXXXXX)
    tmp=$(mktemp /opt/etc/xkeen-manager/.release.XXXXXX)
    trap 'rm -f "$tmp" "$dir/meta" "$dir/release"; rmdir "$dir"' EXIT
    if ! latest "$dir" > "$dir/release"; then echo null > "$dir/release"; fi
    jq -c --argjson at "$now" '{at:$at,release:.}' "$dir/release" > "$tmp"
    mv -f "$tmp" "$cache"
    jq -ce '.release' "$cache"
    exit 0
fi

[ "$1" = install ] || exit 1
job=$2
tag=$3
expected=$4
state=/opt/var/run/xkm-update.json
progress() {
    jq -cn --arg id "$job" --arg tag "$tag" --arg stage "$1" \
        '{job:$id,tag:$tag,stage:$stage}' >"$state.next"
    mv -f "$state.next" "$state"
}
failure=failed
dir=''
finish() {
    rc=$?
    trap - EXIT
    if [ "$rc" != 0 ]; then progress "$failure"; fi
    case "$dir" in /opt/tmp/xkm-upgrade.??????) rm -rf "$dir" ;; esac
    exit "$rc"
}
trap finish EXIT
trap 'exit 1' INT TERM
progress checking
dir=$(mktemp -d /opt/tmp/xkm-upgrade.XXXXXX)
latest "$dir" >"$dir/release"
jq -e --arg tag "$tag" --arg hash "$expected" '.tag_name==$tag and .digest==("sha256:"+$hash)' "$dir/release" >/dev/null
current=$(sed -n 's/.*class="manager-version">\([^<]*\)<.*/\1/p' "$web/index.html")
# Entware jq may lack regex support. Only the installed version can be a
# preview. The fourth component ranks stable above dev/RC at the same base.
case "$current$tag" in *[!v0-9.derc-]*) exit 1 ;; esac
version='^v(0|[1-9][0-9]{0,7})(\.(0|[1-9][0-9]{0,7})){2}'
printf '%s\n' "$tag" | grep -Eq "$version$" || exit 1
printf '%s\n' "$current" | grep -Eq "$version"'(-(dev|rc\.)[0-9]{1,8})?$' || exit 1
jq -ne --arg v "$tag" --arg c "$current" '
    def parts: split("-") | (.[0][1:]|split(".")|map(tonumber)) + [length==1];
    ($v|parts) > ($c|parts)' >/dev/null
progress downloading
file=xkeen-manager-$tag.tar.gz
download 120 33554432 "$dir/package" "https://github.com/$repo/releases/download/$tag/$file"
failure=integrity
echo "$expected  $dir/package" | sha256sum -c -
mkdir "$dir/source"
tar tzf "$dir/package" >"$dir/list"
awk '/^\// || /(^|\/)\.\.(\/|$)/ {exit 1}' "$dir/list"
tar tvzf "$dir/package" >"$dir/entries"
awk 'substr($0,1,1)!="-" {exit 1}' "$dir/entries"
tar xzf "$dir/package" -C "$dir/source"
cd "$dir/source"
grep -Fq "class=\"manager-version\">$tag</span>" opt/share/www/xkeen-manager/index.html
grep -Fq 'XKM_PANEL_BACKUP' install.sh
failure=failed
progress installing
mkdir -p /opt/var/backups
saved=$(mktemp -d /opt/var/backups/xkm-panel.XXXXXX)
echo "$saved"
if XKM_PANEL_BACKUP="$saved" XKM_PANEL_VERSION="$tag" XKM_PANEL_STATE="$state" \
    sh install.sh update </dev/null; then
    progress done
else
    rc=$?
    if [ "$rc" = 2 ]; then
        failure=recovery
    elif [ -f "$saved/rolled-back" ]; then
        failure=rolledback
    elif [ "$rc" = 3 ] && jq -e '.stage=="waiting"' "$state" >/dev/null; then
        failure=busy
    fi
    exit 1
fi
