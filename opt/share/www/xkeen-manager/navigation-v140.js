(() => {
    const header = document.querySelector('header');
    const toolbar = document.querySelector('.toolbar');
    const table = document.querySelector('.table-wrap');

    const style = document.createElement('style');

    style.textContent = `
        .xkm-nav {
            display:flex;
            gap:8px;
            border-bottom:1px solid #344050;
            margin-bottom:22px;
        }
        .xkm-nav button {
            background:transparent;
            border:0;
            border-bottom:3px solid transparent;
            border-radius:0;
            padding:13px 22px;
            font-weight:bold;
        }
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
        @media(max-width:600px) {
            .xkm-nav button {
                padding:12px 8px;
            }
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

    header.after(nav);

    let anchor = nav;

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

        for (const key of Object.keys(pages)) {
            pages[key].hidden = key !== id;
            buttons[key].classList.toggle('active', key === id);
        }

        document.dispatchEvent(
            new CustomEvent('xkm:tab', {detail:id})
        );
    };

    window.xkmNavigate('vpn');
})();
