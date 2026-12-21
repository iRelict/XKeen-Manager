.routing.rules | to_entries as $rules |

[$rules[] |
 select(
     (.value | del(.type) | keys) == ["inboundTag","outboundTag"] and (.value.type // "field") == "field" and
     (.value.inboundTag | sort) == ["redirect","tproxy"]
 )] as $fallback |

[$rules[] |
 select(.value.ruleTag == "custom-asn-vpn")] as $asn |

if ($fallback | length) != 1 or ($asn | length) > 1 then
    error("Unknown routing structure")
else
    {
        mode: (
            if $fallback[0].value.outboundTag == "direct" then
                "selective"
            elif $fallback[0].value.outboundTag == "vless-reality" then
                "foreign"
            else
                error("Unknown routing mode")
            end
        ),
        asnEnabled: (($asn | length) == 1 and $asn[0].key < $fallback[0].key)
    }
end
