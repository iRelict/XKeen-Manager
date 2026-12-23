def empty_asn: {enabled:false, entries:[]};

def asn_prefix:
    type == "string" and length <= 64 and
    (split("/") |
        length == 2 and
        (.[0] | (contains(".") or contains(":")) and
            all(explode[]; (. >= 48 and . <= 57) or
                (. >= 65 and . <= 70) or (. >= 97 and . <= 102) or . == 46 or . == 58)) and
        (.[1] | length >= 1 and length <= 3 and all(explode[]; . >= 48 and . <= 57)) and
        ((.[1] | tonumber) as $bits | $bits > 0 and
            $bits <= (if .[0] | contains(":") then 128 else 32 end)));

def asn_number:
    type == "number" and . == floor and . >= 1 and . <= 4294967294;

def asn_action:
    . == "vpn" or . == "direct" or . == "block";

def asn_outbound:
    if . == "block" then "xkm-category-block"
    elif . == "direct" then "direct" else "vless-reality" end;

def validate_asn:
    if type == "object" and (.enabled | type == "boolean") and
       ((.legacyAction // "vpn") | asn_action) and
       (.entries | type == "array" and length <= 16 and
        all(.[]; type == "object" and (.number | asn_number) and
            (.enabled | type == "boolean") and
            (.action | asn_action) and
            (.prefixes | type == "array" and length > 0 and length <= 2500 and all(.[]; asn_prefix))) and
        (map(.number) | length == (unique | length)) and
        (map(.prefixes | length) | add // 0) <= 3000 and (tojson | length) <= 90000)
    then {enabled: (.enabled and (.entries | length > 0)),
          entries: [.entries[] | {number, enabled, action, prefixes: (.prefixes | unique)}] | sort_by(.number)} +
         (if (.legacyAction // "vpn") == "vpn" then {} else {legacyAction} end)
    else error("Invalid ASN settings")
    end;

def ordinary: ["redirect","tproxy"];

def legacy_asn_action($asn; $options):
    ($asn.legacyAction // "vpn") as $action |
    if $action == "vpn" or ($options.asnEnabled | not) then . else
        .routing.rules |= (
            (map(.ruleTag == "custom-asn-vpn") | index(true)) as $index |
            if $index == null or ((.[$index].inboundTag // []) | sort) != ordinary
            then error("Unexpected legacy ASN rule")
            else
                (.[$index].outboundTag = ($action | asn_outbound)) |
                if any(.[:$index][]; .ruleTag == "xkm-private-guard" or
                      (.outboundTag == "direct" and .ip == ["ext:geoip_v2fly.dat:private"] and
                        ((.inboundTag // []) | sort | . == [] or . == ordinary)))
                then .
                else
                    # Preserve local traffic when older rules put the ASN list first.
                    .[:$index] + [{type:"field", ruleTag:"xkm-legacy-asn-private",
                        inboundTag:ordinary, ip:["ext:geoip_v2fly.dat:private"], outboundTag:"direct"}] +
                    .[$index:]
                end
            end
        )
    end;

def asn_rules($asn):
    if ($asn.enabled | not) then . else
        [$asn.entries[] | select(.enabled)] as $entries |
        if ($entries | length) == 0 then . else
            .routing.rules |= (
                # Protect local traffic and preserve existing explicit overrides.
                [to_entries[] | select(
                    .value.ruleTag == "xkm-private-guard" or
                    (.value.outboundTag == "direct" and .value.ip == ["ext:geoip_v2fly.dat:private"] and
                     ((.value.inboundTag // []) | sort | . == [] or . == ordinary))
                ) | .key] as $private |
                [to_entries[] | select(
                    (.value.ruleTag // "" | startswith("xkm-"))
                ) | .key] as $managed |
                [to_entries[] | select(
                    (.value | del(.type) | keys) == ["inboundTag","outboundTag"] and
                    (.value.inboundTag | sort) == ordinary
                ) | .key] as $fallback |
                if ($private | length) == 0 or ($fallback | length) != 1 then
                    error("Unexpected ASN routing structure")
                else
                    ($private[0] + 1) as $protected |
                    ([$protected, (($managed | max // -1) + 1)] | max) as $index |
                    if $index > $fallback[0] then error("Unexpected ASN routing priorities") else
                        .[:$index] +
                        [$entries | sort_by(if .action == "block" then 0 elif .action == "direct" then 1 else 2 end)[] |
                            {type:"field", ruleTag: ("xkm-asn-" + (.number | tostring)),
                             inboundTag: ordinary, ip:.prefixes,
                             outboundTag: (.action | asn_outbound)}] +
                        .[$index:]
                    end
                end
            )
        end
    end;
