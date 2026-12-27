def alnum:
    (. >= 48 and . <= 57) or
    (. >= 65 and . <= 90) or
    (. >= 97 and . <= 122);

def digit:
    . >= 48 and . <= 57;

def hexchar:
    digit or
    (. >= 65 and . <= 70) or
    (. >= 97 and . <= 102);

def label_ok:
    length >= 1 and length <= 63 and
    (startswith("-") | not) and
    (endswith("-") | not) and
    all(explode[]; alnum or . == 45);

def domain_ok:
    if type != "string" then false
    else
        length <= 253 and
        (split(".") |
            length >= 2 and
            all(.[]; label_ok))
    end;

def prefix_ok($max):
    length >= 1 and length <= 3 and
    all(explode[]; digit) and
    (tonumber <= $max);

def ip_ok:
    if type != "string" then false
    else
        length <= 64 and
        (split("/") |
            length <= 2 and
            (.[0] |
                length > 0 and
                (contains(".") or contains(":")) and
                all(explode[]; hexchar or . == 46 or . == 58)) and
            (if length == 2 then
                if (.[0] | contains(":")) then
                    (.[1] | prefix_ok(128))
                else
                    (.[1] | prefix_ok(32))
                end
             else true
             end))
    end;

def domains:
    if type == "array" and length <= 200 and all(.[]; domain_ok)
    then map(ascii_downcase) | unique
    else error("Invalid domain list")
    end;

def ips:
    if type == "array" and length <= 200 and all(.[]; ip_ok)
    then map(ascii_downcase) | unique
    else error("Invalid IP list")
    end;

def ipv4_octets:
    split(".") |
    if length == 4 and all(.[]; length >= 1 and length <= 3 and (. == "0" or (startswith("0")|not)) and all(explode[]; digit) and tonumber <= 255)
    then map(tonumber)
    else error("Invalid IPv4 address")
    end;

def hextets:
    if . == "" then []
    else split(":") | map(
        if length >= 1 and length <= 4 and all(explode[]; digit or (. >= 97 and . <= 102)) then
            reduce explode[] as $c (0; . * 16 + (if $c <= 57 then $c - 48 else $c - 87 end))
        else error("Invalid IPv6 group")
        end)
    end;

def ipv6_hextets:
    split("::") |
    if length == 2 then
        (.[0] | hextets) as $left | (.[1] | hextets) as $right |
        (8 - ($left | length) - ($right | length)) as $zeros |
        if $zeros > 0 then $left + [range($zeros) | 0] + $right
        else error("Invalid IPv6 compression") end
    elif length == 1 then
        .[0] | hextets | if length == 8 then . else error("Invalid IPv6 address") end
    else error("Invalid IPv6 compression")
    end;

def ipv6_address:
    if contains(".") then
        rindex(":") as $i |
        (.[$i + 1:] | ipv4_octets) as $v4 |
        ((.[:$i + 1] + "0:0") | ipv6_hextets | .[:6]) +
        [$v4[0] * 256 + $v4[1], $v4[2] * 256 + $v4[3]]
    else ipv6_hextets
    end;

# Compare the network, including equivalent IPv6 spellings and host prefixes.
def ip_network_key:
    if ip_ok | not then error("Invalid IP list") else ascii_downcase end |
    split("/") |
    (.[0] | if contains(":") then ipv6_address else ipv4_octets end) as $parts |
    (if ($parts | length) == 8 then 16 else 8 end) as $width |
    (.[1] // (($parts | length) * $width) | tonumber) as $prefix |
    [$width, $prefix, ($parts | to_entries | map(
        ([$width, $prefix - .key * $width] | min | [., 0] | max) as $bits |
        pow(2; $width - $bits) as $size |
        (.value / $size | floor) * $size))];

. as $input |
($input.disabled // [] | if type == "array" and all(.[]; . as $k |
 ["vpnDomains","vpnIPs","blockDomains","blockIPs","directDomains","directIPs"] | index($k)!=null)
 then unique else error("Invalid switches") end) as $off |
{
    vpnDomains: (.vpnDomains | domains),
    directDomains: (.directDomains | domains),
    vpnIPs: (.vpnIPs | ips),
    directIPs: (.directIPs | ips)
} |
(if $input | has("blockDomains") then ($input.blockDomains | domains) else [] end) as $blocked_domains |
(if $input | has("blockIPs") then ($input.blockIPs | ips) else [] end) as $blocked_ips |
if ($blocked_domains | length) == 0 and ($blocked_ips | length) == 0 then .
else
    . as $lists |
    def on($k): if ($off | index($k)) == null then $lists[$k] else [] end;
    (on("directDomains") + on("vpnDomains")) as $routed_domains |
    (if ($blocked_ips | length) > 0 then
        reduce (on("directIPs")[], on("vpnIPs")[] | try (ip_network_key | tojson) catch empty) as $network
            ({}; .[$network] = true)
     else {} end) as $routed_ips |
    if (($off|index("blockDomains"))==null and any($blocked_domains[]; . as $domain | ($routed_domains | index($domain)) != null)) or
       (($off|index("blockIPs"))==null and any($blocked_ips[]; (ip_network_key | tojson) as $network | $routed_ips[$network] == true))
    then error("Conflicting blocked destination")
    else
        (if ($blocked_domains | length) > 0 then . + {blockDomains: $blocked_domains} else . end) |
        (if ($blocked_ips | length) > 0 then . + {blockIPs: $blocked_ips} else . end)
    end
end

| if ($off|length)>0 then .disabled=$off else . end
