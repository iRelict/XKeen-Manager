# Fresh XKeen puts a generator hint inside each empty object. Reject every
# other comment, value and fragment with its own routes or outbounds.
xkm_factory_file() (
    [ -f "$1" ] && [ ! -L "$1" ] && [ "$(wc -c < "$1")" -le 1024 ] || return 1
    # Match the two known hints literally. BusyBox awk and desktop awk
    # differ on implicit length and on slash escaping in regex literals.
    case "${1##*/}" in
        04_outbounds.json) generator='https://zxc-rv.github.io/XKeen-UI/Outbound_Generator/' ;;
        05_routing.json) generator='https://xray-routing-generator.netlify.app' ;;
        *) return 1 ;;
    esac
    content=$(LC_ALL=C sed 's/^[[:space:]]*//;s/[[:space:]]*$//;/^$/d' "$1") || return 1
    [ "$content" = "{
// Создайте файл по ссылке $generator
}" ]
)

xkm_factory_pair() (
    set +f
    dir=$1
    xkm_factory_file "$dir/04_outbounds.json" && xkm_factory_file "$dir/05_routing.json" || exit 1
    # A separate routing or outbound fragment could take precedence over our
    # fallback. Reject ambiguous setups, including optional Xray input formats.
    for fragment in "$dir/"* "$dir/".*; do
        case "${fragment##*/}" in
            04_outbounds.json|05_routing.json|99_xkm-category-tail.json) continue ;;
            *.json|*.jsonc)
                [ -e "$fragment" ] || continue
                [ -f "$fragment" ] && [ ! -L "$fragment" ] || exit 1
                if grep -Eq '"(routing|outbounds|balancers)"' "$fragment"; then exit 1; fi ;;
            *.toml|*.yaml|*.yml) if [ -e "$fragment" ] || [ -L "$fragment" ]; then exit 1; fi ;;
        esac
    done

)

xkm_factory_hashes() (
    cd "$1" || exit 1
    sha256sum 04_outbounds.json 05_routing.json
)

# Only Manager's own Xray directory. Never enumerate other mounts or restore
# before_* snapshots. The wizard exposes names only and rechecks under lock.
xkm_id() (
    case "$1" in ''|before_*|*[!A-Za-z0-9_-]*) exit 1 ;; esac
    [ "${#1}" -le 80 ]
)

xkm_exit() (
    [ -s "$1" ] && [ -f "$1" ] && [ ! -L "$1" ] && [ "$(wc -c < "$1")" -le 131072 ] &&
    jq -es 'length==1 and (.[0].outbounds|type=="array" and any(.[];
        .tag=="vless-reality" and (.protocol | IN("vless","hysteria")) and (.settings|type=="object")))' "$1" >/dev/null 2>&1
)

xkm_saved() (
    set +f
    for item in "$1"/04_outbounds_*.bak; do
        id=${item##*/}; id=${id#04_outbounds_}; id=${id%.bak}
        xkm_id "$id" && xkm_exit "$item" || continue
        printf '%s\n' "$id"
    done
)

# A running XKeen installation can have just a live outbound. Save an exact
# copy once, without ever replacing a saved profile or changing Xray files.
xkm_remember_active() (
    umask 077
    dir=$1
    current=$dir/configs/04_outbounds.json
    xkm_exit "$current" || exit 0
    for id in $(xkm_saved "$dir"); do
        cmp -s "$dir/04_outbounds_$id.bak" "$current" && exit 0
    done
    copy=$(mktemp "$dir/.xkm-active.XXXXXX") || exit 1
    trap 'rm -f "$copy"' EXIT
    cp "$current" "$copy" && chmod 600 "$copy" && cmp -s "$copy" "$current" || exit 1
    for suffix in '' -2 -3 -4 -5 -6 -7 -8 -9; do
        target=$dir/04_outbounds_XKeen-active$suffix.bak
        [ ! -e "$target" ] && [ ! -L "$target" ] || continue
        ln "$copy" "$target" || exit 1
        printf 'Текущий профиль XKeen добавлен в список: XKeen-active%s.\n' "$suffix"
        exit 0
    done
    exit 1
)
