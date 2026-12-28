(() => {
    const table = document.querySelector('#xkm-vpn .table-wrap');
    if (!table) return;

    const style = document.createElement('style');
    style.textContent = `
        .xkm-failover { background:#171717; border:1px solid #333; border-radius:8px; padding:14px 16px; margin-bottom:16px; }
        .xkm-failover summary { cursor:pointer; font-weight:600; }
        .xkm-failover-fields { display:flex; flex-wrap:wrap; align-items:end; gap:12px; border:0; margin:14px 0 0; padding:0; min-width:0; }
        .xkm-failover-fields label { display:grid; gap:5px; min-width:0; max-width:100%; }
        .xkm-failover-fields select, .xkm-failover-fields button { box-sizing:border-box; min-height:40px; margin:0; }
        .xkm-failover-fields select { width:min(14rem, 100%); color:#f0f3f6; background:#202020; border:1px solid #4d555e; border-radius:6px; padding:6px 10px; color-scheme:dark; }
        .xkm-failover-toggle { background:#2b3035; color:#e4e9ef; border-color:#505a63; }
        .xkm-failover-toggle[aria-pressed="true"] { background:#155336; border-color:#42b87d; color:#e0ffec; }
        .xkm-failover-toggle:focus-visible { outline:2px solid #8ccaff; outline-offset:2px; }
        .xkm-failover p { margin:10px 0 0; color:#a7bacd; }
        .xkm-failover p:empty { display:none; }
        .xkm-failover-role { display:table; margin:4px 0 0; padding:2px 6px; border:1px solid #388e64; border-radius:4px; background:#163225; color:#80e7ac; font-size:12px; }
        #profiles tr[data-failover-role] .name { color:#80e7ac; border-color:#388e64; }
    `;
    document.head.append(style);

    const panel = document.createElement('details');
    panel.className = 'xkm-failover';
    panel.innerHTML = `
        <summary>${xkmT('failover_title')}</summary>
        <form>
            <fieldset class="xkm-failover-fields" disabled>
                <label>${xkmT('failover_primary')} <select name="primary"></select></label>
                <label>${xkmT('failover_reserve')} <select name="reserve"></select></label>
                <button type="button" class="xkm-failover-toggle" aria-pressed="false">${xkmT('failover_turn_on')}</button>
                <label>${xkmT('failover_auto_return')}
                    <button type="button" class="xkm-failover-toggle" name="autoReturn" aria-pressed="false" disabled>${xkmT('failover_turn_on')}</button>
                </label>
                <button type="submit" class="primary">${xkmT('save')}</button>
            </fieldset>
        </form>
        <p>${xkmT('failover_help')}</p>
        <p>${xkmT('failover_return_help')}</p>
        <p role="status"></p>
        <p class="failover-state"></p>
    `;
    table.before(panel);

    const form = panel.querySelector('form');
    const fields = form.querySelector('fieldset');
    const toggle = form.querySelector('.xkm-failover-toggle');
    const autoReturn = form.elements.namedItem('autoReturn');
    const primary = form.elements.namedItem('primary');
    const reserve = form.elements.namedItem('reserve');
    const feedback = panel.querySelector('[role="status"]');
    const state = panel.querySelector('.failover-state');
    let names = new Map();
    let busy = false;
    let saved = {enabled: false, primary: '', reserve: ''};

    window.xkmPaintFailoverRoles = () => {
        for (const row of table.querySelectorAll('#profiles tr')) {
            const role = saved.enabled && ['primary', 'reserve'].find(key => saved[key] === row.dataset.profile);
            if (role) row.dataset.failoverRole = role;
            else delete row.dataset.failoverRole;
            let badge = row.querySelector('.xkm-failover-role');
            if (!role) {
                badge?.remove();
                continue;
            }
            const label = row.querySelector('.name');
            if (!label) continue;
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'xkm-failover-role';
                (row.querySelector('.profile-tags') || label).after(badge);
            }
            badge.textContent = xkmT('failover_role_' + role);
        }
    };

    async function request(config) {
        const response = await fetch('failover.cgi', {
            method: config ? 'POST' : 'GET', cache: 'no-store',
            headers: {'X-XKeen-Manager': '1', 'Content-Type': 'application/json'},
            body: config && JSON.stringify(config)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(xkmApiMessage(data.message) || String(response.status));
        return data;
    }

    function publishStatus(status) {
        panel.liveStatus = status;
        // Trigger a tile refresh only when the visible status changes.
        const key = [status?.code, status?.failures, status?.successes, status?.limit, status?.recoveryLimit].join(':');
        if (panel.dataset.live !== key) panel.dataset.live = key;
    }

    function showStatus({config, status}) {
        saved = config;
        publishStatus(status);
        panel.dataset.enabled = String(config.enabled);
        panel.dataset.autoReturn = String(config.enabled && config.autoReturn === true);
        toggle.setAttribute('aria-pressed', String(config.enabled));
        toggle.textContent = xkmT(config.enabled ? 'failover_turn_off' : 'failover_turn_on');
        autoReturn.disabled = !config.enabled;
        autoReturn.setAttribute('aria-pressed', String(config.autoReturn === true));
        autoReturn.textContent = xkmT(config.autoReturn ? 'failover_turn_off' : 'failover_turn_on');
        window.xkmPaintFailoverRoles();
        if (!config.enabled) state.textContent = xkmT('failover_disabled');
        else if (!status) state.textContent = xkmT('failover_waiting_job');
        else {
            state.textContent = xkmT('failover_status_' + status.code);
            if (status.code === 'primary_failed') {
                state.append(` ${xkmNumber(status.failures)}/${xkmNumber(status.limit)}`);
            }
            if (status.code === 'recovering') {
                state.append(` ${xkmNumber(status.successes)}/${xkmNumber(status.recoveryLimit)}`);
            }
            if (status.at && ['primary_failed', 'recovering', 'recovery_failed', 'recovery_error'].includes(status.code)) {
                state.append(document.createElement('br'), xkmT('failover_result_time') + ' ' +
                    new Date(status.at * 1000).toLocaleTimeString(xkmLocale()));
            }
            if (config.autoReturn && status.nextProbe) {
                const time = new Date(status.nextProbe * 1000).toLocaleTimeString(xkmLocale(),
                    {hour:'2-digit', minute:'2-digit'});
                state.append(document.createElement('br'), xkmT('failover_next_check') + ' ' + time);
            }
            if (status.lastSwitch) {
                const {primary, reserve, at, direction} = status.lastSwitch;
                const [from, to] = direction === 'return' ? [reserve, primary] : [primary, reserve];
                const label = `${names.get(from) ?? from} → ${names.get(to) ?? to}`;
                state.append(document.createElement('br'), xkmT('failover_last_switch') + ' ' + label + ' · ' +
                    new Date(at * 1000).toLocaleString(xkmLocale()));
            }
        }
    }

    function setProfiles(select, selected) {
        select.replaceChildren(new Option(xkmT('failover_choose'), ''));
        for (const [id, title] of names) select.add(new Option(title, id));
        if (selected && !names.has(selected)) select.add(new Option(selected, selected));
        select.value = selected;
    }

    async function load() {
        if (busy) return;
        busy = true;
        fields.disabled = true;
        feedback.textContent = '';
        try {
            const [data, response] = await Promise.all([request(), fetch('profiles.cgi', {cache: 'no-store'})]);
            if (!response.ok) throw new Error(response.status);
            const profiles = await response.json();
            names = new Map(profiles.map(profile => [profile.name, profile.title || profile.name]));
            setProfiles(primary, data.config.primary);
            setProfiles(reserve, data.config.reserve);
            showStatus(data);
            fields.disabled = false;
        } catch (error) {
            feedback.textContent = xkmT('failover_error') + ' ' + error.message;
        } finally {
            busy = false;
        }
    }

    async function save(config) {
        if (busy) return;
        if (config.enabled && (!config.primary || !config.reserve || config.primary === config.reserve)) {
            feedback.textContent = xkmT('failover_choose_pair');
            return;
        }
        busy = true;
        fields.disabled = true;
        feedback.textContent = '';
        try {
            const data = await request(config);
            setProfiles(primary, data.config.primary);
            setProfiles(reserve, data.config.reserve);
            showStatus(data);
            feedback.textContent = xkmT('failover_saved');
        } catch (error) {
            feedback.textContent = xkmT('failover_error') + ' ' + error.message;
        } finally {
            fields.disabled = false;
            busy = false;
        }
    }

    toggle.onclick = () => saved.enabled ? save({...saved, enabled: false, autoReturn: false}) :
        save({enabled: true, primary: primary.value, reserve: reserve.value});

    autoReturn.onclick = () => {
        if (primary.value !== saved.primary || reserve.value !== saved.reserve) {
            feedback.textContent = xkmT('failover_save_pair');
            return;
        }
        save({...saved, autoReturn: !saved.autoReturn});
    };

    form.onsubmit = event => {
        event.preventDefault();
        save({enabled: saved.enabled, primary: primary.value, reserve: reserve.value, autoReturn: !!saved.autoReturn});
    };

    panel.addEventListener('toggle', () => { if (panel.open) load(); });
    load();
    let polling = false;
    async function pollStatus() {
        if (busy || polling || document.hidden) return;
        if (!panel.open && document.querySelector('#xkm-vpn')?.hidden) return;
        if (fields.disabled) return load();
        if (!panel.open && !saved.enabled) return;
        const previous = saved;
        polling = true;
        try {
            const data = await request();
            if (!busy && saved === previous) showStatus(data);
        } catch (error) {
            if (busy || saved !== previous) return;
            publishStatus({code:'unavailable'});
            state.textContent = xkmT('failover_error') + ' ' + error.message;
        } finally {
            polling = false;
        }
    }
    setInterval(pollStatus, 10000);
    document.addEventListener('visibilitychange', pollStatus);
    document.addEventListener('xkm:tab', e => { if (e.detail === 'vpn') pollStatus(); });
})();
