# A single VLESS or Hysteria 2 exit. Never accept user-supplied route, DNS, log, listener or
# direct-chain settings. The importer already handles VLESS URIs in the browser.
def valid_name: type=="string" and length>=1 and length<=48 and
    all(explode[]; (.>=65 and .<=90) or (.>=97 and .<=122) or (.>=48 and .<=57) or .==45 or .==95) and
    (startswith("before_")|not);
def server: type=="string" and length>0 and length<=253 and all(explode[]; .>32 and (.<127 or .>160) and .!=65279);
def user: (.id | server) and ((.encryption // "none")=="none");
def endpoint: (.address|server) and (.port|type=="number" and floor==. and .>=1 and .<=65535);
def settings:
    if has("vnext") then
        (.vnext|type=="array" and length==1 and
            (.[0]|endpoint and (.users|type=="array" and length==1 and (.[0]|user))))
    else endpoint and user end;
def transport:
    ((.network // "tcp") | IN("raw","tcp")) and
    .sockopt.dialerProxy==null and
    (if .security=="reality" then
        (.realitySettings | (.serverName|server) and ((.publicKey // .password)|server))
     elif .security=="tls" then
        .tlsSettings.allowInsecure!=true and .tlsSettings.certificates==null
     else false end);
# Return fixed status codes only. jq diagnostics can contain the submitted link.
def require($ok; $code): if $ok then . else "" | halt_error($code) end;
require(length==1; 10) | .[0] |
require(.name | valid_name; 11) |
require(.mode | IN("selective","foreign"); 12) |
.config.outbounds |
require(type=="array" and length==2 and
       ([.[] | select(.protocol=="freedom" and .tag=="direct")]|length==1); 13) |
[.[]|select(.tag=="vless-reality" and (.protocol | IN("vless","hysteria")))] |
require(length==1; 13) | .[0] |
require(.proxySettings==null and .streamSettings.sockopt.dialerProxy==null; 14) |
if .protocol=="hysteria" then
    require(.settings | endpoint and .version==2; 15) |
    require(.streamSettings | .network=="hysteria" and .security=="tls" and
        .hysteriaSettings.version==2 and (.hysteriaSettings.auth // "" | type=="string") and
        .tlsSettings.certificates==null and (.tlsSettings.allowInsecure//false)==false; 20)
else
require(.settings | settings; 15) |
require((.streamSettings.network // "tcp") | IN("raw","tcp"); 16) |
require(.streamSettings.security | IN("reality","tls"); 17) |
require(.streamSettings.security!="reality" or (.streamSettings.realitySettings.serverName|server); 18) |
require(.streamSettings.security!="reality" or
    ((.streamSettings.realitySettings.publicKey // .streamSettings.realitySettings.password)|server); 19) |
require(.streamSettings|transport; 20) end |
{outbounds:[{tag:"direct",protocol:"freedom"}, {tag,protocol,settings,streamSettings}]}
