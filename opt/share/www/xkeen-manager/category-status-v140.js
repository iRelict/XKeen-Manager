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
