def vpn_refs:
    [.routing.rules[] |
     select(.outboundTag == "vless-reality") |
     ((.domain // []) + (.ip // []))[] |
     select(startswith("ext:"))];

def vpn_domain_refs:
    [.routing.rules[] |
     select(.outboundTag == "vless-reality") |
     .domain[]? | select(startswith("ext:"))];

def ad_category_codes:
    ["category-ads", "category-ads-all", "category-ads-and-telemetry", "category-ads-ir"];

def ad_candidates:
    map(select(
        split(":") |
        length == 3 and
        (.[0] | ascii_downcase) == "ext" and
        .[1] != "" and
        (.[2] | ascii_downcase as $code | ad_category_codes | index($code) != null)
    )) | unique;

def category_refs($action):
    [.routing.rules[] |
     select(.ruleTag == ("xkm-category-" + $action + "-domain") or
            .ruleTag == ("xkm-category-" + $action + "-ip")) |
     ((.domain // []) + (.ip // []))[]];

def active_assignments:
    category_refs("ads") as $ads |
    {vpn: vpn_refs, direct: category_refs("direct"), block: category_refs("block")} +
    (if ($ads | length) == 0 then {} else {ads: $ads} end);

def explicit_assignment_refs:
    .vpn + .direct + .block;

def assignment_refs:
    explicit_assignment_refs + (.ads // []);

def effective_ads:
    (.ads // []) - explicit_assignment_refs;

def category_effects:
    {direct, block, ads: effective_ads} | map_values(sort);

def allowed_refs($allowed):
    all(.[]; . as $ref |
        type == "string" and ($allowed | index($ref)) != null);

def validate_assignments($allowed; $ad_allowed):
    if type != "object" or
       (del(.ads) | keys) != ["block", "direct", "vpn"] or
       (all(.[]; type == "array") | not)
    then error("Invalid category assignments")
    else
        explicit_assignment_refs as $refs |
        (.ads // []) as $ads |
        if ($refs | length) != ($refs | unique | length) or
           ($refs | allowed_refs($allowed) | not) or
           ($ads | length) > (ad_category_codes | length) or
           ($ads | unique | length) != ($ads | length) or
           ($ads | allowed_refs($ad_allowed) | not)
        then error("Invalid category assignments")
        else
            (if ($ads | length) == 0 then del(.ads) else . end) | map_values(sort)
        end
    end;
