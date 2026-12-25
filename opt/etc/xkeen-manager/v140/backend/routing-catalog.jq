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

# Empty slots exist only in the first-run template. Materialize a managed
# rule on the first addition, and never emit an unconditional proxy rule.
def empty_slot($key):
    . == {type:"field",inboundTag:["redirect","tproxy"],ruleTag:("template-empty-" + $key),
          outboundTag:"vless-reality",($key):[]};

# The initial 1.6.18 wizard put both empty slots before the private
# exception. Recognize only those six original rules. Normalize the effective
# template in memory, without modifying saved or live routing files.
if .routing.rules == [
    {"type":"field","inboundTag":["force-proxy-redirect","force-proxy-tproxy"],"outboundTag":"vless-reality"},
    {"type":"field","inboundTag":["redirect","tproxy"],"ruleTag":"template-empty-domain","outboundTag":"vless-reality","domain":[]},
    {"type":"field","inboundTag":["redirect","tproxy"],"ruleTag":"template-empty-ip","outboundTag":"vless-reality","ip":[]},
    {"type":"field","inboundTag":["redirect","tproxy"],"ip":["ext:geoip_v2fly.dat:private"],"outboundTag":"direct"},
    {"type":"field","inboundTag":["redirect","tproxy"],"ip":["ext:geoip_v2fly.dat:ru"],"outboundTag":"direct"},
    {"type":"field","inboundTag":["redirect","tproxy"],"outboundTag":"direct"}
] then
    .routing.rules |= [.[0], .[3], .[1], .[2], .[4], .[5]]
else . end |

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
   ([$base.routing.rules[] | select(managed("domain") or empty_slot("domain"))] | length) != 1
then
    error("Unknown domain rule structure")
else
    .
end |

if ((additions("ip") | length) > 0) and
   ([$base.routing.rules[] | select(managed("ip") or empty_slot("ip"))] | length) != 1
then
    error("Unknown IP rule structure")
else
    .
end |

.routing.rules |= map(
    if empty_slot("domain") then
        select(additions("domain") | length > 0) | del(.ruleTag) | .domain = additions("domain")
    elif empty_slot("ip") then
        select(additions("ip") | length > 0) | del(.ruleTag) | .ip = additions("ip")
    elif managed("domain") then
        .domain += additions("domain")
    elif managed("ip") then
        .ip += additions("ip")
    else
        .
    end
)
