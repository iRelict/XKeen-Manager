function parseImport(text, importing, nameField = null) {
    text = text.trim();

    if (!importing) return JSON.parse(text);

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

        if (nameField === null) nameField = newName;
        if (!nameField.value.trim()) {
            nameField.value = decodeURIComponent(url.hash.slice(1)) || address;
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
        : json.protocol === 'vless' ? [json] : [];

    if (
        outbounds.some(o => o.tag === 'direct' && o.protocol === 'freedom') &&
        outbounds.some(o => o.tag === 'vless-reality' && o.protocol === 'vless')
    ) {
        return {outbounds};
    }

    const candidates = outbounds.filter(o => o.protocol === 'vless');

    if (candidates.length !== 1) {
        throw new Error(xkmT("the_json_must_contain_a_single_vless_outbound"));
    }

    const vpn = candidates[0];

    if (vpn.proxySettings || vpn.streamSettings?.sockopt?.dialerProxy) {
        throw new Error(xkmT("proxy_chains_are_not_supported_for_conversion"));
    }

    return {
        outbounds:[
            {tag:'direct',protocol:'freedom'},
            {...vpn,tag:'vless-reality'}
        ]
    };
}
