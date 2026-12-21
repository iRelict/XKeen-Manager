let checking = false;
let cancelRequested = false;

const toolbarButtons = document.querySelectorAll('.toolbar button');
const checkAllButton = toolbarButtons[1];

checkAllButton.disabled = false;

checkAllButton.onclick = () => {
    if (checking) {
        cancelRequested = true;
        checkAllButton.textContent = 'Остановка...';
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

    if (!response.ok) throw new Error(result.message);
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

    let label = profile.active ? 'Активен' : 'Не проверен';

    if (profile.active) dot.style.background = '#28df71';

    if (profile.check) {
        const c = profile.check;
        const state = c.available ? 'Доступен' : 'Недоступен';

        label = profile.active ? 'Активен · ' + state : state;

        dot.style.background = c.available ? '#28df71' : '#f06464';

        delay.textContent = c.latency === null
            ? '—'
            : c.latency + ' мс';

        const checkedAt = new Date(c.checked_at * 1000);

        cell.title = 'Последняя независимая проверка: ' +
            checkedAt.toLocaleString('ru-RU');

        if (Date.now() - checkedAt.getTime() > 90 * 60 * 1000) {
            dot.style.background = '#e4b83a';
            label += ' (устар.)';
        }

        delay.title = 'Время HTTPS-запроса через профиль';

        cell.append(dot, document.createTextNode(label));

        const timestamp = document.createElement('small');

        timestamp.style.cssText =
            'display:block;margin:5px 0 0 18px;font-size:11px;color:#99a7b8';

        timestamp.textContent = checkedAt.toLocaleString('ru-RU', {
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
        ? 'Остановить проверку'
        : 'Проверяется...';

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
                '⏳ Проверка ' + (i + 1) + '/' + names.length + ': ' + title;

            for (const row of document.querySelectorAll('#profiles tr')) {
                row.querySelectorAll('button').forEach(b => b.disabled = true);
                row.querySelectorAll('input').forEach(input => input.readOnly = true);

                if (row.dataset.profile === name) {
                    row.cells[8].querySelector('button').textContent =
                        'Проверяется...';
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
        checkAllButton.textContent = 'Проверить все';

        await loadProfiles();
    }

    if (errors.length) {
        alert('Ошибки диагностики:\n' + errors.join('\n'));
    }
}

/* AUTOCHECK */
(() => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Автопроверка...';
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
                ? '● Автопроверка: Вкл.'
                : '○ Автопроверка: Выкл.';

            button.style.color = enabled ? '#28df71' : '#99a7b8';
            button.setAttribute('aria-pressed', String(enabled));
            button.title = 'Автоматическая проверка раз в час';
        } catch (e) {
            button.textContent = 'Автопроверка: ошибка';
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

        for (const row of document.querySelectorAll('#profiles tr')) {
            const profile = byName.get(row.dataset.profile);
            if (!profile) continue;

            const active = row.cells[9].querySelector('button')
                ?.textContent.trim() === 'Отключить';

            if (active !== profile.active) continue;

            const copy = row.cloneNode(true);

            copy.cells[5].textContent = '—';
            copy.cells[3].removeAttribute('title');
            copy.cells[5].removeAttribute('title');

            enableCheckActions(copy, profile);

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
