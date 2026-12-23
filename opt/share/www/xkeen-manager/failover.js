(() => {
    const table = document.querySelector('#xkm-vpn .table-wrap');
    if (!table) return;

    const panel = document.createElement('details');
    panel.style.cssText = 'background:#171717;border:1px solid #333;border-radius:8px;padding:12px 16px;margin-bottom:16px';
    panel.innerHTML = `
        <summary style="cursor:pointer">${xkmT('failover_title')}</summary>
        <form style="margin-top:12px">
            <fieldset disabled style="display:flex;flex-wrap:wrap;align-items:center;gap:12px;border:0;padding:0">
                <label><input type="checkbox" name="enabled"> ${xkmT('failover_enable')}</label>
                <label>${xkmT('failover_primary')} <select name="primary"></select></label>
                <label>${xkmT('failover_reserve')} <select name="reserve"></select></label>
                <button type="submit" class="primary">${xkmT('save')}</button>
            </fieldset>
        </form>
        <p style="color:#a7bacd">${xkmT('failover_help')}</p>
        <p role="status" style="min-height:1em"></p>
        <p class="failover-state" style="color:#a7bacd;margin-bottom:0"></p>
    `;
    table.before(panel);

    const form = panel.querySelector('form');
    const fields = form.querySelector('fieldset');
    const enabled = form.elements.namedItem('enabled');
    const primary = form.elements.namedItem('primary');
    const reserve = form.elements.namedItem('reserve');
    const feedback = panel.querySelector('[role="status"]');
    const state = panel.querySelector('.failover-state');
    let names = new Map();
    let busy = false;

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

    function showStatus({config, status}) {
        if (!config.enabled) state.textContent = xkmT('failover_disabled');
        else if (!status) state.textContent = xkmT('failover_waiting_job');
        else {
            state.textContent = xkmT('failover_status_' + status.code);
            if (status.code === 'primary_failed') {
                state.append(` ${xkmNumber(status.failures)}/${xkmNumber(status.limit)}`);
            }
            if (status.lastSwitch) {
                const {primary, reserve, at} = status.lastSwitch;
                const label = `${names.get(primary) ?? primary} → ${names.get(reserve) ?? reserve}`;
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
            enabled.checked = data.config.enabled;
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

    form.onsubmit = async event => {
        event.preventDefault();
        if (busy) return;
        busy = true;
        fields.disabled = true;
        feedback.textContent = '';
        try {
            showStatus(await request({enabled: enabled.checked, primary: primary.value, reserve: reserve.value}));
            feedback.textContent = xkmT('failover_saved');
        } catch (error) {
            feedback.textContent = xkmT('failover_error') + ' ' + error.message;
        } finally {
            fields.disabled = false;
            busy = false;
        }
    };

    panel.addEventListener('toggle', () => { if (panel.open) load(); });
    setInterval(async () => {
        if (busy || fields.disabled || !panel.open || document.hidden) return;
        busy = true;
        try {
            showStatus(await request());
        } catch (error) {
            state.textContent = xkmT('failover_error') + ' ' + error.message;
        } finally {
            busy = false;
        }
    }, 60000);
})();
