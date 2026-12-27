(() => {
    const header = document.querySelector('header');
    const toolbar = document.querySelector('.toolbar');
    const table = document.querySelector('.table-wrap');

    const style = document.createElement('style');

    style.textContent = `
        html {
            scroll-padding-top:calc(var(--xkm-header-height, 0px) + var(--xkm-actions-height, 0px) + 10px);
        }
        body {
            --xkm-gutter:clamp(10px, 2.5vw, 24px);
            padding:0 var(--xkm-gutter) 24px;
        }
        .xkm-masthead {
            position:sticky;
            top:0;
            z-index:20;
            display:grid;
            grid-template-columns:minmax(0, 1fr) auto minmax(0, 1fr);
            align-items:start;
            gap:6px 16px;
            margin:0 calc(-1 * var(--xkm-gutter));
            --header-inset:8px;
            padding:var(--header-inset) var(--xkm-gutter) 0;
            background:#090909;
            border-bottom:1px solid #344050;
        }
        .xkm-masthead > div:first-child {
            display:grid;
            justify-items:start;
            padding-bottom:var(--header-inset);
            gap:4px;
            min-width:0;
            overflow-wrap:anywhere;
        }
        .xkm-masthead h1 { margin:0; font-size:23px; }
        .xkm-masthead .manager-version { font-size:13px; }
        .xkm-masthead #status { font-size:14px; }
        .xkm-traffic {
            display:flex;
            align-items:center;
            gap:6px;
            flex-wrap:wrap;
            color:#99a7b8;
            font-size:13px;
            max-width:100%;
        }
        .xkm-masthead .language-picker { justify-self:end; }
        .xkm-nav {
            align-self:end;
            display:flex;
            justify-content:center;
            gap:6px;
        }
        .xkm-nav button {
            background:transparent;
            border:0;
            border-bottom:3px solid transparent;
            border-radius:0;
            padding:10px 22px;
            font-weight:bold;
        }
        .xkm-page:not(#xkm-routing) { padding-top:16px; }
        .xkm-nav button.active {
            color:#85caff;
            background:#183047;
            border-bottom-color:#2996f3;
        }
        .xkm-page[hidden] {
            display:none !important;
        }
        #xkm-vpn .toolbar {
            justify-content:flex-end;
            margin-bottom:18px;
        }
        @media(max-width:1120px) {
            .xkm-masthead h1 { font-size:19px; }
            .xkm-nav button { padding:9px 12px; }
        }
        @media(max-width:1000px) {
            .xkm-masthead { grid-template-columns:minmax(0,1fr) auto; gap:4px 8px; --header-inset:6px; }
            .xkm-masthead > div:first-child { display:contents; }
            .xkm-masthead .language-picker { grid-column:2; grid-row:1; }
            .xkm-masthead h1 { font-size:18px; }
            .xkm-masthead #status { font-size:13px; overflow-wrap:anywhere; }
            .xkm-masthead #status, .xkm-traffic, .xkm-nav { grid-column:1/-1; }
            .xkm-nav { gap:0; }
            .xkm-nav button {
                padding:8px 5px;
                font-size:clamp(11px, 3.4vw, 14px);
                white-space:normal;
            }
        }
        @media(min-width:600px) and (max-width:1000px) {
            .xkm-masthead { grid-template-columns:auto minmax(0,1fr) auto; gap:4px 16px; }
            .xkm-masthead .language-picker { grid-column:3; }
            .xkm-masthead #status { grid-column:1; align-self:center; max-width:40vw; }
            .xkm-masthead .xkm-traffic { grid-column:2/-1; }
            .xkm-nav button { padding-inline:16px; }
        }
        @media(max-width:420px) {
            .xkm-masthead .language-picker span { display:none; }
            .xkm-masthead .xkm-traffic { font-size:12px; }
            .xkm-masthead .xkm-traffic select { padding:4px; font-size:12px; }
        }
        @media(max-height:500px) {
            .xkm-masthead { --header-inset:4px; row-gap:3px; }
            .xkm-masthead > div:first-child { gap:2px; }
            .xkm-masthead h1 { font-size:17px; }
            .xkm-masthead .xkm-traffic select { padding:3px; }
            .xkm-nav button { padding-block:6px; }
        }
    `;

    document.head.appendChild(style);

    const nav = document.createElement('nav');
    nav.className = 'xkm-nav';
    const pages = {};
    const buttons = {};

    const sections = [
        ['vpn', xkmT("vpn_profiles")],
        ['routing', xkmT("routing")],
        ['sources', xkmT("sources")]
    ];

    header.classList.add('xkm-masthead');
    header.querySelector('.language-picker').before(nav);

    // Keep sticky controls and in-page links aligned after the status or language wraps.
    const measure = () => {
        const root = document.documentElement.style;
        const actions = pages.routing.querySelector('.xkm-routing-actions');
        root.setProperty('--xkm-header-height', header.offsetHeight + 'px');
        root.setProperty('--xkm-actions-height', (actions?.offsetHeight || 0) + 'px');
    };
    const observer = new ResizeObserver(measure);
    observer.observe(header);

    let anchor = header;

    for (const [id, title] of sections) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = title;

        const page = document.createElement('section');
        page.id = 'xkm-' + id;
        page.className = 'xkm-page';
        page.hidden = true;

        anchor.after(page);
        anchor = page;

        nav.appendChild(button);

        pages[id] = page;
        buttons[id] = button;

        button.onclick = () => window.xkmNavigate(id);
    }

    pages.vpn.append(toolbar, table);

    window.xkmNavigate = id => {
        if (!pages[id]) return;

        const changed = pages[id].hidden;
        for (const key of Object.keys(pages)) {
            pages[key].hidden = key !== id;
            buttons[key].classList.toggle('active', key === id);
            if (pages[key].hidden) buttons[key].removeAttribute('aria-current');
            else buttons[key].setAttribute('aria-current', 'page');
        }

        if (changed) window.scrollTo(0, 0);
        const actions = pages[id].querySelector('.xkm-routing-actions');
        if (actions) observer.observe(actions);
        measure();
        document.dispatchEvent(
            new CustomEvent('xkm:tab', {detail:id})
        );
    };

    window.xkmNavigate('vpn');
})();
