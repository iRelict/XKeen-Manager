def ad_default_codes: ["category-ads", "category-ads-all"];

def protected_ad_category:
    type == "string" and
    (split(":") | length == 3 and .[0] == "ext" and
        (.[1] == "geosite_v2fly.dat" or .[1] == "geosite_xkm_v2fly-geosite.dat") and
        (.[2] as $code | ad_default_codes | index($code) != null));

def add_ad_defaults($file; $base):
    [$base.routing.rules[] | .domain[]?] as $base_refs |
    reduce ad_default_codes[] as $code (.;
        if any((.[].ref, $base_refs[]); protected_ad_category and (split(":")[2] == $code))
        then .
        else . + [{ref:("ext:" + $file + ":" + $code),kind:"domain",name:$code,description:""}]
        end);
