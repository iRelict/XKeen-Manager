def values($tag; $key):
    [.routing.rules[] |
     select(.ruleTag == $tag) |
     .[$key][]];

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
}
