(() => {
    let data = null;
    let loading = false;
    let pending = false;
    let period = 'month';

    const zero = {up: 0, down: 0};

    function format(bytes) {
        const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
        let value = Number(bytes) || 0;
        let i = 0;

        while (value >= 1000 && i < units.length - 1) {
            value /= 1000;
            i++;
        }

        return value.toLocaleString('ru-RU', {
            maximumFractionDigits: 2
        }) + ' ' + units[i];
    }

    function formatBinary(bytes) {
        const units = ["Б", "КиБ", "МиБ", "ГиБ", "ТиБ"];
        let value = Number(bytes) || 0;
        let i = 0;
        while (value >= 1024 && i < units.length - 1) {
            value /= 1024;
            i++;
        }
        return value.toLocaleString("ru-RU", {maximumFractionDigits: 2}) + " " + units[i];
    }

    const table = document.getElementById('profiles').closest('table');
    const th = document.createElement('th');
    th.textContent = 'Трафик';
    th.style.textAlign = 'center';
    table.tHead.rows[0].insertBefore(th, table.tHead.rows[0].cells[4]);

    const panel = document.createElement('div');
    panel.style.cssText =
        'display:flex;align-items:center;gap:8px;margin-top:8px;color:#99a7b8;font-size:13px';

    const select = document.createElement('select');
    select.style.cssText =
        'background:#18232f;color:#dce7f3;border:1px solid #354354;border-radius:5px;padding:5px 8px';
    select.setAttribute('aria-label', 'Период учёта трафика');

    select.add(new Option('Сегодня', 'today'));
    select.add(new Option('Текущий месяц', 'month'));
    select.add(new Option('Всё время', 'total'));
    select.value = period;

    const summary = document.createElement('span');
    summary.textContent = 'Загрузка статистики...';

    panel.append('Трафик:', select, summary);
    document.getElementById('status').after(panel);

    function renderCell(cell) {
        if (!data) {
            cell.textContent = '—';
            return;
        }

        const traffic = data[cell.dataset.trafficProfile]?.[period] || zero;

        const directions = document.createElement('div');
        directions.style.cssText = 'font-size:11px;color:#99a7b8';
        directions.textContent =
            '↓ ' + format(traffic.down) + ' · ↑ ' + format(traffic.up);

        const total = document.createElement('div');
        total.style.cssText = 'font-weight:600;margin-top:5px';
        total.textContent = format(traffic.down + traffic.up);

        cell.replaceChildren(directions, total);
        cell.title = "Получено: " + formatBinary(traffic.down) + " | Отправлено: " + formatBinary(traffic.up) + " | Всего: " + formatBinary(traffic.down + traffic.up);
    }

    window.enableTraffic = (row, profile) => {
        const cell = row.insertCell(4);
        cell.dataset.trafficProfile = profile.name;
        cell.style.cssText = 'white-space:nowrap;text-align:center';
        renderCell(cell);
    };

    function render() {
        document.querySelectorAll('[data-traffic-profile]')
            .forEach(renderCell);

        if (!data) return;

        let up = 0, down = 0;

        for (const profile of Object.values(data)) {
            const traffic = profile[period] || zero;
            up += traffic.up;
            down += traffic.down;
        }

        summary.textContent = 'Всего: ' + format(up + down);
        summary.style.color = '#7abaff';
        summary.title = "Получено: " + formatBinary(down) + " | Отправлено: " + formatBinary(up) + " | Всего: " + formatBinary(up + down);
    }

    select.onchange = () => {
        period = select.value;
        render();
    };

    async function refresh(force = false) {
        if (loading) {
            if (force) pending = true;
            return;
        }
        if (document.hidden && !force) return;
        loading = true;

        try {
            const response = await fetch('traffic.cgi', {
                method: force ? 'POST' : 'GET',
                cache: 'no-store',
                headers: {'X-XKeen-Manager': '1'}
            });

            if (!response.ok) throw new Error(response.status);

            data = (await response.json()).profiles;
            render();
        } catch (e) {
            summary.textContent = 'Статистика недоступна';
            summary.style.color = '#f06464';
        } finally {
            loading = false;
            if (pending) {
                pending = false;
                refresh(true);
            }
        }
    }

    window.refreshTrafficNow = () => refresh(true);
    refresh();
    setInterval(refresh, 60000);

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
    });
})();
