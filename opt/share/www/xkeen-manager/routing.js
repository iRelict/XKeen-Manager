(() => {
    const status = document.getElementById('status');
    if (!status) return;

    const names = {
        'ext:geosite_refilter.dat:refilter': 'Refilter',
        'ext:zkeen.dat:domains': 'Zkeen — Domains',
        'ext:zkeen.dat:other': 'Zkeen — Other',
        'ext:zkeen.dat:politic': 'Zkeen — Politic',
        'ext:zkeen.dat:youtube': 'Zkeen — YouTube',
        'ext:geoip_refilter.dat:refilter': 'Refilter',
        'ext:geoip_zkeenip.dat:youtube': 'YouTube',
        'ext:geoip_zkeenip.dat:meta': 'Meta',
        'ext:geoip_zkeenip.dat:telegram': 'Telegram',
        'ext:geoip_zkeenip.dat:discord': 'Discord',
        "ext:zkeenip.dat:cdn77": "CDN77"
    };

    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;gap:10px;margin-top:8px;font-size:13px;color:#8da2b5';

    const label = document.createElement('span');
    label.textContent = 'Маршрутизация: загрузка...';

    const button = document.createElement('button');
    button.textContent = '⚙ Настроить';
    button.style.cssText = 'padding:5px 10px;font-size:12px';

    bar.append(label, button);
    status.after(bar);

    const style = document.createElement('style');
    style.textContent = `
        #routingDialog::backdrop {
            background:rgba(0,0,0,.65);
        }
        #routingDialog {
            background:#181f2a;
            color:#e5edf5;
            border:1px solid #354354;
            border-radius:12px;
            padding:24px;
            width:670px;
            max-width:90vw;
            max-height:85vh;
            box-sizing:border-box;
        }
        .routing-grid {
            display:grid;
            grid-template-columns:1fr 1fr;
            gap:16px;
            margin:18px 0;
        }
        .routing-group {
            border:1px solid #354354;
            background:#141c26;
            border-radius:8px;
            padding:15px;
        }
        .routing-group h3 {
            margin:0 0 12px;
            color:#7eb7e8;
            font-size:15px;
        }
        .routing-option {
            display:flex;
            align-items:center;
            gap:10px;
            padding:9px 0;
            cursor:pointer;
        }
        .routing-option input {
            width:17px;
            height:17px;
            accent-color:#168de2;
            margin:0;
        }
        @media(max-width:600px) {
            .routing-grid {
                grid-template-columns:1fr;
            }
        }
    `;
    document.head.appendChild(style);

    const dialog = document.createElement('dialog');
    dialog.className = 'xkm-modal';
    dialog.id = 'routingDialog';

    dialog.innerHTML = `
        <h2 style="margin-top:0">Маршрутизация</h2>

        <div class="routing-info"
             style="color:#91a9bc;font-size:13px"></div>

        <div class="routing-grid">
            <section class="routing-group">
                <h3>GeoSite — домены</h3>
                <div class="routing-domains"></div>
            </section>

            <section class="routing-group">
                <h3>GeoIP — IP-адреса</h3>
                <div class="routing-ips"></div>
            </section>
        </div>

        <div class="routing-fixed"
             style="color:#91a9bc;font-size:13px;line-height:1.9"></div>

        <div class="routing-message"
             style="margin-top:15px;min-height:20px;font-size:13px"></div>

        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px">
            <button type="button" class="routing-close">Закрыть</button>
            <button type="button" class="routing-save"
                style="background:#0878c9;color:white;border-color:#168de2">
                Применить
            </button>
        </div>
    `;

    document.body.appendChild(dialog);

    // XKM_CUSTOM_UI

    const extraStyle = document.createElement('style');
    extraStyle.textContent = `
        #routingDialog .routing-option {
            justify-content:flex-start;
        }
        #routingDialog .routing-option input {
            flex:0 0 17px;
            min-width:17px;
        }
        .routing-tabs {
            display:flex;
            gap:8px;
            margin-top:18px;
        }
        .routing-tabs .selected {
            color:#85caff;
            border-color:#168de2;
            background:#183550;
        }
        .routing-custom-grid {
            display:grid;
            grid-template-columns:1fr 1fr;
            gap:14px;
            margin:18px 0;
        }
        .routing-custom-grid textarea {
            box-sizing:border-box;
            width:100%;
            height:130px !important;min-height:110px !important;max-height:260px;
            resize:vertical;
            background:#101821;
            border:1px solid #354354;
            border-radius:6px;
            padding:10px;
            color:#e5edf5;
            font-family:monospace;
            font-size:12px;
        }
        @media(max-width:600px) {
            .routing-custom-grid {
                grid-template-columns:1fr;
            }
        }
    `;
    document.head.appendChild(extraStyle);

    const sourceGrid = dialog.querySelector('.routing-grid');

    const tabs = document.createElement('div');
    tabs.className = 'routing-tabs';

    const sourceTab = document.createElement('button');
    sourceTab.textContent = 'Источники';

    const customTab = document.createElement('button');
    customTab.textContent = 'Пользовательские правила';

    tabs.append(sourceTab, customTab);
    sourceGrid.before(tabs);

    // XKM_OPTIONS_UI

    const optionsRow = document.createElement('div');
    optionsRow.style.cssText =
        'display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:14px;font-size:13px';

    const modeSelect = document.createElement('select');
    modeSelect.style.cssText =
        'width:auto;background:#141c26;color:#e5edf5;border:1px solid #354354;border-radius:6px;padding:7px';

    modeSelect.innerHTML = `
        <option value="selective">Выборочная</option>
        <option value="foreign">Весь зарубежный трафик</option>
    `;

    const modeLabel = document.createElement('label');
    modeLabel.style.cssText = 'display:flex;align-items:center;gap:8px';
    modeLabel.append('Режим:', modeSelect);

    const asnCheckbox = document.createElement('input');
    asnCheckbox.type = 'checkbox';
    asnCheckbox.style.cssText =
        'width:17px;min-width:17px;height:17px;flex:none;accent-color:#168de2;margin:0';

    const asnTitle = document.createElement('span');
    asnTitle.textContent = 'Пользовательские ASN';

    const asnLabel = document.createElement('label');
    asnLabel.style.cssText =
        'display:flex;align-items:center;gap:8px;cursor:pointer';

    asnLabel.append(asnCheckbox, asnTitle);
    optionsRow.append(modeLabel, asnLabel);
    tabs.before(optionsRow);

    // XKM_MODE_HINT
    const modeHint = document.createElement("div");
    modeHint.style.cssText =
        "font-size:12px;color:#8da5b8;line-height:1.55;margin-top:8px;margin-bottom:12px";
    optionsRow.after(modeHint);

    function updateModeHint() {
        modeHint.textContent = modeSelect.value === "foreign"
            ? "Российские IP (по GeoIP) — напрямую, если ранее не сработало правило VPN. Остальной трафик XKeen — через VPN. Пользовательские исключения продолжают действовать."
            : "Через VPN — трафик по включённым источникам и пользовательским правилам VPN. Остальной — напрямую.";
    }

    updateModeHint();

    modeSelect.onchange = () => {
        updateModeHint();
        updateButtons();
    };
    asnCheckbox.onchange = updateButtons;

    function readOptions() {
        return {
            mode: modeSelect.value,
            asnEnabled: asnCheckbox.checked
        };
    }

    function optionsChanged() {
        const options = readOptions();

        return options.mode !== state.options.mode ||
            options.asnEnabled !== state.options.asnEnabled;
    }


    const customGrid = document.createElement('div');
    customGrid.className = 'routing-custom-grid';

    const fields = {};

    function createField(key, title, placeholder, color) {
        const panel = document.createElement('section');
        panel.className = 'routing-group';

        const heading = document.createElement('h3');
        heading.textContent = title;
        heading.style.color = color;

        const area = document.createElement('textarea');
        area.placeholder = placeholder;
        area.spellcheck = false;
        area.setAttribute('aria-label', title);
        area.oninput = updateButtons;

        fields[key] = area;

        panel.append(heading, area);
        customGrid.appendChild(panel);
    }

    createField(
        'vpnDomains', 'Домены через VPN',
        'example.org', '#49d68a'
    );
    createField(
        'directDomains', 'Домены напрямую',
        'example.net', '#7eb7e8'
    );
    createField(
        'vpnIPs', 'IP через VPN',
        '203.0.113.0/24\n2001:db8::/32', '#49d68a'
    );
    createField(
        'directIPs', 'IP напрямую',
        '198.51.100.0/24', '#7eb7e8'
    );

    sourceGrid.after(customGrid);

    function showTab(custom) {
        sourceGrid.style.display = custom ? 'none' : '';
        customGrid.style.display = custom ? '' : 'none';

        sourceTab.classList.toggle('selected', !custom);
        customTab.classList.toggle('selected', custom);
    }

    sourceTab.onclick = () => showTab(false);
    customTab.onclick = () => showTab(true);

    showTab(false);

    // XKM_ROUTING_PROFILES_UI

    const profileTab = document.createElement('button');
    profileTab.textContent = 'Профили';
    tabs.appendChild(profileTab);

    const profilePanel = document.createElement('section');
    profilePanel.className = 'routing-group';
    profilePanel.style.cssText = 'display:none;margin:18px 0';

    profilePanel.innerHTML = `
        <h3>Сохранённые профили маршрутизации</h3>

        <select class="routing-profile-select"
            style="width:100%;padding:10px;background:#101821;color:#e5edf5;border:1px solid #354354;border-radius:6px;box-sizing:border-box">
        </select>

        <div class="routing-profile-description"
             style="color:#91a9bc;font-size:13px;margin:12px 0;min-height:20px">
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="routing-profile-load">Загрузить</button>
            <button type="button" class="routing-profile-rename">Переименовать</button>
            <button type="button" class="routing-profile-delete"
                style="color:#ef6868">Удалить</button>
        </div>

        <div style="border-top:1px solid #354354;margin-top:18px;padding-top:18px">
            <button type="button" class="routing-profile-save"
                style="color:#70b7ff">＋ Сохранить текущие настройки</button>
        </div>
    `;

    customGrid.after(profilePanel);

    const profileSelect = profilePanel.querySelector('.routing-profile-select');
    const profileDescription = profilePanel.querySelector('.routing-profile-description');
    const profileLoad = profilePanel.querySelector('.routing-profile-load');
    const profileRename = profilePanel.querySelector('.routing-profile-rename');
    const profileDelete = profilePanel.querySelector('.routing-profile-delete');
    const profileSave = profilePanel.querySelector('.routing-profile-save');

    let routingProfiles = [];

    function selectedProfile() {
        return routingProfiles.find(p => p.id === profileSelect.value);
    }

    function updateProfileButtons() {
        const exists = !!selectedProfile();

        profileLoad.disabled = busy || !state || !exists;
        profileRename.disabled = busy || !exists;
        profileDelete.disabled = busy || !exists;

        profileSave.disabled = busy || !state ||
            !save.disabled;
    }

    function describeProfile() {
        const p = selectedProfile();

        if (!p) {
            profileDescription.textContent = 'Нет сохранённых профилей';
        } else {
            const count = Object.values(p.custom)
                .reduce((n, list) => n + list.length, 0);

            profileDescription.textContent =
                (p.options.mode === 'foreign'
                    ? 'Весь зарубежный'
                    : 'Выборочная') +
                ' · Источники: ' + p.enabled.length +
                ' · Свои записи: ' + count;
        }

        updateProfileButtons();
    }

    async function refreshProfiles() {
        const previous = profileSelect.value;

        const response = await fetch('routing-profiles.cgi', {
            cache:'no-store'
        });

        if (!response.ok) throw new Error('Ошибка загрузки профилей');

        const data = await response.json();
        routingProfiles = data.profiles;

        profileSelect.replaceChildren();

        for (const p of routingProfiles) {
            const option = document.createElement('option');
            option.value = p.id;
            option.textContent = p.name;
            profileSelect.appendChild(option);
        }

        if (routingProfiles.some(p => p.id === previous)) {
            profileSelect.value = previous;
        }

        describeProfile();
    }

    function showSources() {
        profilePanel.style.display = 'none';
        profileTab.classList.remove('selected');
        showTab(false);
    }

    sourceTab.onclick = showSources;

    customTab.onclick = () => {
        profilePanel.style.display = 'none';
        profileTab.classList.remove('selected');
        showTab(true);
    };

    profileTab.onclick = async () => {
        sourceGrid.style.display = 'none';
        customGrid.style.display = 'none';
        profilePanel.style.display = '';

        sourceTab.classList.remove('selected');
        customTab.classList.remove('selected');
        profileTab.classList.add('selected');

        try {
            await refreshProfiles();
            readRouting().then(header).catch(() => {});
        } catch(e) {
            message.style.color = '#ef6868';
            message.textContent = e.message;
        }
    };

    profileSelect.onchange = describeProfile;

    async function profileAction(payload) {
        if (busy) return;

        busy = true;
        updateButtons();

        try {
            const response = await fetch('routing-profiles.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify(payload)
            });

            const result = await response.json();

            if (!response.ok) throw new Error(result.message);

            await refreshProfiles();
            readRouting().then(header).catch(() => {});

            if (payload.name) {
                const p = routingProfiles.find(p => p.name === payload.name);
                if (p) profileSelect.value = p.id;
            }

            describeProfile();

            message.style.color = '#49d68a';
            message.textContent = result.message;

        } catch(e) {
            message.style.color = '#ef6868';
            message.textContent = e.message;
        } finally {
            busy = false;
            updateButtons();
        }
    }

    profileSave.onclick = async () => {
        const name = await xkmDialog.prompt('Название профиля маршрутизации');
        if (name?.trim()) {
            profileAction({action:'save', name:name.trim()});
        }
    };

    profileRename.onclick = async () => {
        const p = selectedProfile();
        if (!p) return;

        const name = await xkmDialog.prompt('Новое название профиля', p.name);
        if (name?.trim()) {
            profileAction({
                action:'rename',
                id:p.id,
                name:name.trim()
            });
        }
    };

    profileDelete.onclick = async () => {
        const p = selectedProfile();
        if (p && await xkmDialog.confirm('Удалить профиль «'+p.name+'»?')) {
            profileAction({action:'delete', id:p.id});
        }
    };

    profileLoad.onclick = () => {
        const p = selectedProfile();
        if (!p || busy) return;

        sourceGrid.querySelectorAll('input').forEach(input => {
            input.checked = p.enabled.includes(input.value);
        });

        for (const key of Object.keys(fields)) {
            fields[key].value = (p.custom[key] || []).join('\n');
        }

        modeSelect.value = p.options.mode;
        updateModeHint();
        asnCheckbox.checked = p.options.asnEnabled;

        message.style.color = '#7eb7e8';
        message.textContent = 'Профиль загружен. Для изменения маршрутизации нажмите «Применить».';

        updateButtons();
    };


    function readCustom() {
        const result = {};

        for (const [key, area] of Object.entries(fields)) {
            result[key] = [...new Set(
                area.value.split(/\r?\n/)
                    .map(s => s.trim().toLowerCase())
                    .filter(Boolean)
            )].sort();
        }

        return result;
    }

    function customChanged() {
        const values = readCustom();

        return Object.keys(fields).some(key =>
            JSON.stringify(values[key]) !==
            JSON.stringify([...(state.custom?.[key] || [])].sort())
        );
    }


    const info = dialog.querySelector('.routing-info');
    const fixed = dialog.querySelector('.routing-fixed');
    const message = dialog.querySelector('.routing-message');
    const domains = dialog.querySelector('.routing-domains');
    const ips = dialog.querySelector('.routing-ips');
    const save = dialog.querySelector('.routing-save');
    const close = dialog.querySelector('.routing-close');

    let state = null;
    let busy = false;

    function header(data) {
        const mode = data.options.mode === "foreign"
            ? "Весь зарубежный"
            : "Выборочная";

        // XKM_ACTIVE_PROFILE
        label.textContent = 'Маршрутизация: '+(data.activeProfile || mode)+
            ' · '+data.enabled.length+'/'+data.available.length;
        label.style.color = '#7eb7e8';
    }

    function selected() {
        return [...sourceGrid.querySelectorAll('input:checked')]
            .map(input => input.value);
    }

    function updateButtons() {
        const changed = state &&
            (JSON.stringify(selected()) !== JSON.stringify(state.enabled) || customChanged() || optionsChanged());

        save.disabled = busy || !changed;
        close.disabled = busy;
        updateProfileButtons();

        dialog.querySelectorAll('input,textarea,select').forEach(input => {
            input.disabled = busy;
        });
    }

    function option(source, checked, parent) {
        const row = document.createElement('label');
        row.className = 'routing-option';
        row.title = source;

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = source;
        input.checked = checked;
        input.onchange = updateButtons;

        const title = document.createElement('span');
        title.textContent = names[source] || source;

        row.append(input, title);
        parent.appendChild(row);
    }

    async function readRouting() {
        const response = await fetch('routing.cgi', {cache:'no-store'});
        if (!response.ok) throw new Error('HTTP '+response.status);
        return response.json();
    }

    async function render() {
        const data = await readRouting();
        state = data;
        modeSelect.value = data.options.mode;
        updateModeHint();
        asnCheckbox.checked = data.options.asnEnabled;
        for (const key of Object.keys(fields)) {
            fields[key].value = (data.custom?.[key] || []).join("\n");
        }
        header(data);

        domains.replaceChildren();
        ips.replaceChildren();

        for (const source of data.available) {
            const parent = (source.startsWith("ext:geoip") || source.startsWith("ext:zkeenip.dat:")) ? ips : domains;
            option(source, data.enabled.includes(source), parent);
        }

        info.textContent = 'Активные источники: '+
            data.enabled.length+' из '+data.available.length;

        const asn = data.rules.find(r => r.tag === 'custom-asn-vpn');
        asnLabel.style.display = asn ? "flex" : "none";
        asnTitle.textContent = "ASN" + (asn ? " (" + asn.ipCount + " подсетей)" : "");

        fixed.textContent = "";

        fixed.textContent +=
            'Остальные правила и политика xkeen_full сохраняются. '+
            'При применении VPN кратковременно переподключится.';

        updateButtons();
    }

    button.onclick = async () => {
        dialog.showModal();
        showSources();
        busy = true;
        state = null;
        message.textContent = 'Загрузка...';
        updateButtons();

        try {
            await render();
            message.textContent = '';
        } catch(e) {
            message.textContent = 'Ошибка: '+e.message;
            message.style.color = '#ef6868';
        } finally {
            busy = false;
            updateButtons();
        }
    };

    close.onclick = () => dialog.close();

    dialog.addEventListener('cancel', e => {
        if (busy) e.preventDefault();
    });

    save.onclick = async () => {
        if (busy || !state) return;

        const enabled = selected();

        busy = true;
        updateButtons();
        message.style.color = '#e5be63';
        message.textContent = 'Проверка и применение конфигурации...';

        try {
            const response = await fetch('routing.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify({enabled, custom:readCustom(), options:readOptions()})
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || 'Ошибка применения');
            }

            await render();

            message.style.color = '#49d68a';
            message.textContent = result.message;

        } catch(e) {
            try { await render(); } catch (_) { state = null; }
            message.style.color = '#ef6868';
            message.textContent = e.message;
        } finally {
            busy = false;
            updateButtons();
        }
    };

    readRouting().then(header).catch(() => {
        label.textContent = 'Маршрутизация: ошибка';
        label.style.color = '#ef6868';
    });
})();
