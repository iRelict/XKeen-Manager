def values($tag; $key):
    [.routing.rules[] |
     select(.ruleTag == $tag) |
     .[$key][]];

def read_custom:
{
    vpnDomains: (
        values("xkm-vpn-domains"; "domain") |
        map(ltrimstr("domain:"))
    ),
    directDomains: (
        values("xkm-direct-domains"; "domain") |
        map(ltrimstr("domain:"))
    ),
    vpnIPs: values("xkm-vpn-ips"; "ip"),
    directIPs: values("xkm-direct-ips"; "ip")
} +
(values("xkm-block-domains"; "domain") | map(ltrimstr("domain:")) |
    if length > 0 then {blockDomains: .} else {} end) +
(values("xkm-block-ips"; "ip") |
    if length > 0 then {blockIPs: .} else {} end);
