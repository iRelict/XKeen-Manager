# The state is indexed by the normalized 05_routing.json. Prepare it before
# publishing a new routing file, keeping a previous saved snapshot for rollback.
assignment_key() (
    digest=$(printf '%s\n' "$1" | sha256sum) || exit 1
    printf '%s\n' "${digest%% *}"
)

read_assignments() (
    snapshot=$1
    state_file="$ASSIGNMENT_DIR/routing-assignments.json"
    if [ -e "$state_file" ]; then
        key=$(assignment_key "$snapshot") || exit 1
        set -- --slurpfile stored "$state_file" --arg key "$key"
    else
        set -- --argjson stored '[{}]' --arg key ''
    fi

    printf '%s\n' "$snapshot" | jq -ce -L "$ASSIGNMENT_DIR" "$@" '
        include "routing-assignments";
        # An existing state file must provide exactly one object.
        ([$stored[] | objects] | select(length == 1) | .[0]) as $store |
        $store[$key] as $saved |
        {
            assignments: ($saved // active_assignments),
            asn: ($store["asn:" + $key] // {enabled:false, entries:[]}),
            paused: ($store["paused:" + $key] // {}),
            saved: ($saved != null)
        }
    '
)

write_assignments() (
    old_key=$(assignment_key "$1") || exit 1
    new_key=$(assignment_key "$2") || exit 1
    target=$(mktemp "$ASSIGNMENT_DIR/.routing-assignments.XXXXXX") || exit 1
    trap 'rm -f "$target"' EXIT

    printf '%s\n%s\n%s\n%s\n' "$3" "$4" "$5" "$PAUSED" |
        jq -se --arg old "$old_key" --arg new "$new_key" '
            (if .[0].saved then {($old): .[0].assignments, ("asn:" + $old): .[0].asn, ("paused:" + $old): .[0].paused} else {} end) +
            {($new): .[1], ("asn:" + $new): .[2], ("paused:" + $new): .[3]}
        ' > "$target" &&
        mv -f "$target" "$ASSIGNMENT_DIR/routing-assignments.json"
)

# Restore the file as it was before publication, including an absent state
# file on the first apply after upgrading from v1.4.0.
restore_assignments() (
    destination="$ASSIGNMENT_DIR/routing-assignments.json"
    if [ ! -f "$1" ]; then
        rm -f "$destination"
        exit
    fi

    target=$(mktemp "$ASSIGNMENT_DIR/.routing-assignments.XXXXXX") || exit 1
    trap 'rm -f "$target"' EXIT
    cp -p "$1" "$target" && mv -f "$target" "$destination"
)
