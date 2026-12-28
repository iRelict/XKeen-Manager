// Keep the historical routing tag: existing routes, probes and byte counters use it.
function isVpnExit(o) {
    return o?.protocol==='vless'||o?.protocol==='hysteria';
}
function hyError(ru,en){
    return new Error(document.documentElement.lang==='ru'?ru:en);
}
function parseHysteria2(text,profileInput){
    let u,auth,title,address;
    try{
        u=new URL(text);
        auth=decodeURIComponent(u.username+(u.password?':'+u.password:''));
        address=decodeURIComponent(u.hostname).replace(/^\[|\]$/g,'');
        title=decodeURIComponent(u.hash.slice(1))||address;
    }catch{
        throw hyError('Проверьте адрес и порт Hysteria 2. Поддерживается один порт.','Check the Hysteria 2 address and port. Use a single port.');
    }
    const q=u.searchParams,port=Number(u.port||443);
    if(!address||/[\s/@?#\\]/.test(address)||port<1||!['','/'].includes(u.pathname)||/[\r\n]/.test(text))
        throw hyError('Проверьте адрес Hysteria 2.','Check the Hysteria 2 address.');
    const allowed=['sni','alpn','security','insecure','allowInsecure','obfs','obfs-password','pinSHA256'];
    for(const key of q.keys()){
        if(!allowed.includes(key)||q.getAll(key).length!==1)
            throw hyError('Неизвестный или повторяющийся параметр Hysteria 2.','Unknown or duplicate Hysteria 2 parameter.');
    }
    if((q.get('security')||'tls')!=='tls'||['insecure','allowInsecure'].some(k=>!['0','false',''].includes(q.get(k)||'')))
        throw hyError('Для Hysteria 2 нужна проверка TLS. Укажите верный SNI или отпечаток сертификата pinSHA256.','Hysteria 2 requires TLS verification. Supply the correct SNI or certificate pinSHA256.');
    const tlsSettings={alpn:['h3']};
    if(q.get('sni'))tlsSettings.serverName=q.get('sni');
    if(q.get('alpn')&&q.get('alpn')!=='h3')throw hyError('Для Hysteria 2 используйте ALPN h3.','Hysteria 2 requires ALPN h3.');
    if(q.has('pinSHA256')){
        const pin=q.get('pinSHA256').replace(/:/g,'');
        if(!/^[a-f0-9]{64}$/i.test(pin))throw hyError('Неверный отпечаток pinSHA256.','Invalid pinSHA256.');
        tlsSettings.pinnedPeerCertSha256=pin.toLowerCase();
    }
    const streamSettings={network:'hysteria',security:'tls',tlsSettings,hysteriaSettings:{version:2,auth}};
    if(q.get('obfs')||q.has('obfs-password')){
        if(q.get('obfs')!=='salamander'||!q.get('obfs-password'))
            throw hyError('Для обфускации поддерживается Salamander с паролем obfs-password.','Use Salamander with obfs-password.');
        streamSettings.finalmask={udp:[{type:'salamander',settings:{password:q.get('obfs-password')}}]};
    }
    if(profileInput&&!profileInput.value?.trim())profileInput.value=title.slice(0,120);
    return {outbounds:[{tag:'direct',protocol:'freedom'},
        {tag:'vless-reality',protocol:'hysteria',settings:{version:2,address,port},streamSettings}]};
}

// Older clients wrap one VLESS server and user in vnext[]. Modern Xray
// expects their fields directly in settings. Never guess which entry to use.
function normalizeVlessConfig(config) {
    if (!Array.isArray(config?.outbounds)) return config;
    return {...config,outbounds:config.outbounds.map(out=>{
        if(out?.protocol==='hysteria'){
            const s=out.streamSettings;
            if(out.settings?.version!==2||typeof out.settings.address!=='string'||!out.settings.address.trim()||
               !Number.isInteger(out.settings.port)||out.settings.port<1||out.settings.port>65535||
               s?.network!=='hysteria'||
               s.hysteriaSettings?.version!==2||s.security!=='tls'||s.tlsSettings?.allowInsecure||s.tlsSettings?.certificates||
               out.proxySettings||s.sockopt?.dialerProxy)
                throw hyError('Проверьте Hysteria 2 в формате Xray: version 2, network hysteria, TLS без прокси-цепочки.','Check Xray Hysteria 2 settings: version 2, network hysteria, verified TLS without a proxy chain.');
        }
        if(out?.protocol!=='vless'||!Object.hasOwn(out.settings||{},'vnext'))return out;
        const {vnext,...settings}=out.settings;
        const ru=document.documentElement.lang==='ru';
        const one=rows=>Array.isArray(rows)&&rows.length===1&&rows[0]&&typeof rows[0]==='object'&&!Array.isArray(rows[0]);
        if(!one(vnext)||!one(vnext[0].users))
            throw Error(ru?'В settings.vnext нужен один сервер с одним пользователем.':'Expected one server with one user in settings.vnext.');
        const {users,...server}=vnext[0];
        const fields=[...Object.keys(settings),...Object.keys(server),...Object.keys(users[0])];
        if(new Set(fields).size!==fields.length)
            throw Error(ru?'В настройках VLESS есть повторяющиеся поля.':'Overlapping VLESS settings.');
        return {...out,settings:{...settings,...server,...users[0]}};
    })};
}

function parseImport(text, importing, profileInput) {
    text = text.trim();

    if (!importing) return normalizeVlessConfig(JSON.parse(text));

    if (/^(hysteria2|hy2):\/\//i.test(text))return parseHysteria2(text,profileInput);

    if (text.startsWith('vless://')) {
        const url = new URL(text);
        const q = url.searchParams;

        const address = decodeURIComponent(url.hostname)
            .replace(/^\[|\]$/g, '');

        const port = Number(url.port);
        const id = decodeURIComponent(url.username);
        const security = q.get('security') || 'none';
        const network = q.get('type') || 'tcp';

        if (!address || !id || !port || port > 65535) {
            throw new Error(xkmT("the_link_is_missing_required_parameters"));
        }

        if (!['tcp', 'raw'].includes(network)) {
            throw new Error(xkmT("tcp_and_raw_are_the_supported_transports"));
        }

        if (!['reality', 'tls'].includes(security)) {
            throw new Error(xkmT("vless_reality_and_tls_are_supported"));
        }

        if (q.get('headerType') && q.get('headerType') !== 'none') {
            throw new Error(xkmT("unsupported_tcp_header_type"));
        }

        const vpn = {
            tag:'vless-reality',
            protocol:'vless',
            settings:{
                address:address,
                port:port,
                id:id,
                encryption:q.get('encryption') || 'none',
                flow:q.get('flow') || ''
            },
            streamSettings:{
                network:'raw',
                security:security
            }
        };

        if (security === 'reality') {
            if (!q.get('pbk') || !q.get('sni')) {
                throw new Error(xkmT("missing_reality_public_key_or_sni"));
            }

            vpn.streamSettings.realitySettings = {
                serverName:q.get('sni'),
                fingerprint:q.get('fp') || 'chrome',
                publicKey:q.get('pbk'),
                shortId:q.get('sid') || '',
                spiderX:q.get('spx') || '/'
            };
        }

        if (security === 'tls') {
            vpn.streamSettings.tlsSettings = {
                serverName:q.get('sni') || address,
                fingerprint:q.get('fp') || 'chrome'
            };

            if (q.get('alpn')) {
                vpn.streamSettings.tlsSettings.alpn =
                    q.get('alpn').split(',').map(s => s.trim());
            }
        }

        if (profileInput && !profileInput.value.trim()) {
            profileInput.value = decodeURIComponent(url.hash.slice(1)) || address;
        }

        return {
            outbounds:[
                {tag:'direct',protocol:'freedom'},
                vpn
            ]
        };
    }

    const json = JSON.parse(text);

    const outbounds = Array.isArray(json.outbounds)
        ? json.outbounds
        : isVpnExit(json) ? [json] : [];

    if (outbounds.some(o=>o?.protocol==='hysteria') && outbounds.filter(isVpnExit).length!==1)
        throw hyError('В JSON нужен один выход VPN.','Expected one VPN outbound in JSON.');
    if (
        outbounds.some(o => o.tag === 'direct' && o.protocol === 'freedom') &&
        outbounds.some(o => o.tag === 'vless-reality' && isVpnExit(o))
    ) {
        return normalizeVlessConfig({outbounds});
    }

    const candidates = outbounds.filter(isVpnExit);

    if (candidates.length !== 1) {
        throw hyError('В JSON нужен один выход VLESS или Hysteria 2 в формате Xray.','Expected one VLESS or Hysteria 2 outbound in Xray format.');
    }

    const vpn = candidates[0];

    if (vpn.proxySettings || vpn.streamSettings?.sockopt?.dialerProxy) {
        throw new Error(xkmT("proxy_chains_are_not_supported_for_conversion"));
    }

    return normalizeVlessConfig({
        outbounds:[
            {tag:'direct',protocol:'freedom'},
            {...vpn,tag:'vless-reality'}
        ]
    });
}
