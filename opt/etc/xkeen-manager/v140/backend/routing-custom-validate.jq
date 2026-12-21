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

{
    vpnDomains: (.vpnDomains | domains),
    directDomains: (.directDomains | domains),
    vpnIPs: (.vpnIPs | ips),
    directIPs: (.directIPs | ips)
}
