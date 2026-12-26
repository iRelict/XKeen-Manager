# Keep in sync with routing-assignments.jq. Nested includes fail on Entware jq 1.8.2.
def ad_core_codes: ["category-ads", "category-ads-all"];

def ad_category_codes:
    ad_core_codes + ["category-ads-and-telemetry", "category-ads-ir"];

def loyal_geosite($file):
    $file == "geosite_xkm_loyalsoldier-geosite.dat" or $file == "geosite_loyalsoldier.dat";

def ad_codes_for($file):
    if loyal_geosite($file) then ["category-ads-all"] else ad_category_codes end;

def protected_ad_category:
    type == "string" and
    (split(":") | length == 3 and .[0] == "ext" and
        (loyal_geosite(.[1]) or .[1] == "geosite_v2fly.dat" or .[1] == "geosite_xkm_v2fly-geosite.dat") and
        .[1] as $file | (.[2] | ascii_downcase as $code | ad_codes_for($file) | index($code) != null));

def add_ad_defaults($file; $base; $available):
    [$base.routing.rules[] | .domain[]?] as $base_refs |
    reduce ad_codes_for($file)[] as $code (.;
        if ($available | index($code) == null) or
           any((.[].ref, $base_refs[]); protected_ad_category and
               (split(":") | loyal_geosite(.[1]) == loyal_geosite($file) and (.[2] | ascii_downcase == $code)))
        then .
        else . + [{ref:("ext:" + $file + ":" + $code),kind:"domain",name:$code,description:""}]
        end);
