def fallback:
    ((del(.type) | keys) == ["inboundTag","outboundTag"]) and
    (.type // "field") == "field" and
    ((.inboundTag | sort) == ["redirect","tproxy"]);

def private_rule:
    (((del(.type) | keys) == ["ip","outboundTag"]) or
     (((del(.type) | keys) == ["inboundTag","ip","outboundTag"]) and
      ((.inboundTag | sort) == ["redirect","tproxy"]))) and
    .outboundTag == "direct" and
    .ip == ["ext:geoip_v2fly.dat:private"];

def ru_rule:
    (((del(.type) | keys) == ["ip","outboundTag"]) or
     (((del(.type) | keys) == ["inboundTag","ip","outboundTag"]) and
      ((.inboundTag | sort) == ["redirect","tproxy"]))) and
    .outboundTag == "direct" and
    .ip == ["ext:geoip_v2fly.dat:ru"];

def asn_rule:
    .ruleTag == "custom-asn-vpn";

def custom_rule:
    (.ruleTag // "") | startswith("xkm-");

.routing.rules |= (
    (map(.ruleTag == "xkm-private-guard") | index(true)) as $guard_index |
    if ([.[] | select(fallback)] | length) != 1 or
       ([.[] | select(asn_rule)] | length) > 1 or
       ([.[] | select(private_rule)] | length) != 1 or
       ([.[] | select(ru_rule)] | length) != 1 or
       ($guard_index != null and any(.[:$guard_index][]; fallback))
    then
        error("Unexpected routing structure")
    elif $options.asnEnabled and
         ([.[] | select(asn_rule)] | length) == 0
    then
        error("ASN is not configured")
    else
        (
            if $options.mode == "foreign" then
                . as $original |
                [$original[] | select(private_rule)] as $private |
                [$original[] | select(ru_rule)] as $ru |
                [$original[] |
                    select((private_rule or ru_rule) | not)] as $rest |
                (
                    [$rest[0]] +
                    [$rest[1:][] | select(custom_rule)] +
                    $private +
                    $ru +
                    [$rest[1:][] | select(custom_rule | not)]
                )
            else .
            end
        ) |
        map(
            if fallback then
                .outboundTag = (
                    if $options.mode == "foreign"
                    then "vless-reality"
                    else "direct"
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
