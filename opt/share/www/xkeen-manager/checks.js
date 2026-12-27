let checking = false;
let cancelRequested = false;

const toolbarButtons = document.querySelectorAll('.toolbar button');
const checkAllButton = toolbarButtons[1];

checkAllButton.disabled = false;

checkAllButton.onclick = () => {
    if (checking) {
        cancelRequested = true;
        checkAllButton.textContent = xkmT("stopping");
        checkAllButton.disabled = true;
        return;
    }

    checkProfiles(
        Array.from(document.querySelectorAll('#profiles tr'),
            row => row.dataset.profile)
    );
};

async function checkRequest(name) {
    const response = await fetch('check.cgi', {
        method:'POST',
        headers:{
            'Content-Type':'application/json',
            'X-XKeen-Manager':'1'
        },
        body:JSON.stringify({name})
    });

    const result = await response.json();

    if (!response.ok) throw new Error(xkmApiMessage(result.message));
}

function enableCheckActions(row, profile) {
    row.dataset.profile = profile.name;

    const cell = row.cells[3];
    const delay = row.cells[5];
    const btn = row.cells[8].querySelector('button');

    btn.disabled = checking;
    btn.onclick = () => checkProfiles([profile.name]);

    cell.replaceChildren();

    const dot = document.createElement('span');
    dot.className = 'dot';

    let label = profile.active ? xkmT("active") : xkmT("untested");

    if (profile.active) dot.style.background = '#28df71';

    if (profile.check) {
        const c = profile.check;
        const state = c.available ? xkmT("reachable") : xkmT("unreachable");

        label = profile.active ? xkmT("active_2") + state : state;

        dot.style.background = c.available ? '#28df71' : '#f06464';

        delay.textContent = c.latency === null
            ? '—'
            : xkmNumber(c.latency) + xkmT("ms");

        const checkedAt = new Date(c.checked_at * 1000);

        cell.title = xkmT("last_independent_check") +
            checkedAt.toLocaleString(xkmLocale());

        if (Date.now() - checkedAt.getTime() > 90 * 60 * 1000) {
            dot.style.background = '#e4b83a';
            label += xkmT("stale");
        }

        delay.title = xkmT("https_request_time_through_the_profile");

        cell.append(dot, document.createTextNode(label));

        const timestamp = document.createElement('small');

        timestamp.style.cssText =
            'display:block;margin:5px 0 0 18px;font-size:11px;color:#99a7b8';

        timestamp.textContent = checkedAt.toLocaleString(xkmLocale(), {
            day:'2-digit',
            month:'2-digit',
            hour:'2-digit',
            minute:'2-digit'
        });

        cell.appendChild(timestamp);

    } else {
        cell.append(dot, document.createTextNode(label));
    }

    if (checking) {
        row.querySelectorAll('button').forEach(b => b.disabled = true);
        row.querySelectorAll('input').forEach(i => i.readOnly = true);
    }
}

async function checkProfiles(names) {
    if (checking || switching || !names.length) return;

    checking = true;
    cancelRequested = false;

    const batch = names.length > 1;

    toolbarButtons[0].disabled = true;
    toolbarButtons[2].disabled = true;

    checkAllButton.disabled = !batch;
    checkAllButton.textContent = batch
        ? xkmT("stop_checking")
        : xkmT("checking");

    const errors = [];

    try {
        for (let i = 0; i < names.length; i++) {
            if (cancelRequested) break;

            const name = names[i];

            const currentRow = Array.from(
                document.querySelectorAll('#profiles tr')
            ).find(row => row.dataset.profile === name);

            const title = currentRow
                ? currentRow.querySelector('.name').value
                : name;

            document.getElementById('status').textContent =
                xkmT("checking_2") + (i + 1) + '/' + names.length + ': ' + title;

            for (const row of document.querySelectorAll('#profiles tr')) {
                row.querySelectorAll('button').forEach(b => b.disabled = true);
                row.querySelectorAll('input').forEach(input => input.readOnly = true);

                if (row.dataset.profile === name) {
                    row.cells[8].querySelector('button').textContent =
                        xkmT("checking");
                }
            }

            try {
                await checkRequest(name);
            } catch (e) {
                errors.push(title + ': ' + e.message);
            }

            await loadProfiles();
        }
    } finally {
        await window.refreshTrafficNow?.();
        checking = false;

        toolbarButtons[0].disabled = false;
        toolbarButtons[2].disabled = false;

        checkAllButton.disabled = false;
        checkAllButton.textContent = xkmT("check_all");

        await loadProfiles();
    }

    if (errors.length) {
        await xkmDialog.alert(xkmT("diagnostic_errors") + errors.join('\n'));
    }
}

/* AUTOCHECK */
(() => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = xkmT("automatic_checks");
    button.disabled = true;
    document.querySelector('.toolbar').appendChild(button);

    let enabled = false;

    async function update(method = 'GET', body) {
        try {
            button.disabled = true;

            const response = await fetch('autocheck.cgi', {
                method,
                body,
                cache: 'no-store',
                headers: {'X-XKeen-Manager': '1'}
            });

            if (!response.ok) throw new Error(response.status);

            const data = await response.json();
            enabled = data.enabled;

            button.textContent = enabled
                ? xkmT("automatic_checks_on")
                : xkmT("automatic_checks_off");

            button.style.color = enabled ? '#28df71' : '#99a7b8';
            button.setAttribute('aria-pressed', String(enabled));
            button.title = xkmT("automatic_check_once_an_hour");
        } catch (e) {
            button.textContent = xkmT("automatic_checks_error");
        } finally {
            button.disabled = false;
        }
    }

    button.onclick = () => update('POST', enabled ? '0' : '1');
    update();
})();

/* STATUS REFRESH */
let statusRefreshing = false;

async function refreshCheckStatuses() {
    if (checking || switching || statusRefreshing || document.hidden) return;

    statusRefreshing = true;

    try {
        const response = await fetch('profiles.cgi', {cache: 'no-store'});
        if (!response.ok) return;

        const profiles = await response.json();

        if (checking || switching) return;

        const byName = new Map(profiles.map(p => [p.name, p]));
        const activeNames = new Set(profiles.filter(p => p.active).map(p => p.name));
        const displayedActive = [...document.querySelectorAll('#profiles tr.active')];
        if (activeNames.size !== displayedActive.length || displayedActive.some(row => !activeNames.has(row.dataset.profile))) {
            if (!document.activeElement?.matches('#profiles input')) await loadProfiles();
            return;
        }

        for (const row of document.querySelectorAll('#profiles tr')) {
            const profile = byName.get(row.dataset.profile);
            if (!profile) continue;

            const active = row.classList.contains('active');

            if (active !== profile.active) continue;

            const copy = row.cloneNode(true);

            copy.cells[5].textContent = '—';
            copy.cells[3].removeAttribute('title');
            copy.cells[5].removeAttribute('title');

            enableCheckActions(copy, profile);
            row.profileData=profile;

            for (const i of [3, 5]) {
                row.cells[i].replaceChildren(...copy.cells[i].childNodes);
                row.cells[i].title = copy.cells[i].title;
            }
        }
    } catch (e) {
        console.warn('Status refresh:', e);
    } finally {
        statusRefreshing = false;
    }
}

setInterval(refreshCheckStatuses, 60000);

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshCheckStatuses();
});
