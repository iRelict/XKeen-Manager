(() => {
    'use strict';
    const byId = id => document.getElementById(id);
    const form = byId('wizard');
    const start = byId('start');
    const link = byId('link');
    const file = byId('file');
    const progress = byId('progress');
    const language = byId('lang');
    const name = byId('profile');
    let en = document.documentElement.lang === 'en' ||
        (typeof xkmLocale !== 'undefined' && xkmLocale === 'en');
    const translate = () => {
        document.documentElement.lang = en ? 'en' : 'ru';
        language.textContent = en ? 'Русский' : 'English';
        language.lang = en ? 'ru' : 'en';
        document.querySelectorAll('[data-en]').forEach(node => {
            if (!node.dataset.ru) node.dataset.ru = node.textContent;
            node.textContent = en ? node.dataset.en : node.dataset.ru;
        });
        document.title = document.querySelector('h1').textContent + ' · XKeen Manager';
    };
    translate();
    language.onclick = () => { en = !en; translate(); };
    function show(state, text) {
        progress.dataset.state = state;
        progress.textContent = text;
        if (state === 'error') progress.scrollIntoView?.({block:'nearest'});
    }
    const reveal = byId('reveal');
    const summary = byId('summary');
    function visibility() {
        link.type = reveal.checked ? 'text' : 'password';
        if (reveal.checked) link.scrollLeft = 0;
    }
    function hideLink() {
        reveal.checked = false;
        visibility();
    }
    reveal.onchange = visibility;
    // The URL constructor and JSON.parse can include credentials in exception text.
    // Show only known parameter names and a short list of recognized values.
    function diagnose(text) {
        if (!text) return en ? 'Paste a link or load JSON.' : 'Вставьте ссылку или выберите JSON-файл.';
        if (text.startsWith('{') || text.startsWith('[')) {
            try {
                const obj = JSON.parse(text);
                const entries = Array.isArray(obj?.outbounds) ? obj.outbounds : [obj];
                const exits = entries.filter(isVpnExit);
                if (exits.length !== 1) return en ? 'Expected exactly one VLESS or Hysteria 2 outbound.' : 'В JSON нужен ровно один выход VLESS или Hysteria 2.';
                if(exits[0].protocol==='hysteria'){
                    try{parseImport(text,true);return ''}catch(e){return e.message}
                }
                const stream = exits[0].streamSettings || {};
                if (!['tcp','raw'].includes(stream.network ?? 'tcp')) return transportError(stream.network);
                if (!['reality','tls'].includes(stream.security)) return securityError();
                return '';
            } catch {
                return en ? 'Invalid JSON. Check the file.' : 'Ошибка синтаксиса JSON. Проверьте файл.';
            }
        }
        if (/^(hy2|hysteria2):\/\//i.test(text)){
            try{parseImport(text,true);return ''}catch(e){return e.message}
        }
        if (!text.startsWith('vless://')) return en ? 'Paste one vless://, hy2:// or hysteria2:// link, not a subscription URL.' :
            'Вставьте одну ссылку vless://, hy2:// или hysteria2://. Ссылка подписки https:// здесь не подходит.';
        const main = text.split('#')[0];
        if (/\s/.test(main)) return en ? 'Remove spaces and line breaks.' : 'В адресе или параметрах есть пробел или перенос строки.';
        if (main.includes('&amp;')) return en ? 'Replace &amp; with &.' : 'Скопируйте исходную ссылку. В ней есть &amp; вместо &.';
        if (!main.includes('@')) return en ? 'Missing ID or @.' : 'Проверьте идентификатор и знак @ перед сервером.';
        let url;
        try { url = new URL(text); decodeURIComponent(main); }
        catch { return en ? 'Check host, port and percent encoding.' : 'Проверьте адрес, порт и кодирование символов после %.'; }
        if (!url.username || url.password || !url.hostname || !Number(url.port))
            return en ? 'Expected vless://ID@host:443?…' : 'Проверьте формат vless://ID@сервер:443?параметры.';
        const q = url.searchParams;
        for (const key of q.keys()) if (q.getAll(key).length > 1)
            return en ? 'Duplicate parameter. Paste one link.' : 'Один параметр указан дважды. Вставьте одну ссылку.';
        if (!['tcp','raw'].includes(q.get('type') ?? 'tcp')) return transportError(q.get('type'));
        if (!['tls','reality'].includes(q.get('security'))) return securityError();
        if (q.get('headerType') && q.get('headerType') !== 'none') return 'headerType=none ' + (en ? 'required.' : 'обязателен.');
        if ((q.get('encryption') ?? 'none') !== 'none') return en ? 'Only encryption=none is supported.' : 'Поддерживается только encryption=none.';
        if (q.get('security') === 'reality') {
            if (!q.get('pbk')) return en ? 'REALITY requires pbk.' : 'REALITY: отсутствует публичный ключ pbk.';
            if (!q.get('sni')) return en ? 'REALITY requires sni.' : 'REALITY: отсутствует имя сервера sni.';
        }
        return '';
    }
    function transportError(value) {
        const label = ['grpc','ws','xhttp','httpupgrade','kcp','quic'].includes(value) ? ' (' + value + ')' : '';
        return en ? 'Unsupported transport' + label + '. Choose TCP or RAW.' :
            'Транспорт type' + label + ' не поддерживается. Выберите TCP или RAW.';
    }
    function securityError() {
        return en ? 'Expected security=reality or security=tls.' : 'Нужен параметр security=reality или security=tls.';
    }
    file.onchange = () => {
        hideLink();
        summary.textContent = '';
        if (file.files.length) link.value = '';
        byId('filename').textContent = file.files[0]?.name || '';
    };
    link.oninput = () => {
        file.value = '';
        byId('filename').textContent = '';
        const value = link.value.trim();
        const count = en ? 'Characters: ' : 'Получено символов: ';
        summary.textContent = value ? count + value.length + '. ' + diagnose(value) : '';
        show('idle', '');
    };
    if (location.protocol !== 'https:') {
        show('error', en ? 'Open the HTTPS address shown in SSH.' : 'Откройте HTTPS-адрес, указанный в SSH.');
        return;
    }
    const existing = byId('existing');
    const library = byId('library');
    const create = byId('new-exit');
    function changeSource() {
        create.hidden = Boolean(existing.value);
        name.disabled = link.disabled = file.disabled = reveal.disabled = create.hidden;
        hideLink();
        show('idle', '');
    }
    existing.onchange = changeSource;
    if (typeof fetch === 'function') {
        start.disabled = true;
        fetch('first-run.cgi?profiles', {credentials:'same-origin', cache:'no-store', redirect:'error'})
            .then(response => response.ok ? response.json() : Promise.reject())
            .then(names => {
                if (!Array.isArray(names) || !names.length || !form.isConnected) return;
                for (const id of names) existing.add(new Option(id, id));
                existing.add(new Option(en ? 'New VLESS / Hysteria 2 link or JSON' : 'Новая ссылка VLESS / Hysteria 2 или JSON', ''));
                library.hidden = false;
                changeSource();
            })
            .catch(() => show('error', en ? 'Cannot list saved profiles. Reload the page or add a new VPN.' :
                'Не удалось прочитать список сохранённых профилей. Обновите страницу или добавьте новый VPN.'))
            .finally(() => { start.disabled = false; });
    } else start.disabled = false;
    form.onsubmit = async event => {
        event.preventDefault();
        if (start.disabled) return;
        const mode = form.elements.mode.value;
        const profile = name.value.trim();
        const saved = existing.value;
        let config;
        if (!saved) {
            if (!/^[a-zA-Z0-9_-]{1,48}$/.test(profile) || profile.startsWith('before_')) {
                show('error', en ? 'Choose a name like VPN-1.' : 'Имя должно содержать 1–48 латинских букв, цифр, дефисов или подчёркиваний. Префикс before_ зарезервирован.');
                return;
            }
            try {
                const source = file.files[0];
                if (source && source.size > 131072) {
                    show('error', en ? 'JSON exceeds 128 KiB.' : 'Размер JSON превышает 128 КиБ.');
                    return;
                }
                const text = source ? await source.text() : link.value.trim();
                const reason = diagnose(text.trim());
                if (reason) { show('error', reason); return; }
                const imported = parseImport(text, true, name);
                const exits = imported.outbounds.filter(isVpnExit);
                if (exits.length !== 1) {
                    show('error', en ? 'Expected one VLESS or Hysteria 2 outbound.' : 'Нужен один выход VLESS или Hysteria 2.');
                    return;
                }
                config = {outbounds:[{tag:'direct',protocol:'freedom'}, {...exits[0],tag:'vless-reality'}]};
            } catch {
                // URL and JSON parser errors can contain the submitted link.
                show('error', en ? 'Check the VLESS or Hysteria 2 link or Xray JSON.' :
                    'Проверьте ссылку VLESS, Hysteria 2 или JSON Xray.');
                return;
            }
        }
        existing.disabled = true;
        hideLink();
        start.disabled = true;
        name.disabled = link.disabled = reveal.disabled = file.disabled = true;
        form.querySelector('fieldset').disabled = true;
        show('busy', en ? 'Checking Xray, starting XKeen and testing the VPN…' :
            'Проверяю Xray, запускаю XKeen и проверяю соединение через VPN…');
        try {
            const response = await fetch('first-run.cgi', {
                method:'POST', cache:'no-store', credentials:'same-origin', redirect:'error',
                headers:{'Content-Type':'application/json','X-XKeen-Manager':'1'},
                body:JSON.stringify(saved ? {saved,mode} : {name:profile, mode, config})
            });
            if (response.status === 401 || response.status === 403) {
                show('error', en ? 'Access denied. Sign in again over HTTPS as admin.' :
                    'Нет доступа. Войдите в панель по HTTPS под именем admin ещё раз.');
                return;
            }
            if (response.status === 413) {
                show('error', en ? 'The profile is too large. Use a smaller file.' :
                    'Профиль слишком большой. Загрузите файл меньшего размера.');
                return;
            }
            const result = await response.json();
            if (!response.ok || result.ok !== true) {
                show('error', result.message || (en ? 'Check the settings.' : 'Проверьте параметры.'));
                return;
            }
            summary.textContent = '';
            link.value = file.value = '';
            form.hidden = true;
            show('ok', en ? 'XKeen is running. The VPN test passed.' : 'XKeen запущен. Пробный запрос через VPN прошёл.');
            byId('continue').href = './index.html?ready=' + Date.now();
            byId('continue').hidden = false;
            byId('continue').focus();
        } catch {
            show('error', en ? 'No response from Manager. Reload the page to check whether the VPN started before retrying.' :
                'Панель не ответила. Обновите страницу и проверьте, запустился ли VPN, прежде чем повторить попытку.');
        } finally {
            if (!form.hidden) {
                start.disabled = existing.disabled = false;
                name.disabled = link.disabled = reveal.disabled = file.disabled = Boolean(saved);
                form.querySelector('fieldset').disabled = false;
            }
        }
    };
})();
