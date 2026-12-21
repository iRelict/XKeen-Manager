def managed($key):
    .outboundTag == "vless-reality" and
    (.ruleTag // "") == "" and

    ((.[$key] // []) |
        length > 0 and
        all(.[]; type == "string" and startswith("ext:"))
    ) and

    (if $key == "domain"
        then ((.ip // []) | length == 0)
        else ((.domain // []) | length == 0)
     end) and

    (keys | all(.[];
        . == "type" or
        . == "inboundTag" or
        . == "outboundTag" or
        . == "domain" or
        . == "ip" or
        . == "ruleTag"
    ));

def additions($kind):
    [$catalog[] |
        select(.kind == $kind) |
        .ref
    ];

. as $base |

if ($catalog | type) != "array" then
    error("Invalid source catalog")
else
    .
end |

if any($catalog[];
    (.kind != "domain" and .kind != "ip") or
    ((.ref | type) != "string") or
    ((.ref | startswith("ext:")) | not)
) then
    error("Invalid source entry")
else
    .
end |

[$catalog[].ref] as $refs |

if ($refs | length) != ($refs | unique | length) then
    error("Duplicate source")
else
    .
end |

[
    .routing.rules[] |
    ((.domain // []) + (.ip // []))[] |
    select(startswith("ext:"))
] as $existing |

if any($refs[];
    . as $ref |
    ($existing | index($ref)) != null
) then
    error("Source already registered")
else
    .
end |

if ((additions("domain") | length) > 0) and
   ([$base.routing.rules[] | select(managed("domain"))] | length) != 1
then
    error("Unknown domain rule structure")
else
    .
end |

if ((additions("ip") | length) > 0) and
   ([$base.routing.rules[] | select(managed("ip"))] | length) != 1
then
    error("Unknown IP rule structure")
else
    .
end |

.routing.rules |= map(
    if managed("domain") then
        .domain += additions("domain")
    elif managed("ip") then
        .ip += additions("ip")
    else
        .
    end
)
