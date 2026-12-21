# Match the filenames loaded by Xray in -confdir with the default format.
is_xray_config() {
    case "${1##*/}" in
        ?*.json|?*.jsonc|?*.toml|?*.yaml|?*.yml)
            [ -e "$1" ] || [ -L "$1" ]
            ;;
        *) return 1 ;;
    esac
}

# Inspect each fragment separately so later fragments cannot hide its references.
xray_config_json() {
    [ -f "$1" ] && [ -r "$1" ] || return 1
    case "$1" in
        *.yaml|*.yml|*.toml)
            XRAY_LOCATION_ASSET="$3" timeout 30 xray run -dump -c "$1"
            ;;
        *)
            awk -f "$2" "$1"
            ;;
    esac
}

# Optionally save the fragment that will be replaced outside the confdir input set.
copy_xray_config_snapshot() (
    set +f
    [ -d "$1" ] && [ -d "$2" ] || exit 1
    for fragment in "$1/"* "$1/".*; do
        is_xray_config "$fragment" || continue
        name="${fragment##*/}"
        if [ "$name" = "${3:-}" ]; then
            cp "$fragment" "$4" || exit 1
        else
            cp "$fragment" "$2/$name" || exit 1
        fi
    done
)

# Compare the live directory with the files that were validated. Use the
# original copy of the replaced fragment if it existed when copying.
xray_config_snapshot_matches() (
    set +f
    [ -d "$1" ] && [ -d "$2" ] || exit 1
    for fragment in "$1/"* "$1/".*; do
        is_xray_config "$fragment" || continue
        name="${fragment##*/}"
        expected="$2/$name"
        if [ "$name" = "$3" ]; then
            expected="$4"
        fi
        cmp -s "$fragment" "$expected" || exit 1
    done
    if [ -f "$4" ]; then
        is_xray_config "$1/$3" || exit 1
    fi
    for fragment in "$2/"* "$2/".*; do
        is_xray_config "$fragment" || continue
        name="${fragment##*/}"
        [ "$name" = "$3" ] && continue
        is_xray_config "$1/$name" || exit 1
    done
)
