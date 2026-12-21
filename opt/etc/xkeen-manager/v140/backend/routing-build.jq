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

def selected:
    map(. as $s |
        select($enabled | index($s) != null)
    );

.routing.rules |= [
    .[] |

    if managed("domain") then
        .domain |= selected |
        select(.domain | length > 0)

    elif managed("ip") then
        .ip |= selected |
        select(.ip | length > 0)

    else
        .
    end
]
