def rule($key; $tag; $out; $values):
    if ($values | length) > 0 then
        [{
            type: "field",
            ruleTag: $tag,
            inboundTag: ["redirect", "tproxy"],
            outboundTag: $out,
            ($key): $values
        }]
    else
        []
    end;

def custom_rules($custom):
    rule("domain"; "xkm-direct-domains"; "direct";
        ($custom.directDomains | map("domain:" + .))) +
    rule("ip"; "xkm-direct-ips"; "direct";
        $custom.directIPs) +
    rule("domain"; "xkm-block-domains"; "xkm-category-block";
        (($custom.blockDomains // []) | map("domain:" + .))) +
    rule("ip"; "xkm-block-ips"; "xkm-category-block";
        ($custom.blockIPs // [])) +
    rule("domain"; "xkm-vpn-domains"; "vless-reality";
        ($custom.vpnDomains | map("domain:" + .))) +
    rule("ip"; "xkm-vpn-ips"; "vless-reality";
        $custom.vpnIPs);

($custom | if type == "array" then .[0] else . end) as $settings |
.routing.rules |= (
    custom_rules($settings) as $rules |

    if ($rules | length) == 0 then
        .
    else
        [to_entries[] |
         select(.value.outboundTag == "vless-reality") |
         select(.value.inboundTag | arrays |
             sort |
             . == ["force-proxy-redirect", "force-proxy-tproxy"] or
             . == ["force-proxy-redirect", "force-proxy-tproxy", "monitor-socks"]) |
         (.key + 1)] as $insertion_points |
        if ($insertion_points | length) != 1 then
            error("Unexpected routing structure")
        else
            $insertion_points[0] as $insert_at |
            .[:$insert_at] +
            [{
                type: "field",
                ruleTag: "xkm-private-guard",
                inboundTag: ["redirect", "tproxy"],
                ip: ["ext:geoip_v2fly.dat:private"],
                outboundTag: "direct"
            }] +
            $rules +
            .[$insert_at:]
        end
    end
)
