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

    async function request(values) {
        const response = await fetch('failover-notifications.cgi', {
            method: values ? 'POST' : 'GET', cache: 'no-store',
            headers: {'X-XKeen-Manager': '1', 'Content-Type': 'application/json'},
            body: values && JSON.stringify(values)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(t(data.code || 'notification_file_error'));
        return data;
    }

    function channelForm(channel, initial, writable, interfaces) {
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
        const test = form.querySelector('.notification-test');
        const testHint = form.querySelector('.notification-test-hint');
        const status = form.querySelector('[role=status]');
        const inputs = new Map();
        let current = initial;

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
                input.add(new Option(t('notification_route_auto'), ''));
                for (const device of interfaces) input.add(new Option(device, device));
                if (initial.interface && !interfaces.includes(initial.interface)) {
                    input.add(new Option(initial.interface + ' · ' + t('notification_device_missing'), initial.interface));
                }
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
                input.type === 'number' ? input.valueAsNumber :
                    input.type === 'password' ? input.value : input.value.trim()
            ]));
        }

        function updateControls() {
            toggle.setAttribute('aria-pressed', String(current.enabled));
            toggle.textContent = t(current.enabled ? 'failover_turn_off' : 'failover_turn_on');
            const dirty = Object.entries(editValues()).some(([name, value]) =>
                value !== (inputs.get(name).type === 'password' ? '' : (current[name] ?? '')));
            test.disabled = !current.hasSecret || dirty;
            testHint.hidden = !test.disabled;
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

        form.addEventListener('input', updateControls);
        form.onsubmit = event => {
            event.preventDefault();
            save(current.enabled);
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
            const writable = data.writable && location.protocol === 'https:';
            for (const channel of Object.keys(fields)) {
                container.append(channelForm(channel, data[channel], writable, data.interfaces || []));
            }
            loadStatus.removeAttribute('data-error');
            loadStatus.textContent = writable ? '' : t('notification_https');
            loaded = true;
        } catch {
            loadStatus.dataset.error = '';
            loadStatus.textContent = t('notification_file_error');
        } finally {
            loading = false;
        }
    });
})();
