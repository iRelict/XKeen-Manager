(() => {
    const failover = document.querySelector('.xkm-failover');
    if (!failover) return;

    const panel = document.createElement('details');
    panel.className = 'xkm-notifications';
    const t = xkmT;
    panel.innerHTML = `
        <summary>${t('notification_title')}</summary>
        <p>${t('notification_help')}</p>
        <p class="notification-load" role="status"></p>
        <div class="notification-channels"></div>
    `;
    failover.append(panel);

    const style = document.createElement('style');
    style.textContent = `
        .xkm-notifications { margin-top:14px; padding-top:14px; border-top:1px solid #363636; }
        .notification-channels { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr)); gap:12px; margin-top:12px; }
        .notification-channels fieldset { display:grid; gap:9px; min-width:0; border:1px solid #404750; border-radius:6px; padding:10px 12px; }
        .notification-channels label { display:grid; gap:4px; }
        .notification-channels input, .notification-channels select { box-sizing:border-box; width:100%; min-width:0; color-scheme:dark; }
        .notification-load[data-secure] { color:#52df97; }
        .device17 label { display:grid; gap:4px; margin-top:10px; }
        .device17 select { width:100%; min-width:0; }
        .device17 small { display:block; margin-top:6px; }
        .notification-probe-results:empty { display:none; }
        .notification-probe-results { overflow-wrap:anywhere; }
        .notification-probe-results [data-reachable=true] { color:#52df97; }
        .notification-probe-results [data-reachable=false] { color:#ffb36b; }
        .notification-device-row { display:flex; flex-wrap:wrap; align-items:end; gap:8px; }
        .notification-device-row label { flex:1 1 13rem; min-width:0; }
        .notification-device-row button { min-height:40px; margin:0; }
        .notification-chat-row { display:flex; flex-wrap:wrap; align-items:end; gap:8px; }
        .notification-chat-row label { flex:1 1 12rem; min-width:0; }
        .notification-chat-row button { min-height:40px; margin:0; }
        .notification-channels [hidden] { display:none; }
        .notification-channels [role=status] { overflow-wrap:anywhere; }
        .notification-actions { display:flex; flex-wrap:wrap; gap:8px; }
        .notification-actions button { min-height:40px; margin:0; }
        .notification-channels [data-error], .notification-load[data-error] { color:#ff7272; }
    `;
    document.head.append(style);

    const loadStatus = panel.querySelector('.notification-load');
    const container = panel.querySelector('.notification-channels');
    const fields = {
        telegram: [
            ['token', 'notification_token', 'password', 128],
            ['chat_id', 'notification_chat', 'text', 128]
        ],
        smtp: [
            ['host', 'notification_host', 'text', 253],
            ['port', 'notification_port', 'number'],
            ['interface', 'notification_interface'],
            ['tls', 'notification_tls'],
            ['username', 'notification_user', 'text', 256],
            ['password', 'notification_password', 'password', 256],
            ['from', 'notification_from', 'email', 256],
            ['to', 'notification_to', 'email', 256]
        ]
    };
    let loaded = false;
    let loading = false;
    let zoneDirty = false;

    function offsetLabel(minutes) {
        const n = Math.abs(minutes);
        const pad = value => String(value).padStart(2, '0');
        return 'UTC' + (minutes < 0 ? '−' : '+') + pad(Math.floor(n / 60)) + ':' + pad(n % 60);
    }

    function deviceSettings(data, writable) {
        const device = document.createElement('div');
        device.className = 'device17';
        device.innerHTML = `
            <label>${t('notification_device_name')}<input maxlength="80" placeholder="${t('notification_hostname')}"></label>
            <label>${t('notification_timezone')}<select name="utcOffsetMinutes"></select></label>
            <small></small>`;
        const input = device.querySelector('input'), zone = device.querySelector('select');
        const save = document.createElement('button'), feedback = document.createElement('small');
        save.className = 'primary';
        save.type = 'button';
        save.textContent = t('save');
        feedback.setAttribute('role', 'status');
        input.value = data.routerName || '';
        let savedOffset = data.utcOffsetMinutes ?? 0;
        const local = -new Date().getTimezoneOffset();
        // Include fractional civil offsets, including seasonal ones.
        const offsets = new Set([savedOffset, local, -570, -210, -150, 210, 270, 330, 345, 390, 525, 570, 630, 765, 825]);
        for (let h = -12; h <= 14; h++) offsets.add(h * 60);
        for (const minutes of [...offsets].sort((a,b) => a-b)) {
            const city = minutes === 180 ? ' · ' + t('notification_moscow') : '';
            zone.add(new Option(offsetLabel(minutes) + city, minutes));
        }
        zone.value = String(savedOffset);
        device.querySelector('small').textContent = t('notification_timezone_hint') + ' ' + offsetLabel(local);
        input.disabled = zone.disabled = !writable;
        function update() {
            const dirty = Number(zone.value) !== savedOffset;
            if (zoneDirty !== dirty) {
                zoneDirty = dirty;
                panel.dispatchEvent(new Event('zonechange'));
            }
            save.disabled = input.disabled || (!zoneDirty && input.value.trim() === panel.dataset.routerName);
        }
        zone.addEventListener('previewoffset', ({detail: minutes}) => {
            if (!Number.isInteger(minutes) || minutes < -720 || minutes > 840 || minutes % 15) return;
            if (!offsets.has(minutes)) {
                offsets.add(minutes);
                zone.add(new Option(offsetLabel(minutes), minutes));
            }
            zone.value = String(minutes);
            zone.dispatchEvent(new Event('change'));
        });
        input.oninput = zone.onchange = () => { feedback.textContent = ''; update(); };
        save.onclick = async () => {
            const changes = {};
            if (input.value.trim() !== panel.dataset.routerName) changes.routerName = input.value.trim();
            if (zoneDirty) changes.utcOffsetMinutes = Number(zone.value);
            input.disabled = zone.disabled = save.disabled = true;
            try {
                const result = await request(changes);
                if ('routerName' in changes) panel.dataset.routerName = input.value = result.routerName;
                if (zoneDirty) savedOffset = result.utcOffsetMinutes;
                feedback.textContent = t('notification_saved');
            } catch (error) {
                feedback.textContent = error.message;
            } finally {
                input.disabled = zone.disabled = !writable;
                update();
            }
        };
        update();
        loadStatus.after(device, save, feedback);
    }

    // The dashboard needs only saved switches. Discard a slow initial response
    // if the form has already loaded a newer configuration.
    function showChannels(data) {
        const channels = [];
        if (data.telegram?.enabled === true) channels.push(t('notification_telegram'));
        if (data.smtp?.enabled === true) channels.push(t('notification_smtp'));
        panel.dataset.channels = channels.join(' · ');
        if (typeof data.routerName==='string' || panel.dataset.routerName===undefined)
            panel.dataset.routerName = data.routerName || '';
    }
    request(null, '?summary').then(data => {
        if (panel.dataset.channels === undefined) showChannels(data);
    }).catch(() => { /* Keep the neutral subtitle until the drawer loads. */ });

    async function request(values, query = '') {
        const response = await fetch('failover-notifications.cgi' + query, {
            method: values ? 'POST' : 'GET', cache: 'no-store',
            headers: {'X-XKeen-Manager': '1', 'Content-Type': 'application/json'},
            body: values && JSON.stringify(values)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(t(data.code || 'notification_file_error'));
        return data;
    }

    function channelForm(channel, initial, writable, interfaces, info) {
        const form = document.createElement('form');
        form.method = 'post';
        form.autocomplete = 'off';
        form.innerHTML = `
            <fieldset disabled>
                <legend>${t('notification_' + channel)}</legend>
                <div class="notification-actions">
                    <button type="button" class="xkm-failover-toggle" aria-pressed="false"></button>
                    <button type="submit" class="primary">${t('save')}</button>
                    <button type="button" class="notification-test">${t('notification_test')}</button>
                </div>
                <p class="notification-test-hint">${t('notification_test_unsaved')}</p>
                <p role="status"></p>
            </fieldset>
        `;
        const fieldset = form.querySelector('fieldset');
        const actions = form.querySelector('.notification-actions');
        const toggle = form.querySelector('.xkm-failover-toggle');
        const saveButton = form.querySelector('button[type=submit]');
        const test = form.querySelector('.notification-test');
        const testHint = form.querySelector('.notification-test-hint');
        const status = form.querySelector('[role=status]');
        const inputs = new Map();
        let current = initial;
        let updateProbe;

        for (const [name, key, type, limit] of fields[channel]) {
            const label = document.createElement('label');
            label.textContent = t(key);
            const input = document.createElement(type ? 'input' : 'select');
            input.name = name;
            if (type) input.type = type;
            if (limit) input.maxLength = limit;
            if (type === 'password') input.autocomplete = 'new-password';
            if (type === 'number') {
                input.min = 1;
                input.max = 65535;
            }
            if (name === 'interface') {
                const row = document.createElement('div');
                row.className = 'notification-device-row';
                const more = document.createElement('button');
                more.type = 'button';
                more.className = 'notification-device-more';
                const available = new Set(interfaces);
                let expanded = false;

                function populate(selected) {
                    const names = new Set(interfaces);
                    if (selected) names.add(selected);
                    const options = [new Option(t('notification_route_auto'), '')];
                    let hidden = 0;
                    for (const device of names) {
                        const details = info[device];
                        if (!expanded && device !== selected && device !== current.interface && !details?.active) {
                            hidden++;
                            continue;
                        }
                        const title = details?.title;
                        let text = title && title !== device ? device + ' · ' + title : device;
                        if (!available.has(device)) text += ' · ' + t('notification_device_missing');
                        options.push(new Option(text, device));
                    }
                    input.replaceChildren(...options);
                    input.value = selected;
                    more.hidden = !expanded && !hidden;
                    more.setAttribute('aria-expanded', String(expanded));
                    more.textContent = t(expanded ? 'notification_route_less' : 'notification_route_all');
                }

                more.onclick = () => {
                    expanded = !expanded;
                    populate(input.value);
                };
                label.append(input);
                const probe = document.createElement('button');
                probe.type = 'button';
                probe.className = 'notification-device-probe';
                probe.textContent = t('notification_probe_run');
                const hint = document.createElement('small');
                const results = document.createElement('div');
                results.className = 'notification-probe-results';
                results.setAttribute('role', 'status');
                row.append(label, more, probe);
                actions.before(row, hint, results);

                updateProbe = values => {
                    probe.disabled = !current.host || ['host', 'port', 'tls'].some(k => values[k] !== current[k]);
                    hint.textContent = t(probe.disabled ? 'notification_probe_save' : 'notification_probe_hint');
                    if (probe.disabled) results.replaceChildren();
                };

                probe.onclick = async () => {
                    updateControls();
                    if (!writable || fieldset.disabled || probe.disabled) return;
                    const routes = [...input.options].filter(o => !o.value || info[o.value]?.active ||
                        o.value === input.value || o.value === current.interface);
                    fieldset.disabled = true;
                    results.replaceChildren();
                    try {
                        for (const route of routes) {
                            const line = document.createElement('div');
                            const prefix = route.text + ' — ';
                            line.textContent = prefix + t('notification_probe_pending');
                            results.append(line);
                            try {
                                const data = await request({channel, action:'probe', interface:route.value});
                                line.textContent = prefix + t('notification_probe_' + data.result);
                                line.dataset.reachable = String(data.result === 'ok');
                            } catch (error) {
                                line.dataset.error = '';
                                line.textContent = prefix + (error.message || t('notification_probe_error'));
                                break;
                            }
                        }
                    } finally {
                        fieldset.disabled = !writable;
                    }
                };
                inputs.set(name, input);
                populate(initial.interface || '');
                continue;
            } else if (name === 'tls') {
                input.add(new Option('STARTTLS', 'starttls'));
                input.add(new Option('TLS', 'implicit'));
            }
            label.append(input);
            actions.before(label);
            inputs.set(name, input);
        }

        function editValues() {
            return Object.fromEntries([...inputs].map(([name, input]) => [
                name,
                input.type === 'number' && input.value ? input.valueAsNumber :
                    input.type === 'password' ? input.value : input.value.trim()
            ]));
        }

        function updateControls() {
            toggle.setAttribute('aria-pressed', String(current.enabled));
            toggle.textContent = t(current.enabled ? 'failover_turn_off' : 'failover_turn_on');
            const values = editValues();
            const dirty = Object.entries(values).some(([name, value]) =>
                value !== (inputs.get(name).type === 'password' ? '' : (current[name] ?? '')));
            saveButton.disabled = !writable || !dirty;
            test.disabled = !current.hasSecret || dirty || zoneDirty;
            testHint.textContent = t(zoneDirty ? 'notification_timezone_unsaved' : 'notification_test_unsaved');
            testHint.hidden = !test.disabled;
            updateProbe?.(values);
        }

        function render(settings) {
            current = settings;
            for (const [name, input] of inputs) {
                input.value = input.type === 'password' ? '' : (settings[name] ?? '');
                input.required = name !== 'interface' && (input.type !== 'password' || !settings.hasSecret);
                if (input.type === 'password') {
                    input.placeholder = settings.hasSecret ? t('notification_keep_secret') : '';
                }
            }
            updateControls();
        }

        async function submit(values, success, onSuccess) {
            if (!writable || fieldset.disabled) return;
            fieldset.disabled = true;
            status.removeAttribute('data-error');
            status.textContent = values.action === 'lookup' ? t('loading') : '';
            try {
                const data = await request({channel, ...values});
                if (typeof values.enabled === 'boolean') showChannels(data);
                const message = onSuccess?.(data) || success;
                status.removeAttribute('data-error');
                status.textContent = t(message);
            } catch (error) {
                status.dataset.error = '';
                status.textContent = error.message || t('notification_file_error');
            } finally {
                fieldset.disabled = !writable;
            }
        }

        function save(enabled) {
            submit({enabled, ...editValues()}, 'notification_saved', data => render(data[channel]));
        }

        if (channel === 'telegram') {
            const chat = inputs.get('chat_id');
            const token = inputs.get('token');
            const row = document.createElement('div');
            row.className = 'notification-chat-row';
            const lookup = document.createElement('button');
            lookup.type = 'button';
            lookup.className = 'notification-chat-lookup';
            lookup.textContent = t('notification_lookup');
            const choices = document.createElement('select');
            choices.setAttribute('aria-label', t('notification_lookup_choose'));
            choices.hidden = true;
            const help = document.createElement('p');
            help.textContent = t('notification_lookup_help');
            const label = chat.closest('label');
            label.before(row);
            row.append(label, lookup);
            row.after(choices, help);

            function resetChoices() {
                choices.hidden = true;
                choices.replaceChildren();
                status.textContent = '';
            }

            function fillChat(id) {
                chat.value = id;
                resetChoices();
                updateControls();
                status.removeAttribute('data-error');
                status.textContent = t('notification_lookup_found');
            }

            token.addEventListener('input', resetChoices);
            chat.addEventListener('input', resetChoices);
            choices.onchange = () => {
                if (choices.value) fillChat(choices.value);
            };
            lookup.onclick = () => {
                resetChoices();
                const secret = token.value;
                if (!secret && !current.hasSecret) {
                    status.dataset.error = '';
                    status.textContent = t('notification_lookup_token');
                    token.focus();
                    return;
                }
                submit({action:'lookup', token:secret}, 'notification_lookup_found', ({chats}) => {
                    if (!chats.length) return 'notification_lookup_empty';
                    if (chats.length === 1 && (!chat.value.trim() || chat.value.trim() === chats[0].id)) {
                        fillChat(chats[0].id);
                        return;
                    }
                    choices.add(new Option(t('notification_lookup_choose'), ''));
                    for (const {id, name} of chats) {
                        choices.add(new Option(name ? name + ' · ' + id : id, id));
                    }
                    choices.hidden = false;
                    return 'notification_lookup_choose';
                });
            };
            form.addEventListener('submit', resetChoices);
            toggle.addEventListener('click', resetChoices);
        }

        function edited(event) {
            if (event.target !== form && !inputs.has(event.target.name)) return;
            status.textContent = '';
            updateControls();
        }
        form.addEventListener('input', edited);
        form.addEventListener('change', edited);
        panel.addEventListener('zonechange', updateControls);
        form.onsubmit = event => {
            event.preventDefault();
            if (!saveButton.disabled) save(current.enabled);
        };
        toggle.onclick = () => {
            if (current.enabled) {
                submit({enabled:false}, 'notification_saved', data => {
                    current = data[channel];
                    updateControls();
                });
            } else if (form.reportValidity()) {
                save(true);
            }
        };
        test.onclick = () => submit({action:'test'}, 'notification_test_sent');
        render(initial);
        fieldset.disabled = !writable;
        return form;
    }

    panel.addEventListener('toggle', async () => {
        if (!panel.open || loaded || loading) return;
        loading = true;
        loadStatus.textContent = t('loading');
        try {
            const data = await request();
            showChannels(data);
            const writable = data.writable && location.protocol === 'https:';
            deviceSettings(data, writable);
            for (const channel of Object.keys(fields)) {
                container.append(channelForm(channel, data[channel], writable, data.interfaces || [], data.interfaceInfo || {}));
            }
            loadStatus.removeAttribute('data-error');
            loadStatus.textContent = t(writable ? 'notification_https_ready' : 'notification_https');
            if (writable) {
                loadStatus.dataset.secure = '';
                if (/^[0-9a-f]{6}$/.test(data.httpsConfirm)) {
                    loadStatus.textContent += ' ' + t('notification_https_code') + ' ' + data.httpsConfirm;
                }
            }
            loaded = true;
        } catch {
            loadStatus.dataset.error = '';
            loadStatus.textContent = t('notification_file_error');
        } finally {
            loading = false;
        }
    });
})();
