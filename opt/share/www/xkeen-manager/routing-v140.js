(() => {
    const status = document.getElementById('status');
    if (!status) return;
    const categoryStatus = window.xkmCategoryStatus;
    const datReference = window.xkmDatReference;

    const names = {
        'ext:geosite_refilter.dat:refilter': 'Refilter',
        'ext:zkeen.dat:domains': xkmT("zkeen_domains"),
        'ext:zkeen.dat:other': xkmT("zkeen_other"),
        'ext:zkeen.dat:politic': xkmT("zkeen_politic"),
        'ext:zkeen.dat:youtube': 'Zkeen — YouTube',
        'ext:geoip_refilter.dat:refilter': 'Refilter',
        'ext:geoip_zkeenip.dat:youtube': 'YouTube',
        'ext:geoip_zkeenip.dat:meta': 'Meta',
        'ext:geoip_zkeenip.dat:telegram': 'Telegram',
        'ext:geoip_zkeenip.dat:discord': 'Discord'
    };

    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;gap:10px;margin-top:8px;font-size:13px;color:#8da2b5';

    const label = document.createElement('span');
    label.textContent = xkmT("routing_loading");

    const button = document.createElement('button');
    button.textContent = xkmT("configure");
    button.style.cssText = 'padding:5px 10px;font-size:12px';

    bar.append(label, button);
    status.after(bar);

    const style = document.createElement('style');
    style.textContent = `
        #routingDialog::backdrop {
            background:rgba(0,0,0,.65);
        }
        #routingDialog {
            background:#181f2a;
            color:#e5edf5;
            border:1px solid #354354;
            border-radius:12px;
            padding:24px;
            width:670px;
            max-width:90vw;
            max-height:85vh;
            box-sizing:border-box;
        }
        .routing-grid {
            display:grid;
            grid-template-columns:1fr 1fr;
            gap:16px;
            margin:18px 0;
        }
        .routing-group {
            border:1px solid #354354;
            background:#141c26;
            border-radius:8px;
            padding:15px;
        }
        .routing-group h3 {
            margin:0 0 12px;
            color:#7eb7e8;
            font-size:15px;
        }
        .routing-option {
            display:flex;
            align-items:center;
            gap:10px;
            padding:9px 0;
            justify-content:space-between;
        }
        .routing-option[hidden] { display:none; }
        .routing-category-description {
            color:#c6ced8;
            font-size:12px;
            margin:3px 0;
        }
        @media(max-width:600px) {
            .routing-grid {
                grid-template-columns:1fr;
            }
        }
    `;
    document.head.appendChild(style);

    const dialog = document.createElement('section');
    dialog.id = 'routingDialog';

    dialog.innerHTML = `
        <h2 style="margin-top:0">${xkmT("routing")}</h2>

        <div class="routing-info"
             style="color:#91a9bc;font-size:13px"></div>

        <div class="routing-grid">
            <section class="routing-group">
                <h3>${xkmT("geosite_domains")}</h3>
                <div class="routing-domains"></div>
            </section>

            <section class="routing-group">
                <h3>${xkmT("geoip_ip_addresses")}</h3>
                <div class="routing-ips"></div>
            </section>
        </div>

        <div class="routing-fixed"
             style="color:#91a9bc;font-size:13px;line-height:1.9"></div>

        <div class="routing-message"
             style="margin-top:15px;min-height:20px;font-size:13px"></div>

        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px">
            <button type="button" class="routing-close">${xkmT("close")}</button>
            <button type="button" class="routing-save"
                style="background:#0878c9;color:white;border-color:#168de2">
                ${xkmT("apply")}
            </button>
        </div>
    `;

    document.getElementById('xkm-routing').appendChild(dialog);

    // XKM_CUSTOM_UI

    const extraStyle = document.createElement('style');
    extraStyle.textContent = `
        .routing-tabs {
            display:flex;
            gap:8px;
            margin-top:18px;
        }
        .routing-tabs .selected {
            color:#85caff;
            border-color:#168de2;
            background:#183550;
        }
        .routing-custom-grid {
            display:grid;
            grid-template-columns:1fr 1fr;
            gap:14px;
            margin:18px 0;
        }
        .routing-custom-grid textarea {
            box-sizing:border-box;
            width:100%;
            height:130px !important;min-height:110px !important;max-height:260px;
            resize:vertical;
            background:#101821;
            border:1px solid #354354;
            border-radius:6px;
            padding:10px;
            color:#e5edf5;
            font-family:monospace;
            font-size:12px;
        }
        @media(max-width:600px) {
            .routing-custom-grid {
                grid-template-columns:1fr;
            }
        }
    `;
    document.head.appendChild(extraStyle);

    const sourceGrid = dialog.querySelector('.routing-grid');

    const tabs = document.createElement('div');
    tabs.className = 'routing-tabs';

    const sourceTab = document.createElement('button');
    sourceTab.textContent = xkmT("sources");

    const customTab = document.createElement('button');
    customTab.textContent = xkmT("custom_rules");

    tabs.append(sourceTab, customTab);
    sourceGrid.before(tabs);

    // XKM_OPTIONS_UI

    const optionsRow = document.createElement('div');
    optionsRow.style.cssText =
        'display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:14px;font-size:13px';

    const modeSelect = document.createElement('select');
    modeSelect.style.cssText =
        'width:auto;background:#141c26;color:#e5edf5;border:1px solid #354354;border-radius:6px;padding:7px';

    modeSelect.innerHTML = `
        <option value="selective">${xkmT("selective")}</option>
        <option value="foreign">${xkmT("all_foreign_traffic")}</option>
    `;

    const modeLabel = document.createElement('label');
    modeLabel.style.cssText = 'display:flex;align-items:center;gap:8px';
    modeLabel.append(xkmT("mode"), modeSelect);

    const asnCheckbox = document.createElement('input');
    asnCheckbox.type = 'checkbox';
    asnCheckbox.style.cssText =
        'width:17px;min-width:17px;height:17px;flex:none;accent-color:#168de2;margin:0';

    const asnTitle = document.createElement('span');
    asnTitle.textContent = xkmT("custom_asns");

    const asnLabel = document.createElement('label');
    asnLabel.style.cssText =
        'display:flex;align-items:center;gap:8px;cursor:pointer';

    asnLabel.append(asnCheckbox, asnTitle);
    optionsRow.append(modeLabel, asnLabel);
    tabs.before(optionsRow);

    // XKM_MODE_HINT
    const modeHint = document.createElement("div");
    modeHint.style.cssText =
        "font-size:12px;color:#8da5b8;line-height:1.55;margin-top:8px;margin-bottom:12px";
    optionsRow.after(modeHint);

    function updateModeHint() {
        modeHint.textContent = modeSelect.value === "foreign"
            ? xkmT("foreign_traffic_goes_through_vpn_direct_and_block_categ")
            : xkmT("block_and_direct_categories_take_priority_over_vpn_cate");
    }

    updateModeHint();

    modeSelect.onchange = () => {
        updateModeHint();
        updateButtons();
    };
    asnCheckbox.onchange = updateButtons;

    function readOptions() {
        return {
            mode: modeSelect.value,
            asnEnabled: asnCheckbox.checked
        };
    }

    const customGrid = document.createElement('div');
    customGrid.className = 'routing-custom-grid';

    const fields = {};

    function createField(key, title, placeholder, color) {
        const panel = document.createElement('section');
        panel.className = 'routing-group';

        const heading = document.createElement('h3');
        heading.textContent = title;
        heading.style.color = color;

        const area = document.createElement('textarea');
        area.placeholder = placeholder;
        area.spellcheck = false;
        area.setAttribute('aria-label', title);
        area.oninput = updateButtons;

        fields[key] = area;

        panel.append(heading, area);
        customGrid.appendChild(panel);
    }

    createField(
        'vpnDomains', xkmT("domains_through_vpn"),
        'example.org', '#49d68a'
    );
    createField(
        'directDomains', xkmT("direct_domains"),
        'example.net', '#7eb7e8'
    );
    createField(
        'vpnIPs', xkmT("ips_through_vpn"),
        '203.0.113.0/24\n2001:db8::/32', '#49d68a'
    );
    createField(
        'directIPs', xkmT("direct_ips"),
        '198.51.100.0/24', '#7eb7e8'
    );

    createField(
        'blockDomains', xkmT("blocked_domains"),
        'example.com', '#ffb4b1'
    );
    createField(
        'blockIPs', xkmT("blocked_ips"),
        '192.0.2.0/24\n2001:db8:1::/48', '#ffb4b1'
    );

    sourceGrid.after(customGrid);

    function showTab(custom) {
        sourceGrid.style.display = custom ? 'none' : '';
        customGrid.style.display = custom ? '' : 'none';

        sourceTab.classList.toggle('selected', !custom);
        customTab.classList.toggle('selected', custom);
    }

    sourceTab.onclick = () => showTab(false);
    customTab.onclick = () => showTab(true);

    showTab(false);

    // XKM_ROUTING_PROFILES_UI

    const profileTab = document.createElement('button');
    profileTab.textContent = xkmT("profiles");
    tabs.appendChild(profileTab);

    const profilePanel = document.createElement('section');
    profilePanel.className = 'routing-group';
    profilePanel.style.cssText = 'display:none;margin:18px 0';

    profilePanel.innerHTML = `
        <h3>${xkmT("saved_routing_profiles")}</h3>

        <select class="routing-profile-select"
            style="width:100%;padding:10px;background:#101821;color:#e5edf5;border:1px solid #354354;border-radius:6px;box-sizing:border-box">
        </select>

        <div class="routing-profile-description"
             style="color:#91a9bc;font-size:13px;margin:12px 0;min-height:20px">
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="routing-profile-load">${xkmT("load")}</button>
            <button type="button" class="routing-profile-update" disabled>${xkmT("update_profile")}</button>
            <button type="button" class="routing-profile-rename">${xkmT("rename")}</button>
            <button type="button" class="routing-profile-delete"
                style="color:#ef6868">${xkmT("delete")}</button>
        </div>

        <div style="border-top:1px solid #354354;margin-top:18px;padding-top:18px">
            <button type="button" class="routing-profile-save"
                style="color:#70b7ff">${xkmT("save_current_settings")}</button>
        </div>
    `;

    customGrid.after(profilePanel);

    const profileSelect = profilePanel.querySelector('.routing-profile-select');
    const profileDescription = profilePanel.querySelector('.routing-profile-description');
    const profileLoad = profilePanel.querySelector('.routing-profile-load');
    const profileUpdate = profilePanel.querySelector('.routing-profile-update');
    const profileRename = profilePanel.querySelector('.routing-profile-rename');
    const profileDelete = profilePanel.querySelector('.routing-profile-delete');
    const profileSave = profilePanel.querySelector('.routing-profile-save');

    let routingProfiles = [];

    function selectedProfile() {
        return routingProfiles.find(p => p.id === profileSelect.value);
    }

    function updateProfileButtons() {
        const profile = selectedProfile();
        const exists = !!profile;

        profileLoad.disabled = busy || !state || !profile ||
            !routingNeedsApply(profile) || !profileAvailable(profile);
        profileUpdate.disabled = busy || !state || !profile || sameRouting(readDraft(), profile);
        profileRename.disabled = busy || !exists;
        profileDelete.disabled = busy || !exists;

        profileSave.disabled = busy || !state ||
            !save.disabled;
    }

    function describeProfile() {
        const p = selectedProfile();

        if (!p) {
            profileDescription.textContent = xkmT("no_saved_profiles");
        } else {
            const count = Object.values(p.custom)
                .reduce((n, list) => n + list.length, 0);

            profileDescription.textContent =
                (p.options.mode === 'foreign'
                    ? xkmT("foreign_traffic")
                    : xkmT("selective")) +
                xkmT("sources_2") + xkmNumber(p.enabled.length) +
                ' · ASN: ' + (p.options.asnEnabled ? xkmT("on") : xkmT("off")) +
                xkmT("custom_entries") + xkmNumber(count);
        }

        updateProfileButtons();
    }

    async function refreshProfiles() {
        const previous = profileSelect.value;

        const response = await fetch('routing-profiles-v140.cgi', {
            cache:'no-store'
        });

        if (!response.ok) throw new Error(xkmT("could_not_load_profiles"));

        const data = await response.json();
        routingProfiles = data.profiles.map(p => p.options.mode === "foreign" ? {...p, enabled:[]} : p);

        profileSelect.replaceChildren();
        const empty = document.createElement("option");
        empty.value = "";
        empty.textContent = xkmT("manual_settings");
        profileSelect.appendChild(empty);

        for (const p of routingProfiles) {
            const option = document.createElement('option');
            option.value = p.id;
            option.textContent = p.name;
            profileSelect.appendChild(option);
        }

        if (routingProfiles.some(p => p.id === previous)) {
            profileSelect.value = previous;
        }

        describeProfile();
    }

    function showSources() {
        profilePanel.style.display = 'none';
        profileTab.classList.remove('selected');
        showTab(false);
    }

    sourceTab.onclick = showSources;

    customTab.onclick = () => {
        profilePanel.style.display = 'none';
        profileTab.classList.remove('selected');
        showTab(true);
    };

    profileTab.onclick = async () => {
        sourceGrid.style.display = 'none';
        customGrid.style.display = 'none';
        profilePanel.style.display = '';

        sourceTab.classList.remove('selected');
        customTab.classList.remove('selected');
        profileTab.classList.add('selected');

        try {
            await refreshProfiles();
            readRouting().then(header).catch(() => {});
        } catch(e) {
            message.style.color = '#ef6868';
            message.textContent = e.message;
        }
    };

    profileSelect.onchange = describeProfile;

    async function profileAction(payload) {
        if (busy) return;

        busy = true;
        updateButtons();

        const updating = payload.action === 'update';
        if (updating) {
            message.style.color = '#7eb7e8';
            message.textContent = xkmT("updating_profile");
        }

        let saved = false;
        try {
            const response = await fetch('routing-profiles-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify(payload)
            });

            const result = await response.json();

            if (!response.ok) throw new Error(xkmApiMessage(result.message));

            saved = true;
            await refreshProfiles();
            readRouting().then(header).catch(() => {});

            if (payload.name) {
                const p = routingProfiles.find(p => p.name === payload.name);
                if (p) profileSelect.value = p.id;
            }

            describeProfile();

            message.style.color = '#49d68a';
            message.textContent = xkmApiMessage(result.message);

        } catch(e) {
            message.style.color = '#ef6868';
            message.textContent = updating && saved
                ? xkmT("profile_updated_could_not_reload_the_profile_list")
                : e.message;
        } finally {
            busy = false;
            updateButtons();
        }
    }

    profileSave.onclick = () => {
        const name = prompt(xkmT("routing_profile_name"));
        if (name?.trim()) {
            profileAction({action:'save', name:name.trim()});
        }
    };

    profileUpdate.onclick = () => {
        if (profileUpdate.disabled) return;

        const profile = selectedProfile();
        const draft = readDraft();
        if (!confirm(xkmT("overwrite_profile") + profile.name + xkmT("with_the_settings_from_the_editor"))) return;

        return profileAction({action:'update', id:profile.id, ...draft});
    };

    profileRename.onclick = () => {
        const p = selectedProfile();
        if (!p) return;

        const name = prompt(xkmT("new_profile_name"), p.name);
        if (name?.trim()) {
            profileAction({
                action:'rename',
                id:p.id,
                name:name.trim()
            });
        }
    };

    profileDelete.onclick = () => {
        const p = selectedProfile();
        if (p && confirm(xkmT("delete_profile")+p.name+'»?')) {
            profileAction({action:'delete', id:p.id});
        }
    };

    function loadProfileDraft(p) {
        const choices = assignmentsOf(p, readCategoryChoices().vpn);
        renderAdCategories(state, choices);
        sourceGrid.querySelectorAll('.routing-category-action').forEach(select => {
            select.value = categoryAction(choices, select.dataset.source);
        });

        for (const key of Object.keys(fields)) {
            fields[key].value = (p.custom[key] || []).join('\n');
        }

        modeSelect.value = p.options.mode;
        updateModeHint();
        asnCheckbox.checked = p.options.asnEnabled;
    }

    function readCustom() {
        const result = {};

        for (const [key, area] of Object.entries(fields)) {
            result[key] = [...new Set(
                area.value.split(/\r?\n/)
                    .map(s => s.trim().toLowerCase())
                    .filter(Boolean)
            )].sort();
        }

        return result;
    }

    const info = dialog.querySelector('.routing-info');
    const fixed = dialog.querySelector('.routing-fixed');
    const message = dialog.querySelector('.routing-message');
    const domains = dialog.querySelector('.routing-domains');
    const ips = dialog.querySelector('.routing-ips');
    const save = dialog.querySelector('.routing-save');
    const close = dialog.querySelector('.routing-close');

    let state = null;
    let busy = false;
    let successMessage = '';
    const pendingChanges = xkmT("you_have_unapplied_settings");

    function header(data) {
        const mode = data.options.mode === "foreign"
            ? xkmT("foreign_traffic")
            : xkmT("selective");

        // XKM_ACTIVE_PROFILE
        label.textContent = xkmT("routing_2")+(data.activeProfile || mode)+
            ' · ' + xkmNumber(data.enabled.length) + '/' + xkmNumber(data.available.length);
        label.style.color = '#7eb7e8';
    }

    let lastSelectiveSources = [];

    function rememberSources(values) {
        lastSelectiveSources = [...values];
        try { localStorage.setItem("xkm-selective-sources", JSON.stringify(values)); } catch (_) {}
    }

    function rememberedSources() {
        try {
            const values = JSON.parse(localStorage.getItem("xkm-selective-sources"));
            if (Array.isArray(values)) return values;
        } catch (_) {}
        return lastSelectiveSources;
    }

    function assignmentsOf(snapshot, fallback = rememberedSources()) {
        return snapshot.assignments || {
            vpn: snapshot.options.mode === "foreign" ? fallback : snapshot.enabled,
            direct: [],
            block: []
        };
    }

    function categoryAction(choices, source) {
        return ['vpn', 'direct', 'block'].find(action => choices[action].includes(source)) || '';
    }

    function readCategoryChoices() {
        const choices = {vpn: [], direct: [], block: []};
        sourceGrid.querySelectorAll('.routing-category-action').forEach(select => {
            if (select.value) choices[select.value].push(select.dataset.source);
        });
        if (adsSelect.value) choices.ads = [adsSelect.value];
        return choices;
    }

    function readDraft() {
        const options = readOptions();
        const assignments = readCategoryChoices();
        const enabled = options.mode === "foreign" ? [] : assignments.vpn;
        return {enabled, assignments, custom: readCustom(), options};
    }

    function updateButtons() {
        const changed = draftChanged();

        const pending = state?.categoryAssignmentsPending;
        save.disabled = busy || !(changed || pending);
        close.disabled = busy || (!!state && !changed);
        close.textContent = state ? xkmT("cancel") : xkmT("reload");
        updateProfileButtons();

        if ((changed || pending) && (!message.textContent || message.textContent === successMessage)) {
            message.style.color = '#e5be63';
            message.textContent = pendingChanges;
        } else if (!changed && !pending && message.textContent === pendingChanges) {
            message.textContent = '';
        }

        const foreign = modeSelect.value === "foreign";
        const choices = readCategoryChoices();
        info.textContent = xkmT("draft") +
            (foreign ? xkmT("vpn_for_selective_mode") : 'VPN: ') + xkmNumber(choices.vpn.length) +
            xkmT("direct_2") + xkmNumber(choices.direct.length) + xkmT("block") + xkmNumber(choices.block.length);

        adsHint.textContent = adsSelect.value && categoryAction(choices, adsSelect.value)
            ? xkmT("this_category_has_an_explicit_assignment")
            : adsSelect.options.length === 1
                ? xkmT("add_an_advertising_category_on_the_sources_tab")
                : '';

        dialog.querySelectorAll('input,textarea,select').forEach(input => {
            if (input === adsSelect) {
                input.disabled = busy || !state || input.options.length === 1;
                return;
            }
            if (input.matches('.routing-category-action')) {
                input.options[1].textContent = foreign ? xkmT("vpn_selective_mode") : xkmT("through_vpn");
                input.disabled = busy || !state;
                return;
            }
            input.disabled = busy || (input === asnCheckbox &&
                (!state || !state.rules.some(r => r.tag === "custom-asn-vpn")));
        });
    }

    function option(source, action, liveAction, parent, kind, metadata) {
        const row = document.createElement('div');
        row.className = 'routing-option';
        row.title = source;

        row.style.flexWrap = 'wrap';
        const title = document.createElement('div');
        title.style.overflowWrap = 'anywhere';
        title.textContent = names[source] || (source === "ext:zkeenip.dat:cdn77" ? "CDN77" : source);

        const [, file, code] = source.split(':');
        const {description, terms} = datReference.category(file, kind, code, metadata?.description);
        row.dataset.search = datReference.searchKey(source, title.textContent, description, ...terms);

        const select = document.createElement('select');
        select.className = 'routing-category-action';
        select.dataset.source = source;
        select.setAttribute('aria-label', xkmT("category_assignment") + title.textContent);
        select.style.cssText = 'background:#101821;color:#e5edf5;border:1px solid #354354;';
        for (const [value, text] of [
            ['', xkmT("disabled")], ['vpn', xkmT("through_vpn")],
            ['direct', xkmT("direct")], ['block', xkmT("block_2")]
        ]) {
            const item = document.createElement('option');
            item.value = value;
            item.textContent = text;
            select.appendChild(item);
        }
        select.value = action;
        select.onchange = updateButtons;

        const active = categoryStatus.badge(liveAction);
        active.setAttribute('aria-label', xkmT("active_assignment") + active.textContent);
        if (description) {
            const detail = document.createElement('div');
            detail.className = 'routing-category-description';
            detail.textContent = description;
            title.appendChild(detail);
        } else {
            title.appendChild(document.createElement('br'));
        }
        title.appendChild(active);
        row.append(title, select);
        parent.appendChild(row);
    }

    function renderAdCategories(data, choices) {
        const selected = choices.ads?.[0] || '';
        const available = data.adCategories || [];
        adsSelect.replaceChildren(new Option(xkmT("off_2"), ''));
        for (const ref of available) {
            const name = names[ref];
            adsSelect.add(new Option(name ? name + ' (' + ref + ')' : ref, ref));
        }
        if (selected && !available.includes(selected)) {
            adsSelect.add(new Option(xkmT("unavailable_category") + selected + ')', selected));
        }
        adsSelect.value = selected;
    }

    async function readRouting() {
        const response = await fetch('routing-v140.cgi', {cache:'no-store'});
        if (!response.ok) throw new Error('HTTP '+response.status);
        const data = await response.json();
        return {...data, assignments: assignmentsOf(data, [])};
    }

    async function render() {
        const data = await readRouting();
        state = data;
        renderSystemExceptions(data);
        // A pre-upgrade foreign configuration has no persisted VPN choice.
        // Recover the browser's selection as a draft until the user applies it.
        const choices = {...data.assignments};
        if (data.options.mode === "foreign" && !data.assignmentsSaved && !choices.vpn.length) {
            choices.vpn = rememberedSources().filter(ref =>
                data.available.includes(ref) && !choices.direct.includes(ref) && !choices.block.includes(ref));
        } else {
            // Only applied settings may replace the migration fallback.
            rememberSources(choices.vpn);
        }
        modeSelect.value = data.options.mode;
        updateModeHint();
        asnCheckbox.checked = data.options.asnEnabled;
        for (const key of Object.keys(fields)) {
            fields[key].value = (data.custom?.[key] || []).join("\n");
        }
        header(data);

        domains.replaceChildren();
        ips.replaceChildren();

        const catalog = new Map((data.catalog || []).map(item => [item.ref, item]));
        for (const item of catalog.values()) {
            names[item.ref] = item.name;
        }
        renderAdCategories(data, choices);
        const liveActions = categoryStatus.active(data);
        for (const source of data.available) {
            const metadata = catalog.get(source);
            const kind = metadata?.kind ||
                (source.startsWith('ext:geoip') || source.startsWith('ext:zkeenip.dat:') ? 'ip' : 'domain');
            option(source, categoryAction(choices, source), liveActions.get(source) || 'inactive',
                kind === 'ip' ? ips : domains, kind, metadata);
        }
        filterCategories();

        info.textContent = xkmT("active_sources")+
            data.enabled.length+xkmT("of")+data.available.length;

        const asn = data.rules.find(r => r.tag === 'custom-asn-vpn');
        asnTitle.textContent = asn ? "ASN (" + xkmNumber(asn.ipCount) + xkmT("subnets") : xkmT("asn_not_configured");

        fixed.textContent = "";

        fixed.textContent +=
            xkmT("other_rules_and_the_xkeen_full_policy_are_kept")+
            xkmT("applying_settings_will_briefly_reconnect_the_vpn");

        updateButtons();
    }

    button.onclick = async () => {
        dialog.showModal();
        showSources();
        busy = true;
        state = null;
        message.textContent = xkmT("loading");
        updateButtons();

        try {
            await render();
            message.textContent = '';
        } catch(e) {
            message.textContent = xkmT("error")+e.message;
            message.style.color = '#ef6868';
        } finally {
            busy = false;
            updateButtons();
        }
    };

    close.onclick = () => dialog.close();

    dialog.addEventListener('cancel', e => {
        if (busy) e.preventDefault();
    });

    async function applyRouting(snapshot) {
        const {custom, options} = snapshot;
        const assignments = assignmentsOf(snapshot, readCategoryChoices().vpn);
        const payload = {
            enabled: options.mode === "foreign" ? [] : assignments.vpn,
            assignments,
            custom: Object.fromEntries(Object.keys(fields).map(key => [key, custom[key] || []])),
            options
        };
        if (busy || !routingNeedsApply(payload)) return;

        busy = true;
        updateButtons();
        message.style.color = '#7eb7e8';
        message.textContent = xkmT("validating_and_applying_configuration");

        let accepted = false;
        try {
            const response = await fetch('routing-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify(payload)
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(xkmApiMessage(result.message) || xkmT("apply_failed"));
            }

            accepted = true;
            await render();

            if (!routingNeedsApply(payload)) {
                successMessage = xkmApiMessage(result.message);
                message.style.color = '#49d68a';
                message.textContent = successMessage;
            } else {
                message.style.color = '#e5be63';
                message.textContent = xkmT("the_active_configuration_differs_from_the_submitted_set");
            }
        } catch(e) {
            message.style.color = '#ef6868';
            if (accepted) {
                state = null;
                message.textContent =
                    xkmT("the_server_confirmed_the_change_could_not_reload_the_ac");
            } else {
                try {
                    state = await readRouting();
                    header(state);
                } catch (_) {
                    state = null;
                }
                message.textContent = e.message;
            }
        } finally {
            busy = false;
            updateButtons();
        }
    }

    save.onclick = () => {
        if (!save.disabled) return applyRouting(readDraft());
    };

    // XKM_V140_LAYOUT

    const pageStyle = document.createElement('style');

    pageStyle.textContent = `
        #routingDialog {
            width:100%;
            max-width:none;
            max-height:none;
            padding:0;
            border:0;
            background:transparent;
        }
        .xkm-routing-columns {
            display:grid;
            grid-template-columns:1fr 1.2fr;
            gap:16px;
        }
        #routingDialog .routing-grid,
        #routingDialog .routing-custom-grid {
            margin:12px 0 0;
        }
        .xkm-routing-card {
            background:#181f2a;
            border:1px solid #354354;
            padding:18px;
            border-radius:9px;
        }
        .xkm-routing-card h3 {
            margin-top:0;
        }
        .routing-system-exceptions {
            margin:0 0 14px;
            padding-bottom:8px;
            border-bottom:1px solid #53677d;
        }
        .routing-system-exceptions dd {
            margin:4px 0 10px;
            color:#c6ced8;
            font-size:12px;
            overflow-wrap:anywhere;
        }
        .xkm-routing-footer {
            display:flex;
            justify-content:flex-end;
            flex-wrap:wrap;
            gap:10px;
            padding:16px 0;
            margin-top:12px;
            border-top:1px solid #354354;
        }
        @media(max-width:1000px) {
            .xkm-routing-columns {
                grid-template-columns:1fr;
            }
        }
    `;

    document.head.appendChild(pageStyle);

    bar.style.display = 'none';
    tabs.remove();

    profilePanel.style.display = '';
    profilePanel.style.margin = '0 0 14px';

    profileSelect.style.width = 'auto';
    profileSelect.style.minWidth = '250px';
    profileSelect.setAttribute('aria-label',
        xkmT("routing_profile"));

    const profileActions = profileLoad.parentElement;
    profileActions.insertBefore(profileSelect, profileLoad);
    profileActions.style.alignItems = 'center';

    sourceGrid.style.display = '';
    customGrid.style.display = '';

    const sourceCard = document.createElement('section');
    sourceCard.className = 'xkm-routing-card';

    const sourceHeading = document.createElement('h3');
    sourceHeading.textContent = xkmT("source_categories");

    const sourceLegend = categoryStatus.legend();
    sourceLegend.id = 'routing-category-legend';
    sourceGrid.setAttribute('aria-describedby', sourceLegend.id);
    const categorySearch = document.createElement('input');
    categorySearch.type = 'search';
    categorySearch.placeholder = xkmT("code_or_country_name");
    categorySearch.setAttribute('aria-label', xkmT("search_registered_categories"));
    categorySearch.style.cssText = 'background:#101821;color:#e5edf5;border:1px solid #53677d;padding:7px;max-width:100%';
    categorySearch.oninput = filterCategories;
    const searchCount = document.createElement('div');
    searchCount.className = 'routing-category-description';
    searchCount.setAttribute('role', 'status');
    const systemExceptions = document.createElement('section');
    systemExceptions.className = 'routing-system-exceptions';
    systemExceptions.setAttribute('aria-labelledby', 'routing-system-exceptions-title');
    const exceptionsTitle = document.createElement('h4');
    exceptionsTitle.id = 'routing-system-exceptions-title';
    exceptionsTitle.textContent = xkmT("system_exceptions");
    const exceptionsMode = document.createElement('p');
    exceptionsMode.className = 'routing-category-description';
    const exceptionsList = document.createElement('dl');
    const exceptionsHint = document.createElement('p');
    exceptionsHint.className = 'routing-category-description';
    exceptionsHint.textContent = xkmT("xray_uses_the_first_matching_rule_the_priority_of_priva") +
        xkmT("depends_on_rule_order_and_the_inbound_a_custom_rule_or");
    systemExceptions.append(exceptionsTitle, exceptionsMode, exceptionsList, exceptionsHint);
    systemExceptions.hidden = true;
    sourceCard.append(sourceHeading, systemExceptions, info, sourceLegend, categorySearch, searchCount, sourceGrid);

    function renderSystemExceptions(data) {
        const mode = data.options.mode === 'foreign' ? xkmT("all_foreign_traffic") : xkmT("selective");
        exceptionsMode.textContent = xkmT("active_mode") + mode;
        exceptionsList.replaceChildren();
        for (const [id, label] of [['private', xkmT("private_and_local_networks")], ['ru', xkmT("russian_ips")]]) {
            const title = document.createElement('dt');
            title.textContent = id + ' · ' + label;
            const detail = document.createElement('dd');
            const rules = data.systemExceptions?.[id];
            if (rules?.length) {
                title.append(' ', categoryStatus.badge('system'));
                for (const {position, inbounds} of rules) {
                    const line = document.createElement('div');
                    const scope = inbounds.length ? inbounds.join(', ') : xkmT("all_inbounds");
                    line.textContent = xkmT("rule") + position + xkmT("direct_when_matched") + scope;
                    detail.appendChild(line);
                }
            } else {
                detail.textContent = rules ? xkmT("the_standard_rule_was_not_found") : xkmT("details_are_unavailable");
            }
            exceptionsList.append(title, detail);
        }
        systemExceptions.hidden = false;
    }

    function filterCategories() {
        const query = datReference.searchKey(categorySearch.value);
        const rows = sourceGrid.querySelectorAll('[data-search]');
        let visible = 0;
        for (const row of rows) {
            row.hidden = !row.dataset.search.includes(query);
            if (!row.hidden) visible++;
        }
        searchCount.textContent = query
            ? xkmT("found") + xkmNumber(visible) + xkmT("of") + xkmNumber(rows.length)
            : xkmT("categories") + xkmNumber(rows.length);
    }

    const customCard = document.createElement('section');
    customCard.className = 'xkm-routing-card';

    const customHeading = document.createElement('h3');
    customHeading.textContent = xkmT("custom_rules");

    const blockHint = document.createElement('p');
    blockHint.className = 'routing-category-description';
    blockHint.textContent = xkmT("on_standard_inbounds_after_system_rules_protecting_priv") +
        xkmT("custom_direct_rules_take_priority_followed_by_manual_bl");
    customCard.append(customHeading, blockHint, customGrid);

    const columns = document.createElement('div');
    columns.className = 'xkm-routing-columns';
    columns.append(sourceCard, customCard);

    const modeCard = document.createElement('section');
    modeCard.className = 'xkm-routing-card';
    modeCard.style.marginBottom = '14px';

    const modeHeading = document.createElement('h3');
    modeHeading.textContent = xkmT("routing_mode");

    const adsLabel = document.createElement('label');
    adsLabel.className = 'routing-option';
    const adsTitle = document.createElement('span');
    adsTitle.textContent = xkmT("ad_and_tracker_blocking");
    const adsSelect = document.createElement('select');
    adsSelect.name = 'ad-blocking';
    adsSelect.style.cssText = 'background:#101821;color:#e5edf5;border:1px solid #354354;min-width:0;';
    adsSelect.onchange = updateButtons;
    adsLabel.append(adsTitle, adsSelect);

    const adsHint = document.createElement('div');
    adsHint.style.cssText = modeHint.style.cssText;
    modeCard.append(modeHeading, optionsRow, modeHint, adsLabel, adsHint);

    const oldSaveRow = profileSave.parentElement;

    const footer = save.parentElement;
    footer.className = 'xkm-routing-footer';

    save.textContent = xkmT("apply_settings");
    profileSave.textContent = xkmT("save_as_profile");
    close.textContent = xkmT("cancel");

    footer.replaceChildren(save, profileSave, close);
    oldSaveRow.remove();

    dialog.replaceChildren(
        dialog.querySelector('h2'),
        profilePanel,
        modeCard,
        columns,
        fixed,
        message,
        footer
    );

    fixed.style.marginTop = '14px';

    async function openRoutingPage() {
        if (busy) return;

        busy = true;
        updateButtons();

        try {
            await render();
            await refreshProfiles();
            message.textContent = '';
        } catch(e) {
            message.style.color = '#ef6868';
            message.textContent = e.message;
        } finally {
            busy = false;
            updateButtons();
        }
    }

    document.addEventListener('xkm:tab', e => {
        if (e.detail === 'routing' && !state) {
            openRoutingPage();
        }
    });

    button.onclick = () => window.xkmNavigate('routing');
    close.onclick = openRoutingPage;

    // XKM_V140_PROFILE_ACTIONS

    profileLoad.textContent = xkmT("apply_profile");
    profileLoad.style.background = '#0878c9';
    profileLoad.style.borderColor = '#168de2';

    dialog.querySelector('h2').after(label);
    label.style.display = 'block';
    label.style.marginBottom = '14px';

    let previousSelection = profileSelect.value;

    function draftChanged() {
        return !!state && !sameRouting(readDraft(), state);
    }

    function routingNeedsApply(snapshot) {
        return !!state && (state.categoryAssignmentsPending || !sameRouting(snapshot, state));
    }

    function sameList(a, b) {
        return JSON.stringify([...a].sort()) ===
            JSON.stringify([...b].sort());
    }

    function sameRouting(a, b) {
        const left = assignmentsOf(a);
        const right = assignmentsOf(b);
        return a.options.mode === b.options.mode &&
            a.options.asnEnabled === b.options.asnEnabled &&
            ['vpn', 'direct', 'block', 'ads'].every(key => sameList(left[key] || [], right[key] || [])) &&
            Object.keys(fields).every(key =>
                sameList(a.custom?.[key] || [], b.custom?.[key] || [])
            );
    }

    function profileAvailable(profile) {
        const {vpn, direct, block, ads = []} = assignmentsOf(profile);
        return [...vpn, ...direct, ...block].every(source => state.available.includes(source)) &&
            ads.every(source => (state.adCategories || []).includes(source));
    }

    const originalDescribeProfile = describeProfile;

    describeProfile = function() {
        originalDescribeProfile();
        previousSelection = profileSelect.value;
        updateButtons();
    };

    profileSelect.onchange = () => {
        if (busy || !state) return;

        const profile = selectedProfile();
        if (profile && !profileAvailable(profile)) {
            profileSelect.value = previousSelection;
            message.style.color = '#ef6868';
            message.textContent = xkmT("some_profile_categories_are_unavailable");
            return;
        }

        if (profile) {
            const draft = readDraft();
            const previous = routingProfiles.find(p => p.id === previousSelection);
            if (!sameRouting(draft, state) &&
                !sameRouting(draft, profile) &&
                !(previous && sameRouting(draft, previous)) &&
                !confirm(xkmT("replace_unapplied_settings_with_this_profile"))) {
                profileSelect.value = previousSelection;
                return;
            }

            loadProfileDraft(profile);
            message.textContent = '';
        }

        describeProfile();
    };

    profileLoad.onclick = () => {
        if (profileLoad.disabled) return;

        const profile = selectedProfile();
        const draft = readDraft();
        if (!sameRouting(draft, state) && !sameRouting(draft, profile) &&
            !confirm(xkmT("replace_unapplied_settings_with_this_profile"))) return;

        return applyRouting(profile);
    };

    modeSelect.onchange = () => {
        updateModeHint();
        updateButtons();
    };

    asnCheckbox.onchange = updateButtons;

    Object.values(fields).forEach(area => {
        area.oninput = updateButtons;
    });

    const originalOpenRoutingPage = openRoutingPage;

    openRoutingPage = async function() {
        await originalOpenRoutingPage();

        if (state) {
            const active = routingProfiles.find(
                p => p.name === state.activeProfile
            );

            profileSelect.value = active ? active.id : '';
            describeProfile();
        }
    };

    close.onclick = openRoutingPage;

    // XKM_V140_IMPORT

    function validDomain(value) {
        return value.length <= 253 &&
            value.split('.').length >= 2 &&
            value.split('.').every(part =>
                /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)
            );
    }

    function ipv4(value) {
        const parts = value.split('.');

        if (parts.length !== 4 ||
            !parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255)) {
            return null;
        }

        return parts.map(Number);
    }

    function validIP(value) {
        const parts = value.split('/');

        if (parts.length > 2) return false;

        const address = parts[0];
        const v6 = address.includes(':');

        if (v6) {
            if (!/^[0-9a-f:.]+$/i.test(address)) return false;

            try {
                new URL('http://[' + address + ']/');
            } catch (_) {
                return false;
            }
        } else if (!ipv4(address)) {
            return false;
        }

        if (parts.length === 2) {
            return /^\d{1,3}$/.test(parts[1]) && Number(parts[1]) <= (v6 ? 128 : 32);
        }

        return true;
    }

    function batRoute(line) {
        const match = line.match(
            /^@?route(?:\.exe)?\s+(?:-p\s+)?add\s+(\S+)\s+mask\s+(\S+)\s+(\S+)(?:\s+metric\s+\d+)?(?:\s+if\s+\d+)?(?:\s+::.*)?$/i
        );

        if (!match) return null;

        const address = ipv4(match[1]);
        const mask = ipv4(match[2]);
        const gateway = ipv4(match[3]);

        if (!address || !mask || !gateway) return null;

        const bits = mask.map(n =>
            n.toString(2).padStart(8, '0')
        ).join('');

        if (!/^1+0*$/.test(bits)) return null;

        const prefix = bits.replace(/0/g, '').length;

        return address.map((n, i) => n & mask[i])
            .join('.') + '/' + prefix;
    }

    const importButtons = [];

    for (const [key, area] of Object.entries(fields)) {
        const isIP = key.endsWith('IPs');

        const heading = area.parentElement.querySelector('h3');
        const row = document.createElement('div');

        row.style.cssText =
            'display:flex;align-items:center;justify-content:space-between;' +
            'gap:8px;margin-bottom:10px';

        heading.style.margin = '0';

        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = xkmT("import");
        button.title = isIP ? xkmT("import_bat_or_txt") : xkmT("import_txt");
        button.style.cssText = 'padding:5px 9px;font-size:12px';

        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = isIP ? '.bat,.txt' : '.txt';
        fileInput.hidden = true;

        heading.before(row);
        row.append(heading, button, fileInput);

        importButtons.push(button);

        button.onclick = () => {
            if (!busy && state) fileInput.click();
        };

        fileInput.onchange = async () => {
            const file = fileInput.files[0];
            fileInput.value = '';

            if (!file || busy || !state) return;

            try {
                if (file.size > 2 * 1024 * 1024) {
                    throw new Error(xkmT("file_exceeds_2_mb"));
                }

                const isBat = /\.bat$/i.test(file.name);

                if (isBat && !isIP) {
                    throw new Error(xkmT("bat_files_contain_ip_routes"));
                }

                const bytes = new Uint8Array(await file.arrayBuffer());

                const encoding =
                    bytes[0] === 255 && bytes[1] === 254
                    ? 'utf-16le'
                    : bytes[0] === 254 && bytes[1] === 255
                    ? 'utf-16be'
                    : 'utf-8';

                const raw = new TextDecoder(encoding).decode(bytes);

                const imported = new Set();

                let skipped = 0;

                for (let line of raw.split(/\r?\n/)) {
                    line = line.trim().toLowerCase();

                    if (!line || /^(#|;|rem\b|@?echo\b)/i.test(line) ||
                        (isBat && line.startsWith('::'))) {
                        continue;
                    }

                    const value = isBat ? batRoute(line) : line;

                    if (value &&
                        (isIP ? validIP(value) : validDomain(value))) {
                        imported.add(value);
                    } else {
                        skipped++;
                    }
                }

                if (busy || !state) return;

                const current = new Set(
                    area.value.split(/\r?\n/)
                        .map(s => s.trim().toLowerCase())
                        .filter(Boolean)
                );

                const added = [...imported].filter(
                    value => !current.has(value)
                );

                const summary =
                    xkmT("unique_entries_found") + xkmNumber(imported.size) +
                    xkmT("new_entries") + xkmNumber(added.length) +
                    xkmT("skipped_lines") + xkmNumber(skipped);

                if (!added.length) {
                    message.style.color = '#7eb7e8';
                    message.textContent =
                        xkmT("no_new_entries_to_import");
                    alert(summary);
                    return;
                }

                if (current.size + added.length > 200) {
                    throw new Error(
                        xkmT("the_200_entry_limit_was_exceeded") +
                        xkmT("import_cancelled_found") + xkmNumber(imported.size)
                    );
                }

                if (!confirm(summary + xkmT("add_to_this_field"))) {
                    return;
                }

                area.value = [...current, ...added].join('\n');

                message.style.color = '#49d68a';
                message.textContent =
                    xkmT("entries_added") + xkmNumber(added.length) +
                    xkmT("routing_has_not_changed_yet");

                updateButtons();

            } catch(e) {
                message.style.color = '#ef6868';
                message.textContent = xkmT("import_error") + e.message;
                alert(message.textContent);
            }
        };
    }

    const updateBeforeImport = updateButtons;

    updateButtons = function() {
        updateBeforeImport();

        importButtons.forEach(button => {
            button.disabled = busy || !state;
        });
    };

    // XKM_V140_ROUTING_USER_LISTS

    const namedListButtons = [];

    for (const [key, area] of Object.entries(fields)) {
        const isIP = key.endsWith('IPs');

        const heading = area.parentElement.querySelector('h3');
        const row = heading.parentElement;

        row.style.flexWrap = 'wrap';
        heading.style.marginRight = 'auto';

        const button = document.createElement('button');

        button.type = 'button';
        button.textContent = xkmT("from_list");
        button.style.cssText = 'padding:5px 9px;font-size:12px';

        row.appendChild(button);

        namedListButtons.push(button);

        const panel = document.createElement('div');

        panel.hidden = true;
        panel.style.cssText = 'margin-bottom:10px';

        const select = document.createElement('select');
        select.style.cssText = 'width:100%;margin-bottom:8px';

        const action = document.createElement('button');
        action.type = 'button';
        action.textContent = xkmT("add");

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = xkmT("cancel_2");
        cancel.style.marginLeft = '8px';

        panel.append(select, action, cancel);
        area.before(panel);

        let available = [];

        button.onclick = async () => {
            if (busy || !state) return;

            panel.hidden = false;
            select.replaceChildren();

            action.disabled = true;

            const loading = document.createElement('option');
            loading.textContent = xkmT("loading_lists");

            select.appendChild(loading);

            try {
                const response = await fetch('user-lists-v140.cgi', {
                    cache:'no-store'
                });

                const data = await response.json();

                if (!response.ok)
                    throw new Error(xkmApiMessage(data.message) || xkmT("load_error"));

                available = data.lists.filter(item =>
                    item.kind === (isIP ? 'ip' : 'domain'));

                select.replaceChildren();

                for (const item of available) {
                    const option = document.createElement('option');
                    option.value = item.id;
                    option.textContent =
                        item.name + ' (' + xkmNumber(item.entries.length) + ')';

                    select.appendChild(option);
                }

                if (!available.length) {
                    const option = document.createElement('option');
                    option.textContent = xkmT("no_matching_lists");
                    select.appendChild(option);
                }

                action.disabled = !available.length;

            } catch(e) {
                select.replaceChildren();

                const option = document.createElement('option');
                option.textContent = e.message;
                select.appendChild(option);
            }
        };

        cancel.onclick = () => {
            panel.hidden = true;
        };

        action.onclick = () => {
            if (busy || !state) return;

            const list = available.find(item => item.id === select.value);

            if (!list) return;

            const current = new Set(
                area.value.split(/\r?\n/)
                    .map(value => value.trim().toLowerCase())
                    .filter(Boolean)
            );

            const before = current.size;

            for (const value of list.entries) {
                if (!(isIP ? validIP(value) : validDomain(value))) {
                    message.style.color = '#ef6868';
                    message.textContent =
                        xkmT("invalid_entry_in_the_custom_list");
                    return;
                }

                current.add(value);
            }

            if (current.size > 200) {
                message.style.color = '#ef6868';
                message.textContent =
                    xkmT("this_field_exceeds_the_200_entry_limit");
                return;
            }

            area.value = [...current].join('\n');

            panel.hidden = true;

            message.style.color = '#49d68a';
            message.textContent =
                xkmT("entries_added_from_list") + list.name +
                '»: ' + xkmNumber(current.size - before) +
                xkmT("routing_has_not_changed_yet");

            updateButtons();
        };
    }

    const updateBeforeNamedLists = updateButtons;

    updateButtons = function() {
        updateBeforeNamedLists();

        namedListButtons.forEach(button => {
            button.disabled = busy || !state;
        });
    };

    // XKM_V140_CATALOG_REFRESH

    let catalogNeedsRefresh = false;

    document.addEventListener('xkm:catalog-changed', () => {
        catalogNeedsRefresh = true;
    });

    document.addEventListener('xkm:tab', e => {
        if (e.detail !== 'routing' ||
            !catalogNeedsRefresh || busy) return;

        if (draftChanged() &&
            !confirm(xkmT("reload_the_category_list_and_discard_unapplied_settings"))) {
            return;
        }

        catalogNeedsRefresh = false;
        openRoutingPage();
    });

    // XKM_PROFILE_STATUS
    const profileNotice = document.createElement("span");
    profileNotice.style.cssText = "font-size:13px;margin-left:8px;line-height:1.5;";
    profileNotice.setAttribute("role", "status");
    profileDelete.after(profileNotice);

    function syncProfileNotice() {
        profileNotice.style.color = message.style.color || "#91a9bc";
        profileNotice.textContent = message.textContent;
    }

    new MutationObserver(syncProfileNotice).observe(message, {
        childList:true, characterData:true, subtree:true, attributes:true
    });
    syncProfileNotice();

    readRouting().then(header).catch(() => {
        label.textContent = xkmT("routing_error");
        label.style.color = '#ef6868';
    });
})();
