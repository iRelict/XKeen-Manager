def vpn_refs:
    [.routing.rules[] |
     select(.outboundTag == "vless-reality") |
     ((.domain // []) + (.ip // []))[] |
     select(startswith("ext:"))];

def foreign_refs($action):
    [.routing.rules[] |
     select(.ruleTag == ("xkm-category-" + $action + "-domain") or
            .ruleTag == ("xkm-category-" + $action + "-ip")) |
     ((.domain // []) + (.ip // []))[]];

def active_assignments:
    {vpn: vpn_refs, direct: foreign_refs("direct"), block: foreign_refs("block")};

def assignment_refs:
    .vpn + .direct + .block;

def validate_assignments($allowed):
    if type != "object" or
       (keys != ["block", "direct", "vpn"]) or
       (all(.[]; type == "array") | not)
    then error("Invalid category assignments")
    else
        (assignment_refs) as $refs |
        if ($refs | length) != ($refs | unique | length) or
           (all($refs[]; . as $ref |
               type == "string" and ($allowed | index($ref)) != null) | not)
        then error("Invalid category assignments")
        else map_values(sort)
        end
    end;
