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
        .notification-channels .notification-enabled { display:flex; align-items:center; gap:8px; }
        .notification-channels input:not([type=checkbox]), .notification-channels select { box-sizing:border-box; width:100%; min-width:0; color-scheme:dark; }
        .notification-channels button { justify-self:start; }
        .notification-channels [data-error], .notification-load[data-error] { color:#ff7272; }
    `;
    document.head.append(style);

    const loadStatus = panel.querySelector('.notification-load');
    const container = panel.querySelector('.notification-channels');
    const fields = {
        telegram: [
            ['chat_id', 'notification_chat', 'text', 128],
            ['token', 'notification_token', 'password', 128]
        ],
        smtp: [
            ['host', 'notification_host', 'text', 253],
            ['port', 'notification_port', 'number'],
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

    function channelForm(channel, initial, writable) {
        const form = document.createElement('form');
        form.method = 'post';
        form.autocomplete = 'off';
        form.innerHTML = `
            <fieldset disabled>
                <legend>${t('notification_' + channel)}</legend>
                <label class="notification-enabled">
                    <input type="checkbox" name="enabled"> ${t('notification_enable')}
                </label>
                <button type="submit" class="primary">${t('save')}</button>
                <p role="status"></p>
            </fieldset>
        `;
        const fieldset = form.querySelector('fieldset');
        const enabled = form.elements.namedItem('enabled');
        const button = form.querySelector('button');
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
            if (!type) input.add(new Option('STARTTLS', 'starttls'), null);
            if (!type) input.add(new Option('TLS', 'implicit'), null);
            label.append(input);
            button.before(label);
            inputs.set(name, input);
        }

        function setAvailability() {
            for (const input of inputs.values()) {
                input.disabled = !enabled.checked;
                input.required = enabled.checked && (input.type !== 'password' || !current.hasSecret);
            }
        }

        function render(settings) {
            current = settings;
            enabled.checked = settings.enabled;
            for (const [name, input] of inputs) {
                input.value = input.type === 'password' ? '' : settings[name];
                if (input.type === 'password') {
                    input.placeholder = settings.hasSecret ? t('notification_keep_secret') : '';
                }
            }
            fieldset.disabled = !writable;
            setAvailability();
        }

        enabled.onchange = setAvailability;
        form.onsubmit = async event => {
            event.preventDefault();
            if (!writable || fieldset.disabled) return;
            const values = {channel, enabled:enabled.checked};
            if (enabled.checked) {
                for (const [name, input] of inputs) {
                    values[name] = input.type === 'number' ? input.valueAsNumber :
                        input.type === 'password' ? input.value : input.value.trim();
                }
            }
            fieldset.disabled = true;
            status.textContent = '';
            try {
                const data = await request(values);
                render(data[channel]);
                status.removeAttribute('data-error');
                status.textContent = t('notification_saved');
            } catch (error) {
                status.dataset.error = '';
                status.textContent = error.message || t('notification_file_error');
            } finally {
                fieldset.disabled = false;
            }
        };
        render(initial);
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
                container.append(channelForm(channel, data[channel], writable));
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
