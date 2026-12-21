def selected:
    map(. as $s |
        select(
            ($s | startswith("ext:") | not) or
            ($enabled | index($s) != null)
        )
    );

.routing.rules |= [
    .[] |
    if .outboundTag == "vless-reality" and has("domain") then
        .domain |= selected |
        select(.domain | length > 0)
    elif .outboundTag == "vless-reality" and has("ip") then
        .ip |= selected |
        select(.ip | length > 0)
    else
        .
    end
]
