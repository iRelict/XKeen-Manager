(() => {
    const labels = {
        vpn: 'Через VPN',
        direct: 'Напрямую',
        block: 'Блокируется',
        system: 'Системная (защищена)',
        inactive: 'Отключена',
        unknown: 'Статус недоступен'
    };

    const style = document.createElement('style');
    style.textContent = `
        .xkm-category-status {
            display:inline-block;
            border:1px solid currentColor;
            border-radius:4px;
            padding:1px 5px;
            font-size:12px;
            line-height:1.4;
            color:#c6ced8;
            background:#232b36;
        }
        .xkm-category-status[data-state="vpn"] { color:#9bd5ff; background:#183047; }
        .xkm-category-status[data-state="direct"] { color:#a0f0bf; background:#17342a; }
        .xkm-category-status[data-state="block"] { color:#ffb4b1; background:#40242b; }
        .xkm-category-status[data-state="system"] { color:#ffe08b; background:#302b20; }
        .xkm-category-legend {
            display:flex;
            flex-wrap:wrap;
            gap:6px;
            margin:10px 0;
        }
    `;
    document.head.appendChild(style);

    function badge(state) {
        const element = document.createElement('span');
        element.className = 'xkm-category-status';
        element.dataset.state = state;
        element.textContent = labels[state];
        return element;
    }

    function legend() {
        const element = document.createElement('div');
        element.className = 'xkm-category-legend';
        element.setAttribute('role', 'group');
        element.setAttribute('aria-label', 'Легенда действующих назначений категорий');
        for (const state of ['vpn', 'direct', 'block', 'system', 'inactive']) {
            element.appendChild(badge(state));
        }
        return element;
    }

    function active(routing) {
        const states = new Map(routing.enabled.map(ref => [ref, 'vpn']));
        for (const rule of routing.rules) {
            const tag = rule.tag;
            if (tag === 'xkm-category-direct-domain' || tag === 'xkm-category-direct-ip') {
                for (const ref of rule.sources) states.set(ref, 'direct');
            } else if (tag === 'xkm-category-block-domain' || tag === 'xkm-category-block-ip' ||
                       tag === 'xkm-category-ads-domain') {
                for (const ref of rule.sources) states.set(ref, 'block');
            }
        }
        return states;
    }

    window.xkmCategoryStatus = {badge, legend, active};
})();
