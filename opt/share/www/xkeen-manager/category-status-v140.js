(() => {
    const labels = {
        vpn: xkmT("through_vpn"),
        direct: xkmT("direct"),
        block: xkmT("blocked"),
        system: xkmT("system_protected"),
        inactive: xkmT("disabled"),
        unknown: xkmT("status_unavailable")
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
        .xkm-category-status[data-state="vpn"] { color:#49d68a; background:#17342a; }
        .xkm-category-status[data-state="direct"] { color:#7eb7e8; background:#183047; }
        .xkm-category-status[data-state="block"] { color:#ff4545; background:#341b1b; }
        #routingDialog .routing-category-action, #routingDialog .xkm-asn select {
            color:#fff !important; color-scheme:dark; background:#171717;
        }
        #routingDialog .routing-category-action option, #routingDialog .xkm-asn select option {
            color:#fff; background:#171717;
        }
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
        element.setAttribute('aria-label', xkmT("active_category_assignment_legend"));
        for (const state of ['vpn', 'direct', 'block', 'system', 'inactive']) {
            element.appendChild(badge(state));
        }
        return element;
    }

    function active(routing) {
        const states = new Map();
        const actions = new Map([
            ['direct', 'direct'],
            ['vless-reality', 'vpn'],
            ['xkm-category-block', 'block']
        ]);
        function key(ref) {
            const [prefix, file, code] = ref.split(':');
            return [prefix, routing.sourceAliases?.[file] || file, code?.toLowerCase()].join(':');
        }
        // Process the live configuration in Xray order, including untagged rules.
        for (const rule of routing.rules) {
            const action = actions.get(rule.outbound) || 'unknown';
            for (const ref of rule.sources) {
                const id = key(ref);
                if (!states.has(id)) states.set(id, action);
            }
        }
        return {get: ref => states.get(key(ref))};
    }

    window.xkmCategoryStatus = {badge, legend, active};
})();
