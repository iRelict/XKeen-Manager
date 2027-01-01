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
        .xkm-failover .strategy-help, .xkm-failover .apply-help { flex-basis:100%; }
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
                <label>${xkmT('failover_strategy')}
                    <span class="strategy-choice">
                    <select name="strategy">
                        <option value="fixed">${xkmT('failover_fixed')}</option>
                        <option value="preferred">${xkmT('failover_preferred')}</option>
                        <option value="fastest">${xkmT('failover_fastest')}</option>
                    </select>
                    <span aria-hidden="true"></span>
                    </span>
                </label>
                <label class="reserve-choice">${xkmT('failover_reserve')} <select name="reserve"></select></label>
                <p class="strategy-help"></p>
                <label class="failOption17">${xkmT('failover_switch')}
                    <button type="button" class="xkm-failover-toggle" aria-label="${xkmT('failover_switch')}" aria-pressed="false">${xkmT('failover_turn_on')}</button>
                </label>
                <label class="failOption17">${xkmT('failover_auto_return')}
                    <button type="button" class="xkm-failover-toggle" name="autoReturn" aria-label="${xkmT('failover_auto_return')}" aria-pressed="false" disabled>${xkmT('failover_turn_on')}</button>
                </label>
                <p class="failover-help" hidden>${xkmT('failover_return_help')}</p>
                <p class="apply-help">${xkmT('failover_apply_help')}</p>
                <button type="submit" class="primary">${xkmT('failover_save_choice')}</button>
            </fieldset>
        </form>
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
    const strategy = form.elements.namedItem('strategy');
    const submit = form.querySelector('button[type=submit]');
    let retryApply = false;
    function pairChanged() {
        const pair = selectedPair();
        return pair.primary !== (saved.primary || '') || pair.reserve !== (saved.reserve || '') ||
            pair.strategy !== (saved.strategy || 'fixed');
    }
    function updateSave() {
        submit.disabled = !retryApply && !pairChanged();
    }
    form.addEventListener('change', () => {
        feedback.textContent = '';
        updateSave();
    });
    function updateStrategy() {
        const fastest = strategy.value === 'fastest';
        strategy.nextElementSibling.textContent = strategy.selectedOptions[0]?.text || '';
        panel.querySelector('.reserve-choice').hidden = fastest;
        reserve.disabled = fastest;
        panel.querySelector('.strategy-help').textContent = xkmT('failover_' + strategy.value + '_help');
    }
    strategy.onchange = updateStrategy;
    function selectedPair() {
        return {primary:primary.value, strategy:strategy.value,
            reserve:strategy.value === 'fastest' ? '' : reserve.value};
    }
    function fill(config) {
        setProfiles(primary, config.primary);
        setProfiles(reserve, config.reserve);
        strategy.value = config.strategy || 'fixed';
        updateStrategy();
    }
    const feedback = panel.querySelector('[role="status"]');
    const state = panel.querySelector('.failover-state');
    let names = new Map();
    let busy = false;
    let saved = {enabled: false, primary: '', reserve: ''};

    window.xkmPaintFailoverRoles = () => {
        for (const row of table.querySelectorAll('#profiles tr')) {
            const id = row.dataset.profile;
            const automatic = row.classList.contains('active') && panel.liveStatus?.activeReserve === id;
            const backup = saved.reserve === id || (saved.strategy === 'fastest' && automatic);
            const alternate = saved.strategy === 'preferred' && automatic && !backup;
            const role = saved.enabled && (saved.primary === id ? 'primary' : backup ? 'reserve' : alternate && 'alternate');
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
        updateSave();
        panel.dataset.primary = config.primary || '';
        panel.dataset.strategy = config.strategy || 'fixed';
        publishStatus(status);
        panel.dataset.enabled = String(config.enabled);
        panel.dataset.autoReturn = String(config.enabled && config.autoReturn === true);
        toggle.setAttribute('aria-pressed', String(config.enabled));
        toggle.textContent = xkmT(config.enabled ? 'failover_turn_off' : 'failover_turn_on');
        autoReturn.disabled = !config.enabled;
        panel.querySelector('.failover-help').hidden = !(config.enabled && config.autoReturn);
        autoReturn.setAttribute('aria-pressed', String(config.autoReturn === true));
        autoReturn.textContent = xkmT(config.autoReturn ? 'failover_turn_off' : 'failover_turn_on');
        window.xkmPaintFailoverRoles();
        if (!config.enabled) state.textContent = '';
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
            fill(data.config);
            showStatus(data);
            fields.disabled = false;
        } catch (error) {
            feedback.textContent = xkmT('failover_error') + ' ' + error.message;
        } finally {
            busy = false;
        }
    }

    async function applySelection(config) {
        const profiles = await readProfiles();
        const first = [config.primary, config.reserve].filter(Boolean);
        const ids = profiles.map(p => p.name);
        if (!first.every(id => ids.includes(id))) throw new Error(xkmT('failover_status_profile_missing'));
        const connect = !profiles.some(p => p.name === config.primary && p.active);
        if (first.some((id,i) => ids[i] !== id)) {
            const order = [...first, ...ids.filter(id => !first.includes(id))];
            await metadataRequest({action:'order', order});
            if (!connect) await loadProfiles();
        }
        if (connect) {
            if (switching || checking || vpnTransition) throw new Error(xkmT('notification_busy'));
            // Reuse the normal connection flow, including cancellation and live verification.
            panel.closest('dialog[open]')?.close();
            await switchProfile(config.primary);
        }
    }

    async function save(config, apply = false) {
        if (busy) return;
        if (apply && (moving || switching || checking || vpnTransition)) {
            feedback.textContent = xkmT('notification_busy');
            return;
        }
        if ((config.enabled || apply) && config.strategy === 'fastest' && (!config.primary || names.size < 2)) {
            feedback.textContent = xkmT('failover_choose_main');
            return;
        }
        if ((config.enabled || apply) && config.strategy !== 'fastest' && (!config.primary || !config.reserve || config.primary === config.reserve)) {
            feedback.textContent = xkmT('failover_choose_pair');
            return;
        }
        busy = true;
        fields.disabled = true;
        feedback.textContent = '';
        try {
            const data = await request(config);
            retryApply = false;
            fill(data.config);
            showStatus(data);
            if (apply) {
                try {
                    await applySelection(data.config);
                } catch (error) {
                    retryApply = true;
                    updateSave();
                    feedback.textContent = xkmT('failover_partial') + ' ' + error.message;
                    return;
                }
            }
            feedback.textContent = xkmT('failover_saved');
        } catch (error) {
            feedback.textContent = xkmT('failover_error') + ' ' + error.message;
        } finally {
            fields.disabled = false;
            busy = false;
        }
    }

    toggle.onclick = () => saved.enabled ? save({...saved, enabled: false, autoReturn: false}) :
        save({enabled: true, ...selectedPair()}, true);

    autoReturn.onclick = () => {
        if (pairChanged()) {
            feedback.textContent = xkmT('failover_save_pair');
            return;
        }
        save({...saved, autoReturn: !saved.autoReturn});
    };

    form.onsubmit = event => {
        event.preventDefault();
        if (fields.disabled || submit.disabled) return;
        save({enabled: saved.enabled, ...selectedPair(), autoReturn: !!saved.autoReturn}, true);
    };

    // Disable the fields before the first interaction. A delayed toggle event
    // can otherwise overwrite a selection made just after opening the drawer.
    new MutationObserver(() => { if (panel.open) load(); }).observe(panel, {attributes:true, attributeFilter:['open']});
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
