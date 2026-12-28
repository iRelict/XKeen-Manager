(() => {
    let data = null;
    let loading = false;
    let pending = false;
    let period = 'month';

    const zero = {up: 0, down: 0};

    function format(bytes) {
        const units = [xkmT("b"), xkmT("kb"), xkmT("mb"), xkmT("gb"), xkmT("tb")];
        let value = Number(bytes) || 0;
        let i = 0;

        while (value >= 1000 && i < units.length - 1) {
            value /= 1000;
            i++;
        }

        return value.toLocaleString(xkmLocale(), {
            maximumFractionDigits: 2
        }) + ' ' + units[i];
    }

    function formatBinary(bytes) {
        const units = [xkmT("b"), xkmT("kib"), xkmT("mib"), xkmT("gib"), xkmT("tib")];
        let value = Number(bytes) || 0;
        let i = 0;
        while (value >= 1024 && i < units.length - 1) {
            value /= 1024;
            i++;
        }
        return value.toLocaleString(xkmLocale(), {maximumFractionDigits: 2}) + " " + units[i];
    }

    const table = document.getElementById('profiles').closest('table');
    const th = document.createElement('th');
    th.textContent = xkmT("traffic");
    th.style.textAlign = 'center';
    table.tHead.rows[0].insertBefore(th, table.tHead.rows[0].cells[4]);

    const panel = document.createElement('div');
    panel.className = 'xkm-traffic';

    const select = document.createElement('select');
    select.style.cssText =
        'background:#18232f;color:#dce7f3;border:1px solid #354354;border-radius:5px;padding:5px 8px;font-size:inherit';
    select.setAttribute('aria-label', xkmT("traffic_accounting_period"));

    select.add(new Option(xkmT("today"), 'today'));
    select.add(new Option(document.documentElement.lang==='ru'?'Текущая неделя':'Current week','week'));
    select.add(new Option(document.documentElement.lang==='ru'?'Последние 7 дней':'Last 7 days','last7'));
    select.add(new Option(xkmT("this_month"), 'month'));
    select.add(new Option(document.documentElement.lang==='ru'?'Последние 30 дней':'Last 30 days','last30'));
    select.add(new Option(xkmT("all_time"), 'total'));
    select.value = period;

    const summary = document.createElement('span');
    summary.textContent = xkmT("loading_traffic_statistics");

    panel.append(xkmT("traffic_2"), select, summary);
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
        cell.title = xkmT("received") + formatBinary(traffic.down) + xkmT("sent") + formatBinary(traffic.up) + xkmT("total") + formatBinary(traffic.down + traffic.up);
    }

    window.enableTraffic = (row, profile) => {
        const cell = row.insertCell(4);
        cell.dataset.trafficProfile = profile.name;
        cell.style.cssText = 'white-space:nowrap;text-align:center';
        renderCell(cell);
    };

    const periodLabel = document.createElement('small');
    periodLabel.style.cssText = 'display:block;font-weight:400';
    th.append(periodLabel);
    function render() {
        periodLabel.textContent = select.selectedOptions[0].textContent;
        document.querySelectorAll('[data-traffic-profile]')
            .forEach(renderCell);

        if (!data) return;

        let up = 0, down = 0;

        for (const profile of Object.values(data)) {
            const traffic = profile[period] || zero;
            up += traffic.up;
            down += traffic.down;
        }

        summary.textContent = xkmT("total_2") + format(up + down);
        panel.dataset.received = format(down);
        panel.dataset.sent = format(up);
        panel.dataset.ratio = String(up + down ? down * 100 / (up + down) : 0);
        panel.dataset.total = format(up + down);
        window.panelUI?.traffic();
        summary.style.color = '#7abaff';
        summary.title = xkmT("received") + formatBinary(down) + xkmT("sent") + formatBinary(up) + xkmT("total") + formatBinary(up + down);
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
            const response = await fetch('traffic.cgi?history', {
                method: force ? 'POST' : 'GET',
                cache: 'no-store',
                headers: {'X-XKeen-Manager': '1'}
            });

            if (!response.ok) throw new Error(response.status);

            const report = await response.json();
            window.xkmUsage=report;
            data = report.profiles;
            render();
        } catch (e) {
            summary.textContent = xkmT("statistics_unavailable");
            delete panel.dataset.total;
            window.panelUI?.traffic();
            summary.style.color = '#f06464';
        } finally {
            loading = false;
            if (pending) {
                pending = false;
                refresh(true);
            }
        }
    }

    window.reloadTrafficHistory = () => refresh();
    window.refreshTrafficNow = () => refresh(true);
    refresh();
    setInterval(refresh, 60000);

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
    });
})();
