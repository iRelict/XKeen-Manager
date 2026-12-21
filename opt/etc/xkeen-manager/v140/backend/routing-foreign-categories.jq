def ordinary: ["redirect", "tproxy"];

def system_ip($name):
    .outboundTag == "direct" and
    (.ruleTag // "") == "" and
    .ip == [("ext:geoip_v2fly.dat:" + $name)];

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

if ($assignments.direct | length) + ($assignments.block | length) == 0 then .
elif any(($assignments.direct + $assignments.block)[];
    . as $ref | (($known.domain | index($ref) != null) ==
                 ($known.ip | index($ref) != null)))
then error("Ambiguous category type")
else
    .routing.rules |= (
        [to_entries[] | select(.value | system_ip("ru")) | .key] as $anchors |
        if ($anchors | length) != 1 then error("Unexpected foreign routing structure")
        else
            $anchors[0] as $index |
            if (any(.[:$index][]; system_ip("private")) | not) or
               any(.[$index:][]; (.ruleTag // "") | startswith("xkm-"))
            then error("Unexpected foreign routing priorities")
            else
                .[:$index] +
                category_rules("block"; "xkm-category-block"; $assignments.block) +
                category_rules("direct"; "direct"; $assignments.direct) +
                .[$index:]
            end
        end
    )
end
