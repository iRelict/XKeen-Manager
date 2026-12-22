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

def additions($catalog; $kind):
    [$catalog[] |
        select(.kind == $kind) |
        .ref
    ];

def build_catalog($catalog):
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

if ((additions($catalog; "domain") | length) > 0) and
   ([$base.routing.rules[] | select(managed("domain"))] | length) != 1
then
    error("Unknown domain rule structure")
else
    .
end |

if ((additions($catalog; "ip") | length) > 0) and
   ([$base.routing.rules[] | select(managed("ip"))] | length) != 1
then
    error("Unknown IP rule structure")
else
    .
end |

.routing.rules |= map(
    if managed("domain") then
        .domain += additions($catalog; "domain")
    elif managed("ip") then
        .ip += additions($catalog; "ip")
    else
        .
    end
);

if ($ARGS.named | has("catalogFile")) then
    [$ARGS.named.catalogFile[] | arrays] as $catalogs |
    if ($catalogs | length) == 0 then
        "" | halt_error(44)
    elif ($catalogs | length) != 1 then
        error("Several source catalog arrays")
    else
        $catalogs[0] as $catalog |
        [inputs | build_catalog($catalog)] |
        if length == 1 then {catalog: $catalog, effective: .[0]}
        elif length == 0 then empty
        else "" | halt_error(46)
        end
    end
else
    build_catalog($ARGS.named.catalog)
end
