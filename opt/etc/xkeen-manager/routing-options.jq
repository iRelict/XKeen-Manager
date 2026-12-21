def fallback:
    ((del(.type) | keys) == ["inboundTag","outboundTag"]) and
    (.type // "field") == "field" and
    ((.inboundTag | sort) == ["redirect","tproxy"]);

def asn_rule:
    .ruleTag == "custom-asn-vpn";

.routing.rules |= (
    if ([.[] | select(fallback)] | length) != 1 or
       ([.[] | select(asn_rule)] | length) > 1
    then
        error("Unexpected routing structure")
    elif $options.asnEnabled and
         ([.[] | select(asn_rule)] | length) == 0
    then
        error("ASN is not configured")
    else
        map(
            if fallback then
                .outboundTag = (
                    if $options.mode == "foreign" then
                        "vless-reality"
                    else
                        "direct"
                    end
                )
            else .
            end
        ) |
        if $options.asnEnabled then .
        else
            [.[] | select(asn_rule | not)] +
            [.[] | select(asn_rule)]
        end
    end
)
