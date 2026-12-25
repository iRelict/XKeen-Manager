# Read a single URI from stdin with jq -Rse. Never put VPN credentials in argv.
# Some embedded builds of jq have no regex engine. Use only string operations.
def unescape:
    split("%") |
    .[0] + ([.[1:][] |
        . as $part |
        ($part[:2] | ascii_downcase | explode |
            map(if .>=48 and .<=57 then .-48 elif .>=97 and .<=102 then .-87 else -1 end)) as $hex |
        if ($hex|length)!=2 or any($hex[]; .<0) then error({hint:"После % нужны две шестнадцатеричные цифры."}) end |
        ($hex[0]*16+$hex[1]) as $n |
        if $n<32 or $n>=127 then error({hint:"Недопустимый код символа в параметре ссылки. Проверьте кодирование %."}) end |
        ([$n]|implode) + $part[2:]] | join(""));
def decode: if contains("%") then unescape else . end;
def query:
    reduce (split("&")[] | select(length>0)) as $p ({};
        ($p|index("=")) as $idx |
        if ($idx // 0)==0 then error({hint:"У параметра отсутствует имя или знак =."}) end |
        ($p[:$idx]|decode) as $key |
        if has($key) then error({hint:"Один параметр указан дважды. Скопируйте одну ссылку."})
        else .[$key]=($p[$idx+1:]|decode) end);
def check($ok; $message): if $ok then . else error({hint:$message}) end;
def stream($q; $host):
    {network:"raw",security:$q.security} +
    if $q.security=="reality" then
        {realitySettings:{serverName:$q.sni,publicKey:$q.pbk,
            fingerprint:($q.fp // "chrome"),shortId:($q.sid // ""),spiderX:($q.spx // "/")}}
    elif $q.security=="tls" then
        {tlsSettings:({serverName:($q.sni // $host),fingerprint:($q.fp // "chrome")} +
            (if ($q.alpn // "")!="" then {alpn:($q.alpn|split(","))} else {} end))}
    else error({hint:"Нужен параметр security=reality или security=tls."}) end;

def whitespace: .==32 or (.>=9 and .<=13) or .==65279 or .==160;
def trim: explode | [to_entries[] | select(.value|whitespace|not) | .key] as $idx | if ($idx|length)==0 then "" else .[$idx[0]:$idx[-1]+1]|implode end;
def parse:
trim |
check(startswith("vless://"); "Ожидается одна ссылка vless://. Проверьте начало строки. Ссылку подписки https:// здесь использовать нельзя.") |
check(contains("\r") or contains("\n") | not; "Вставьте одну ссылку в одну строку.") |
split("#")[0] |
check(contains("&amp;")|not; "В ссылке есть &amp; вместо &. Скопируйте исходную ссылку.") |
check(all(explode[]; (whitespace or .<32 or .==127)|not); "В адресе или параметрах есть пробел или перенос строки.") |
ltrimstr("vless://") |
index("?") as $i |
check($i!=null; "После адреса и порта нужны ? и параметры подключения.") |
(.[:$i]|split("@")) as $parts |
check(($parts|length)==2 and ($parts[0]|length)>0; "Проверьте идентификатор и знак @ перед сервером.") |
($parts[1]|rindex(":")) as $j |
check($j!=null; "Укажите порт VPN после адреса сервера.") |
{id:$parts[0],host:$parts[1][:$j],port:$parts[1][$j+1:],query:.[$i+1:]} as $u |
check(($u.host|length)>0 and ($u.host|contains("/")|not) and
      (($u.host|contains(":")|not) or ($u.host|startswith("[") and endswith("]"))); "Проверьте адрес сервера. Для IPv6 нужны квадратные скобки.") |
check(($u.port|length>0 and length<=5 and all(explode[]; .>=48 and .<=57)); "Порт VPN должен быть целым числом от 1 до 65535.") |
check(($u.port|tonumber|.>0 and .<=65535); "Порт VPN должен быть от 1 до 65535.") |
($u.query|query) as $q |
check(($q.type // "tcp") | IN("raw","tcp"); "Транспорт type не поддерживается. Для первого VPN выберите TCP или RAW.") |
check(($q.headerType // "none") | IN("","none"); "Нужен headerType=none.") |
check(($q.encryption // "none")=="none"; "Поддерживается только encryption=none.") |
check(($q.security // "") | IN("tls","reality"); "Нужен параметр security=reality или security=tls.") |
check($q.security!="reality" or ($q.pbk // "")!=""; "REALITY: отсутствует публичный ключ pbk.") |
check($q.security!="reality" or ($q.sni // "")!=""; "REALITY: отсутствует имя сервера sni.") |
($u.host | ltrimstr("[") | rtrimstr("]")) as $host |
{name:"VPN-1",mode:"foreign",config:{outbounds:[
    {tag:"direct",protocol:"freedom"},
    {tag:"vless-reality",protocol:"vless",
     settings:{address:$host,port:($u.port|tonumber),id:($u.id|decode),encryption:"none",flow:($q.flow // "")},
     streamSettings:stream($q;$host)}
]}};
# Only these fixed diagnostics may leave the parser. Built-in errors may include input.
try (parse // error({hint:"Ссылка неполная. Проверьте адрес и параметры."})) catch (
    if type=="object" and has("hint") then .hint
    else "Ошибка разбора VLESS. Проверьте формат ссылки и версию jq." end |
    .+"\n" | halt_error(3)
)
