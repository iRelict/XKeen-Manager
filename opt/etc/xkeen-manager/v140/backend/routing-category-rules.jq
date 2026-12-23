include "routing-assignments";

def ordinary: ["redirect", "tproxy"];

def system_ip($name):
    .outboundTag == "direct" and
    (.ruleTag // "") == "" and
    .ip == [("ext:geoip_v2fly.dat:" + $name)];

def ordinary_private:
    .outboundTag == "direct" and
    .ip == ["ext:geoip_v2fly.dat:private"] and
    (.type // "field") == "field" and
    ((keys - ["type", "ruleTag", "inboundTag", "outboundTag", "ip"]) | length == 0) and
    ((.inboundTag // []) | sort | . == [] or . == ordinary);

def ordinary_fallback:
    ((del(.type) | keys) == ["inboundTag", "outboundTag"]) and
    ((.inboundTag | sort) == ordinary);

def selective_vpn:
    .outboundTag == "vless-reality" and
    ((.inboundTag // []) | length == 0 or any(.[]; . == "redirect" or . == "tproxy")) and
    (
        .ruleTag == "custom-asn-vpn" or
        (
            (.ruleTag // "") == "" and
            ((keys - ["type", "ruleTag", "inboundTag", "outboundTag", "ip", "domain"]) | length == 0) and
            (((.domain // []) | length > 0) != ((.ip // []) | length > 0)) and
            all(((.domain // []) + (.ip // []))[]; type == "string" and startswith("ext:"))
        )
    );

def scoped_rule($kind; $action; $out; $refs):
    if ($refs | length) == 0 then []
    else [{
        type: "field",
        ruleTag: ("xkm-category-" + $action + "-" + $kind),
        inboundTag: ordinary,
        outboundTag: $out,
        ($kind): $refs
    }]
    end;

def category_rules($action; $out; $refs):
    [("domain", "ip") as $kind |
     scoped_rule($kind; $action; $out;
         [$refs[] | . as $ref | select($known[$kind] | index($ref) != null)])[]];

($assignments | effective_ads) as $ads |
if ($assignments.direct + $assignments.block + $ads | length) == 0 then .
elif any(($assignments.direct + $assignments.block)[];
    . as $ref | (($known.domain | index($ref) != null) ==
                 ($known.ip | index($ref) != null)))
then error("Ambiguous category type")
else
    .routing.rules |= (
        [to_entries[] | select(.value | system_ip("ru")) | .key] as $anchors |
        if ($anchors | length) != 1 then error("Unexpected category routing structure")
        else
            # In selective, a VPN rule may already precede ru. Insert before
            # the first competing rule, without moving any existing rule.
            (if $options.mode == "selective" then
                ($anchors + [to_entries[] |
                  select(.value | selective_vpn or ordinary_fallback) | .key] | min)
             else $anchors[0]
             end) as $index |
            if any(.[$index:][]; (.ruleTag // "") | startswith("xkm-"))
            then error("Unexpected category routing priorities")
            else
                (if any(.[:$index][]; ordinary_private and
                    ((.ruleTag // "") == "" or .ruleTag == "xkm-private-guard")) then []
                 # Older templates can run ASN before private. Keep the original
                 # private rule and guard the ordinary inbounds before ASN.
                 elif $options.mode == "selective" and .[$index].ruleTag == "custom-asn-vpn" then
                    [.[$index:][] | select(system_ip("private") and ordinary_private)] |
                    if length == 1 then
                        map(. + {type: "field", ruleTag: "xkm-private-guard", inboundTag: ordinary})
                    else error("Unexpected category routing priorities")
                    end
                 else error("Unexpected category routing priorities")
                 end) as $guard |
                .[:$index] + $guard +
                category_rules("block"; "xkm-category-block"; $assignments.block) +
                category_rules("direct"; "direct"; $assignments.direct) +
                scoped_rule("domain"; "ads"; "xkm-category-block"; $ads) +
                .[$index:]
            end
        end
    )
end
