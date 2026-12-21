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

def custom_rules:
    rule("domain"; "xkm-direct-domains"; "direct";
        ($custom.directDomains | map("domain:" + .))) +
    rule("ip"; "xkm-direct-ips"; "direct";
        $custom.directIPs) +
    rule("domain"; "xkm-vpn-domains"; "vless-reality";
        ($custom.vpnDomains | map("domain:" + .))) +
    rule("ip"; "xkm-vpn-ips"; "vless-reality";
        $custom.vpnIPs);

.routing.rules |= (
    custom_rules as $rules |

    if ($rules | length) == 0 then
        .
    else
        if .[0].outboundTag != "vless-reality" or
           (.[0].inboundTag | map(select(. != "monitor-socks")) | sort) !=
           ["force-proxy-redirect", "force-proxy-tproxy"]
        then
            error("Unexpected routing structure")
        else
            .[0:1] +
            [{
                type: "field",
                ruleTag: "xkm-private-guard",
                inboundTag: ["redirect", "tproxy"],
                ip: ["ext:geoip_v2fly.dat:private"],
                outboundTag: "direct"
            }] +
            $rules +
            .[1:]
        end
    end
)
