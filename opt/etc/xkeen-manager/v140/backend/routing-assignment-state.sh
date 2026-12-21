# The state is indexed by the normalized 05_routing.json. Prepare it before
# publishing a new routing file, keeping the previous snapshot for rollback.
assignment_key() (
    digest=$(printf '%s\n' "$1" | sha256sum) || exit 1
    printf '%s\n' "${digest%% *}"
)

read_assignments() (
    stored=null
    if [ -e "$ASSIGNMENT_DIR/routing-assignments.json" ]; then
        key=$(assignment_key "$1") || exit 1
        stored=$(jq -ce --arg key "$key" '
            select(type == "object") | {snapshot: .[$key]}
        ' "$ASSIGNMENT_DIR/routing-assignments.json") || exit 1
    fi

    printf '%s\n' "$1" | jq -ce -L "$ASSIGNMENT_DIR" --argjson stored "$stored" '
        include "routing-assignments";
        {
            assignments: ($stored.snapshot // active_assignments),
            saved: ($stored.snapshot != null)
        }
    '
)

write_assignments() (
    old_key=$(assignment_key "$1") || exit 1
    new_key=$(assignment_key "$2") || exit 1
    target=$(mktemp "$ASSIGNMENT_DIR/.routing-assignments.XXXXXX") || exit 1
    trap 'rm -f "$target"' EXIT

    printf '%s\n%s\n' "$3" "$4" |
        jq -se --arg old "$old_key" --arg new "$new_key" '
            {($old): .[0], ($new): .[1]}
        ' > "$target" &&
        mv -f "$target" "$ASSIGNMENT_DIR/routing-assignments.json"
)
