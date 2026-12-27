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
            background:#141414;
            color:#ededed;
            border:1px solid #303030;
            border-radius:12px;
            padding:24px;
            width:670px;
            max-width:90vw;
            max-height:85vh;
            box-sizing:border-box;
        }
        .routing-grid {
            display:grid;
            grid-template-columns:repeat(auto-fit, minmax(min(100%, 220px), 1fr));
            gap:16px;
            margin:18px 0;
        }
        .routing-group {
            border:1px solid #303030;
            background:#171717;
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
        .routing-grid .routing-option {
            display:grid;
            grid-template-columns:minmax(0, 1fr) minmax(7.25rem, 44%);
        }
        .routing-grid .routing-option[hidden] { display:none; }
        .routing-category-action {
            width:100%;
            min-width:0;
        }
        .routing-ad-option {
            justify-content:flex-start;
            flex-wrap:wrap;
        }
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
             style="color:#ababab;font-size:13px;line-height:1.9"></div>

        <div class="xkm-routing-actions">
            <div class="routing-context">
                <div class="routing-heading"></div>
                <div class="routing-message" role="status"></div>
            </div>
            <div class="routing-commands">
                <button type="button" class="routing-close"></button>
                <button type="button" class="routing-save"></button>
            </div>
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
            background:#111111;
            border:1px solid #303030;
            border-radius:6px;
            padding:10px;
            color:#ededed;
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
        'width:auto;background:#171717;color:#ededed;border:1px solid #303030;border-radius:6px;padding:7px';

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
    modeHint.className = "routing-mode-summary";

    optionsRow.after(modeHint);

    function updateModeHint() {
        modeHint.textContent = modeSelect.value === "foreign"
            ? xkmT("routing_foreign_summary")
            : xkmT("routing_selective_summary");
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
            asnEnabled: asnCheckbox.checked,
            asn: {...structuredClone(asnDraft), enabled: asnDraft.entries.some(entry => entry.enabled)}
        };
    }

    const customGrid = document.createElement('div');
    customGrid.className = 'routing-custom-grid';

    const fields = {}, switches = {};
    const fieldErrors = {};
    const fieldHighlights = {};

    function createField(key, title, placeholder, color) {
        const panel = document.createElement('section');
        panel.className = 'routing-group';
        panel.dataset.field = key;

        const heading = document.createElement('h3');
        heading.textContent = title;
        heading.style.color = color;

        const area = document.createElement('textarea');
        area.placeholder = placeholder;
        area.spellcheck = false;
        area.setAttribute('aria-label', title);
        area.oninput = updateButtons;

        const errors = document.createElement('ul');
        errors.id = 'routing-errors-' + key;
        errors.className = 'routing-field-errors';
        errors.hidden = true;
        errors.setAttribute('aria-live', 'polite');
        area.setAttribute('aria-describedby', errors.id);
        const editor = document.createElement('div');
        editor.className = 'routing-editor';
        const highlight = document.createElement('div');
        highlight.className = 'routing-error-highlight';
        highlight.setAttribute('aria-hidden', 'true');
        highlight.hidden = true;
        editor.append(highlight, area);
        const syncHighlight = () => {
            const style = getComputedStyle(area);
            for (const property of ['font', 'padding', 'letterSpacing', 'lineHeight', 'tabSize']) {
                highlight.style[property] = style[property];
            }
            highlight.style.width = area.clientWidth + 'px';
            highlight.style.height = area.clientHeight + 'px';
            highlight.scrollTop = area.scrollTop;
            highlight.scrollLeft = area.scrollLeft;
        };
        new ResizeObserver(syncHighlight).observe(area);
        area.addEventListener('scroll', syncHighlight);
        fields[key] = area;
        const toggle = document.createElement('button');
        toggle.type='button';
        toggle.className='rule-switch';
        toggle.setAttribute('role','switch');
        toggle.setAttribute('aria-label',title);
        toggle.setAttribute('aria-checked','true');
        toggle.onclick=()=>{
            toggle.setAttribute('aria-checked',String(toggle.getAttribute('aria-checked')!=='true'));
            updateButtons();
        };
        switches[key]=toggle;
        heading.append(toggle);
        fieldErrors[key] = errors;
        fieldHighlights[key] = {highlight, syncHighlight};

        panel.append(heading, editor, errors);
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
        'example.com', '#ff4545'
    );
    createField(
        'blockIPs', xkmT("blocked_ips"),
        '192.0.2.0/24\n2001:db8:1::/48', '#ff4545'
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
    profilePanel.style.display = 'none';

    profilePanel.innerHTML = `
        <div class="routing-profile-info">
            <h3>${xkmT("saved_routing_profiles")}</h3>
            <div class="routing-profile-description"></div>
        </div>

        <div class="routing-profile-actions">
            <select class="routing-profile-select"></select>
            <button type="button" class="routing-profile-load">${xkmT("load")}</button>
            <button type="button" class="routing-profile-update" disabled>${xkmT("update_profile")}</button>
            <button type="button" class="routing-profile-rename">${xkmT("rename")}</button>
            <button type="button" class="routing-profile-delete"
                style="color:#ef6868">${xkmT("delete")}</button>
        </div>

        <button type="button" class="routing-profile-save"></button>
    `;

    customGrid.after(profilePanel);

    const profileSelect = profilePanel.querySelector('.routing-profile-select');
    const profileDescription = profilePanel.querySelector('.routing-profile-description');
    const profileLoad = profilePanel.querySelector('.routing-profile-load');
    const profileUpdate = profilePanel.querySelector('.routing-profile-update');
    const profileRename = profilePanel.querySelector('.routing-profile-rename');
    const profileDelete = profilePanel.querySelector('.routing-profile-delete');
    const profileSave = profilePanel.querySelector('.routing-profile-save');

    const profilePreview = document.createElement('p');
    profilePreview.className = 'routing-profile-preview-note';
    profilePreview.textContent = xkmT("routing_profile_preview_pending");
    profilePreview.hidden = true;
    profileDescription.after(profilePreview);

    let routingProfiles = [];

    function selectedProfile() {
        return routingProfiles.find(p => p.id === profileSelect.value);
    }

    function updateProfileButtons() {
        const profile = selectedProfile();
        const exists = !!profile;
        const invalid = Object.values(fields).some(area => area.hasAttribute('aria-invalid'));

        profileLoad.disabled = busy || !state || !profile ||
            !routingNeedsApply(profile) || !profileAvailable(profile);
        profileUpdate.disabled = busy || invalid || !state || !profile || sameRouting(readDraft(), profile);
        profileRename.disabled = busy || !exists || !state || !routingNeedsApply(profile);
        profileDelete.disabled = profileRename.disabled;

        profileSave.disabled = busy || invalid || !state ||
            !save.disabled;
    }

    function describeProfile() {
        const p = selectedProfile();

        if (!p) {
            profileDescription.textContent = routingProfiles.length ? "" : xkmT("no_saved_profiles");
        } else {
            const count = Object.keys(fields).map(key=>p.custom[key]||[])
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
        empty.hidden = empty.disabled = true;
        empty.textContent = document.documentElement.lang === 'ru' ? 'Выберите профиль' : 'Select profile';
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

    profileSave.onclick = async () => {
        const name = await xkmDialog.prompt(xkmT("routing_profile_name"));
        if (name?.trim()) {
            profileAction({action:'save', name:name.trim()});
        }
    };

    profileUpdate.onclick = async () => {
        if (profileUpdate.disabled) return;

        const profile = selectedProfile();
        const draft = readDraft();
        if (!await xkmDialog.confirm(xkmT("overwrite_profile") + profile.name + xkmT("with_the_settings_from_the_editor"))) return;
        if (profileUpdate.disabled || selectedProfile()?.id !== profile.id || !sameRouting(readDraft(), draft)) return;

        return profileAction({action:'update', id:profile.id, ...draft});
    };

    const renameDialog = document.createElement('dialog');
    renameDialog.className = 'routing-rename-dialog xkm-modal';
    const renameForm = document.createElement('form');
    renameForm.method = 'dialog';
    const renameLabel = document.createElement('label');
    renameLabel.textContent = xkmT("new_profile_name");
    const renameInput = document.createElement('input');
    renameInput.required = true;
    renameInput.maxLength = 60;
    renameLabel.append(renameInput);
    const renameActions = document.createElement('div');
    const renameSubmit = document.createElement('button');
    renameSubmit.type = 'submit';
    renameSubmit.className = 'primary';
    renameSubmit.textContent = xkmT("save");
    const renameCancel = document.createElement('button');
    renameCancel.type = 'button';
    renameCancel.textContent = xkmT("cancel");
    renameCancel.onclick = () => renameDialog.close();
    renameActions.append(renameCancel, renameSubmit);
    renameForm.append(renameLabel, renameActions);
    renameDialog.append(renameForm);
    profilePanel.append(renameDialog);
    let renameId;
    profileRename.onclick = () => {
        const p = selectedProfile();
        if (!p) return;
        renameId = p.id;
        renameInput.value = p.name;
        renameDialog.showModal();
        renameInput.select();
    };
    renameForm.onsubmit = event => {
        event.preventDefault();
        const name = renameInput.value.trim();
        if (!name) return;
        renameDialog.close();
        profileAction({action:'rename', id:renameId, name});
    };

    profileDelete.onclick = async () => {
        const p = selectedProfile();
        if (p && await xkmDialog.confirm(xkmT("delete_profile")+p.name+'»?')) {
            profileAction({action:'delete', id:p.id});
        }
    };

    function loadProfileDraft(p) {
        const choices = assignmentsOf(p, readCategoryChoices().vpn);
        renderAdCategories(state, choices);
        sourceGrid.querySelectorAll('.routing-category-action').forEach(select => {
            select.dataset.assignment = categoryAction(choices, select.dataset.source);
        });

        for (const key of Object.keys(fields)) {
            switches[key].setAttribute("aria-checked",String(!p.custom.disabled?.includes(key)));
            fields[key].value = (p.custom[key] || []).join('\n');
        }

        modeSelect.value = p.options.mode;
        updateModeHint();
        asnCheckbox.checked = p.options.asnEnabled;
        loadAsn(p.options.asn ?? state.options.asn);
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

        const disabled=Object.keys(fields).filter(k=>switches[k].getAttribute('aria-checked')==='false').sort();
        if(disabled.length)result.disabled=disabled;
        return result;
    }

    function validateCustom(custom) {
        let valid = true;
        for (const [key, area] of Object.entries(fields)) {
            const isIP = key.endsWith('IPs');
            const lines = area.value.split(/\r?\n/);
            const errors = [];
            const marked = new Set();
            lines.forEach((raw, index) => {
                const value = raw.trim();
                const reason = value && customEntryError(value, isIP);
                if (!reason) return;
                marked.add(index);
                errors.push(customLineError(index + 1, value, reason));
            });
            const {highlight, syncHighlight} = fieldHighlights[key];
            highlight.hidden = !marked.size;
            if (marked.size && highlight.textContent !== area.value) {
                const fragment = document.createDocumentFragment();
                lines.forEach((line, index) => {
                    const row = document.createElement('span');
                    row.classList.toggle('routing-invalid-line', marked.has(index));
                    row.textContent = line;
                    fragment.append(row);
                    if (index < lines.length - 1) fragment.append('\n');
                });
                highlight.replaceChildren(fragment);
                syncHighlight();
            } else if (!marked.size) {
                highlight.replaceChildren();
            }
            if (custom[key].length > 200) {
                errors.push(xkmT("this_field_exceeds_the_200_entry_limit"));
            }
            const list = fieldErrors[key];
            const hasErrors = errors.length > 0;
            if (hasErrors) area.setAttribute('aria-invalid', 'true');
            else area.removeAttribute('aria-invalid');
            list.hidden = !hasErrors;
            if (list.textContent !== errors.join('')) {
                list.replaceChildren(...errors.map(text => {
                    const item = document.createElement('li');
                    item.textContent = text;
                    return item;
                }));
            }
            valid = valid && !hasErrors;
        }
        return valid;
    }

    function customEntryError(value, isIP) {
        if (isIP) return validIP(value) ? '' : 'routing_invalid_ip';
        if (validDomain(value)) return '';
        if (value.includes('\\')) return 'routing_domain_backslash';
        if (/[^\x00-\x7f]/.test(value)) return 'routing_domain_punycode';
        return 'routing_invalid_domain';
    }

    function customLineError(line, value, reason) {
        return xkmT("routing_error_line") + xkmNumber(line) + ' · ' + value + ' — ' + xkmT(reason);
    }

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
        label.textContent = xkmT("routing_active_label") + (data.activeProfile || mode);
        label.style.color = '#b7b7b7';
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

    function effectiveAction(action, mode) {
        return action === 'vpn' && mode === 'foreign' ? '' : action;
    }

    function readCategoryChoices() {
        const choices = {vpn: [], direct: [], block: []};
        sourceGrid.querySelectorAll('.routing-category-action').forEach(select => {
            const action = select.dataset.assignment;
            if (action) choices[action].push(select.dataset.source);
        });
        if (selectedAdRefs.length) choices.ads = [...selectedAdRefs];
        return choices;
    }

    function readDraft() {
        const options = readOptions();
        const assignments = readCategoryChoices();
        const enabled = options.mode === "foreign" ? [] : assignments.vpn;
        return {enabled, assignments, custom: readCustom(), options};
    }

    function updateButtons() {
        const draft = readDraft();
        const changed = !!state && !sameRouting(draft, state);
        const pending = state?.categoryAssignmentsPending;
        for(const [key,button] of Object.entries(switches)){
            button.disabled=busy||!state;
            fields[key].closest('section').classList.toggle('paused17',draft.custom.disabled?.includes(key)===true);
        }
        const valid = validateCustom(draft.custom);
        save.disabled = busy || !valid || !(changed || pending);
        close.disabled = busy || (!!state && !changed);
        close.textContent = state ? xkmT("cancel") : xkmT("reload");
        updateProfileButtons();

        const fixCustom = xkmT("routing_fix_custom_entries");
        if (!valid) {
            message.style.color = '#ff7373';
            message.textContent = fixCustom;
        } else if ((changed || pending) && (!message.textContent || message.textContent === successMessage ||
            message.textContent === fixCustom)) {
            message.style.color = '#e5be63';
            message.textContent = pendingChanges;
        } else if (!changed && !pending && [pendingChanges, fixCustom].includes(message.textContent)) {
            message.textContent = '';
        }

        const foreign = modeSelect.value === "foreign";
        const choices = draft.assignments;
        const profile = selectedProfile();
        const preview = !!profile && routingNeedsApply(profile) && sameRouting(draft, profile);
        dialog.classList.toggle('routing-previewing-profile', preview);
        profilePreview.hidden = !preview;
        foreignCategoryHint.hidden = !foreign;
        foreignCategoryHint.classList.toggle('pending17', !!state && state.options.mode !== draft.options.mode);
        highlightDraft(draft, profile, changed || pending);

        const adRefs = selectedAdRefs.length ? selectedAdRefs : availableAdRefs;
        const effective = adRefs.filter(ref => availableAdRefs.includes(ref) || (state?.adCategories || []).includes(ref));
        const affected = effective.filter(ref => !categoryAction(choices, ref));
        adsSources.replaceChildren(...affected.map(ref => {
            const row = document.createElement('li');
            const [, file, code] = ref.split(':');
            row.textContent = affected.some(other => other !== ref && other.split(':')[2] === code) ? code+' ('+file+')' : code || ref;
            if (file) {
                const link = document.createElement('a');
                link.href = '#xkm-sources';
                link.textContent = xkmT('source') + ' →';
                link.title = state?.sourceAliases?.[file] || file;
                link.setAttribute('aria-label', [xkmT('source'), link.title, code].join(' · '));
                link.onclick = event => {
                    event.preventDefault();
                    window.xkmOpenSource(ref);
                };
                row.append(' · ', link);
            }
            return row;
        }));
        syncChoices(modeChoices, modeSelect, busy || !state);
        syncChoices(adsChoices, adsSelect, busy || !state || !effective.length,
            value => value === 'yes' && !availableAdRefs.length);
        adsHint.textContent = !effective.length
            ? xkmT("add_an_advertising_category_on_the_sources_tab")
            : affected.length < effective.length
                ? xkmT("this_category_has_an_explicit_assignment")
                : '';

        dialog.querySelectorAll('input,textarea,select').forEach(input => {
            if (input.closest('.xkm-mode-choices, .xkm-ads-choices')) return;
            if (input.closest('.xkm-asn')) {
                input.disabled = busy || !state ||
                    ((input === asnCheckbox || input === legacyAsnAction) &&
                        !state.rules.some(r => r.tag === 'custom-asn-vpn'));
                return;
            }
            if (input === adsSelect) {
                input.disabled = busy || !state || (!availableAdRefs.length && !selectedAdRefs.length);
                input.options[1].disabled = !availableAdRefs.length;
                return;
            }
            if (input.matches('.routing-category-action')) {
                const vpn = input.querySelector('option[value="vpn"]');
                vpn.disabled = foreign;
                input.value = effectiveAction(input.dataset.assignment, draft.options.mode);
                if (window.panelUI && foreign && input.dataset.assignment === 'vpn') {
                    input.title = xkmT('through_vpn') + ' · ' + xkmT('selective');
                } else if (window.panelUI) input.removeAttribute('title');
                input.dataset.action = input.value;
                input.disabled = busy || !state;
                return;
            }
            input.disabled = busy || (input === asnCheckbox &&
                (!state || !state.rules.some(r => r.tag === "custom-asn-vpn")));
        });
        for(const key of ['vpnDomains','vpnIPs']){
            const group=fields[key].closest('[data-field]');
            group.inert=foreign;
            group.classList.toggle('foreign17',foreign);
            fields[key].disabled=switches[key].disabled=busy||!state||foreign;
        }
        window.panelUI?.routing({draft, state, fields, profileSelect, busy, sameList, adsChoices, modeChoices, asnPanel, sourceGrid});
        asnAdd.disabled = busy || !state;
        asnList.querySelectorAll('button').forEach(button => { button.disabled = busy || !state; });
    }

    function highlightDraft(draft, profile, dirty) {
        const baselines = state && dirty ? [state, ...(profile ? [profile] : [])] : [];
        const mark = (control, differs) => control.classList.toggle('routing-draft-change', baselines.some(differs));

        const markPending = (control, differs) => control.classList.toggle(
            'routing-draft-change', !!state && differs(state));
        markPending(modeChoices, previous => draft.options.mode !== previous.options.mode);
        mark(asnCheckbox, previous => draft.options.asnEnabled !== previous.options.asnEnabled);
        markPending(adsChoices, previous => !sameList(draft.assignments.ads || [], assignmentsOf(previous).ads || []));
        markPending(asnPanel, previous => !sameAsn(draft.options.asn, previous.options.asn) ||
            draft.options.asnEnabled !== previous.options.asnEnabled);
        markPending(legacyAsnRow, previous => draft.options.asnEnabled !== previous.options.asnEnabled ||
            (draft.options.asn.legacyAction ?? 'vpn') !== (previous.options.asn?.legacyAction ?? 'vpn'));
        for (const row of asnList.querySelectorAll('[data-asn]')) {
            const number = Number(row.dataset.asn);
            const entry = draft.options.asn.entries.find(item => item.number === number);
            markPending(row, previous => {
                const earlier = previous.options.asn?.entries.find(item => item.number === number);
                const wasEnabled = !!previous.options.asn?.enabled && earlier?.enabled;
                return !earlier || wasEnabled !== entry.enabled || earlier.action !== entry.action ||
                    !sameList(earlier.prefixes, entry.prefixes);
            });
        }
        for (const [key, area] of Object.entries(fields)) {
            mark(area, previous => !sameList(draft.custom[key] || [], previous.custom?.[key] || []));
        }

        for (const select of sourceGrid.querySelectorAll('.routing-category-action')) {
            const source = select.dataset.source;
            const badge = select.parentElement.querySelector('.xkm-category-status');
            const action = select.dataset.assignment;
            const proposed = effectiveAction(action, draft.options.mode);
            const modified = baselines.some(previous => {
                const earlier = categoryAction(assignmentsOf(previous), source);
                return action !== earlier || proposed !== effectiveAction(earlier, previous.options.mode);
            }) || (!!state?.categoryAssignmentsPending &&
                (proposed || 'inactive') !== badge.dataset.liveState);
            select.classList.toggle('routing-draft-change', modified);
            badge.classList.toggle('routing-draft-change', modified);
            badge.dataset.state = modified ? proposed || 'inactive' : badge.dataset.liveState;
            const proposedOption = [...select.options].find(option => option.value === proposed);
            badge.textContent = modified ? proposedOption.textContent : badge.dataset.liveLabel;
            if (window.panelUI && state) {
                const earlier = categoryAction(assignmentsOf(state), source);
                const row = select.closest('.routing-option');
                const before = [...select.options].find(opt => opt.value === effectiveAction(earlier, state.options.mode));
                const different = effectiveAction(earlier, state.options.mode) !== proposed;
                row.classList.toggle('assignment-change', different);
                select.classList.toggle('routing-draft-change', different);
                badge.classList.remove('routing-draft-change');
                badge.hidden = !different;
                badge.textContent = different ? (document.documentElement.lang==='ru'
                    ? 'Сейчас ' + before.textContent.toLowerCase().replace('vpn','VPN') + ', сменится на →'
                    : 'Currently ' + before.textContent + ', changing to →') : '';
                badge.setAttribute('aria-label', xkmT('active_assignment') + before.textContent);
                badge.dataset.state = earlier || 'inactive';
                continue;
            }
            badge.setAttribute('aria-label', xkmT(modified ? "routing_pending_assignment" : "active_assignment") +
                badge.textContent);
        }
    }

    function option(source, action, liveAction, parent, kind, metadata) {
        const row = document.createElement('div');
        row.className = 'routing-option';
        row.hidden = (availableAdRefs.includes(source) || selectedAdRefs.includes(source)) && !action;
        row.title = source;

        const title = document.createElement('div');
        title.style.overflowWrap = 'anywhere';
        title.textContent = names[source] || (source === "ext:zkeenip.dat:cdn77" ? "CDN77" : source);

        const [, file, code] = source.split(':');
        const {description} = datReference.category(file, kind, code, metadata?.description);

        const select = document.createElement('select');
        select.className = 'routing-category-action';
        select.dataset.source = source;
        select.setAttribute('aria-label', xkmT("category_assignment") + title.textContent);
        select.style.cssText = 'background:#111111;border:1px solid #303030;';
        for (const [value, text] of [
            ['', xkmT("disabled")], ['vpn', xkmT("through_vpn")],
            ['direct', xkmT("direct")], ['block', xkmT("block_2")]
        ]) {
            const item = document.createElement('option');
            item.value = value;
            item.textContent = text;
            select.appendChild(item);
        }
        select.dataset.assignment = action;
        select.value = effectiveAction(action, modeSelect.value);
        select.onchange = () => {
            select.dataset.assignment = select.value;
            updateButtons();
        };

        const active = categoryStatus.badge(liveAction);
        active.dataset.liveState = liveAction;
        active.dataset.liveLabel = active.textContent;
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

    function defaultAdRefs(available) {
        const loyal = available.find(ref =>
            /^ext:geosite_(?:xkm_loyalsoldier-geosite|loyalsoldier)\.dat:category-ads-all$/i.test(ref));
        const codes = ['category-ads-all', 'category-ads-and-telemetry'];
        const defaults = codes.flatMap(code => {
            const matching = available.filter(ref => ref.split(':').at(-1).toLowerCase() === code);
            const ref = matching.find(item => item.startsWith('ext:geosite_v2fly.dat:')) ||
                matching.find(item => item.startsWith('ext:geosite_xkm_v2fly-geosite.dat:')) || matching[0];
            return ref ? [ref] : [];
        });
        if (!loyal) return defaults;
        const v2fly = defaults.filter(ref => /^ext:geosite_(?:v2fly|xkm_v2fly-geosite)\.dat:/i.test(ref));
        const supplement = v2fly.filter(ref => /:category-ads-(?:all|and-telemetry)$/i.test(ref));
        return [...(supplement.length === 2 ? supplement : defaults.filter(ref => ref !== loyal)), loyal];
    }

    let availableAdRefs = [];
    let selectedAdRefs = [];

    function renderAdCategories(data, choices) {
        availableAdRefs = defaultAdRefs(data.adCategories || []);
        // Keep saved profiles intact until the user toggles ad blocking.
        selectedAdRefs = [...(choices.ads || [])];
        adsSelect.value = selectedAdRefs.length ? 'yes' : '';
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
        loadAsn(data.options.asn);
        for (const key of Object.keys(fields)) {
            switches[key].setAttribute("aria-checked",String(!data.custom?.disabled?.includes(key)));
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
        const groups = new Map();
        for (const source of data.available) {
            const metadata = catalog.get(source);
            const file = source.split(':')[1];
            const filename = data.sourceAliases?.[file] ?? file;
            const kind = metadata?.kind ||
                (filename.startsWith('geoip') || file === 'zkeenip.dat' ? 'ip' : 'domain');
            const key = kind + ':' + filename;
            if (!groups.has(key)) {
                const group = document.createElement('section');
                group.className = 'routing-source-group';
                const heading = document.createElement('h4');
                heading.textContent = filename;
                group.appendChild(heading);
                (kind === 'ip' ? ips : domains).appendChild(group);
                groups.set(key, group);
            }
            option(source, categoryAction(choices, source), liveActions.get(source) || 'inactive',
                groups.get(key), kind, metadata);
        }
        for (const group of groups.values()) {
            group.hidden = !group.querySelector('.routing-option:not([hidden])');
        }

        window.panelUI?.groups();
        const asn = data.rules.find(r => r.tag === 'custom-asn-vpn');
        legacyAsnRow.hidden = !asn;
        if (asn) asnTitle.textContent = xkmT("routing_legacy_asn") +
            ' (' + xkmNumber(asn.ipCount) + xkmT("subnets");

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
        const {custom} = snapshot;
        const options = {...snapshot.options, asn: snapshot.options.asn ?? state.options.asn};
        const assignments = assignmentsOf(snapshot, readCategoryChoices().vpn);
        const payload = {
            enabled: options.mode === "foreign" ? [] : assignments.vpn,
            assignments,
            custom: {...custom,...Object.fromEntries(Object.keys(fields).map(key => [key, custom[key] || []]))},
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
        .routing-mode-summary {
            font-size:18px;
            color:#ffda69;
            font-weight:700;
            line-height:1.55;
            margin:8px 0 12px;
        }
        .routing-profile-preview-note {
            color:#ffda69;
            font-weight:700;
            margin:8px 0 12px;
        }
        #routingDialog select.routing-draft-change,
        #routingDialog textarea.routing-draft-change,
        #routingDialog .xkm-category-status.routing-draft-change {
            color:#ffda69 !important;
            border-color:#a98b43 !important;
        }
        #routingDialog .xkm-category-status.routing-draft-change {
            background:#302715;
        }
        #routingDialog input[type=checkbox].routing-draft-change {
            accent-color:#ffda69 !important;
            outline:1px solid #a98b43;
        }
        .xkm-routing-columns {
            display:grid;
            grid-template-columns:minmax(0, 1fr) minmax(0, 1.2fr);
            gap:16px;
        }
        @media(max-width:1000px) {
            .xkm-routing-columns {
                grid-template-columns:minmax(0, 1fr);
            }
        }
        #routingDialog .routing-grid,
        #routingDialog .routing-custom-grid {
            margin:12px 0 0;
        }
        .xkm-routing-card {
            background:#141414;
            border:1px solid #303030;
            padding:18px;
            border-radius:9px;
        }
        .xkm-routing-card h3 {
            margin-top:0;
        }
        #routingDialog .routing-field-errors {
            color:#ff7373; padding-left:1.4em; margin:8px 0 0;
            max-height:12em; overflow:auto; overflow-wrap:anywhere; font-size:14px;
        }
        #routingDialog .routing-editor { position:relative; }
        #routingDialog .routing-editor textarea { display:block; }
        #routingDialog .routing-error-highlight {
            position:absolute; inset:1px auto auto 1px; box-sizing:border-box;
            overflow:hidden; pointer-events:none; white-space:pre-wrap; overflow-wrap:break-word;
            color:transparent; z-index:1;
        }
        #routingDialog .routing-invalid-line { background:#ff242450; }
        #routingDialog textarea[aria-invalid="true"] { border-color:#ff7373; }
        .routing-rename-dialog {
            background:#171717;
            color:#ededed;
            border:1px solid #444;
            border-radius:12px;
            padding:20px;
            width:min(400px, calc(100vw - 36px));
        }
        .routing-rename-dialog::backdrop { background:#0009; }
        .routing-rename-dialog input { display:block; margin-top:8px; }
        .routing-rename-dialog input:focus-visible { outline:2px solid #49d68a; outline-offset:2px; }
        .routing-rename-dialog form > div {
            display:flex; justify-content:flex-end; gap:8px; margin-top:16px;
        }
        .routing-rename-dialog button.primary { background:#17653d; border-color:#49d68a; }
        .routing-source-group {
            border:1px solid #434343;
            border-radius:7px;
            padding:10px 12px;
            margin-bottom:10px;
        }
        .routing-source-group h4 {
            margin:0 0 4px;
            color:#c8c8c8;
            font-size:13px;
            overflow-wrap:anywhere;
        }
        .routing-system-exceptions {
            margin:8px 0 0;
        }
        .xkm-routing-actions {
            position:sticky;
            top:var(--xkm-header-height, 0px);
            z-index:10;
            display:flex;
            align-items:center;
            justify-content:space-between;
            flex-wrap:wrap;
            gap:8px 16px;
            padding:12px 0;
            margin-bottom:12px;
            background:#090909;
            border-bottom:1px solid #303944;
        }
        .routing-context { min-width:0; flex:1 1 300px; overflow-wrap:anywhere; }
        .routing-heading, .routing-commands, .routing-profile-actions, .routing-profiles {
            display:flex;
            align-items:center;
            flex-wrap:wrap;
            gap:8px;
        }
        .routing-heading { gap:4px 16px; }
        .routing-heading h2 { margin:0; font-size:21px; }
        .routing-heading span, .routing-message, .routing-profile-description {
            font-size:13px;
            line-height:1.45;
        }
        .routing-message:not(:empty) { margin-top:3px; max-height:15vh; overflow:auto; }
        .routing-commands { margin-left:auto; max-width:100%; }
        .routing-commands button { max-width:100%; }
        .routing-commands .routing-profile-save { color:#82baff; }
        .routing-commands .routing-save {
            color:white;
            background:#0878c9;
            border-color:#168de2;
            font-weight:bold;
        }
        .routing-commands .routing-save:hover:not(:disabled) { background:#086aaf; }
        .routing-commands .routing-save:disabled {
            opacity:1;
            background:#16334b;
            border-color:#305472;
            color:#95aec4;
        }
        .routing-profiles {
            justify-content:space-between;
            gap:10px 20px;
            padding:12px 15px;
            margin:0 0 14px;
        }
        .routing-profile-info { min-width:0; overflow-wrap:anywhere; }
        .routing-profiles h3 { margin:0 0 4px; }
        .routing-profile-actions { min-width:0; max-width:100%; }
        .routing-profile-description { color:#ababab; }
        .routing-profile-preview-note { margin:4px 0 0; font-size:13px; }
        .routing-profile-actions select {
            width:clamp(210px, 20vw, 320px);
            text-overflow:ellipsis;
            max-width:100%;
            min-width:0;
            padding:9px;
            color:#ededed;
            background:#111;
            border:1px solid #393939;
            border-radius:6px;
        }
        .routing-profile-actions .routing-profile-load {
            color:#85caff;
            border-color:#375d7a;
        }
        @media(max-width:900px) {
            .routing-profile-actions { width:100%; }
            .routing-profile-actions select { flex:1 1 100%; }
            .routing-profile-actions button { padding:8px; white-space:normal; }
        }
        @media(max-width:760px) {
            .xkm-routing-actions { gap:6px; padding:8px 0; }
            .routing-heading h2 { font-size:17px; }
            .routing-heading { gap:2px 8px; }
            .routing-heading span, .routing-message { font-size:12px; }
            .routing-profiles { padding:10px; }
            .routing-profile-actions { gap:6px; }
            .routing-profile-actions button { padding:8px 6px; font-size:13px; }
            .routing-commands { flex:1 1 100%; gap:5px; flex-wrap:nowrap; }
            .routing-commands button {
                padding:8px 5px;
                white-space:normal;
                font-size:13px;
                flex:1;
                min-width:0;
                overflow-wrap:anywhere;
            }
            .routing-commands .routing-save, .routing-commands .routing-profile-save { flex:1.65; }
        }
        @media(max-width:600px) {
            .routing-heading h2 { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
            .routing-commands button { font-size:12px; }
            .routing-commands .routing-close { flex:1.2; }
        }
        @media(min-width:601px) and (max-width:900px) {
            .routing-profile-actions select { flex:1 1 200px; }
        }
        @media(max-height:500px) {
            .xkm-routing-actions { padding:5px 0; }
            .routing-commands button { padding-block:6px; }
            .routing-message:not(:empty) { max-height:12vh; }
            .routing-heading h2 { font-size:16px; }
            .routing-context { flex-basis:190px; }
            .routing-commands { flex:0 1 auto; }
            .routing-commands button { padding:6px; font-size:12px; white-space:normal; }
        }
    `;

    document.head.appendChild(pageStyle);

    bar.style.display = 'none';
    tabs.remove();

    profilePanel.style.display = '';
    profilePanel.classList.add('routing-profiles');
    profileSelect.setAttribute('aria-label', xkmT("routing_profile"));

    sourceGrid.style.display = '';
    customGrid.style.display = '';

    const sourceCard = document.createElement('section');
    sourceCard.className = 'xkm-routing-card routing-source-categories';
    sourceCard.id = 'routing-source-categories';
    const sourceHeading = document.createElement('h3');
    sourceHeading.textContent = xkmT("source_categories");
    sourceHeading.tabIndex = -1;

    const foreignCategoryHint = document.createElement('p');
    foreignCategoryHint.className = 'routing-category-description';
    foreignCategoryHint.textContent = xkmT("routing_foreign_category_hint");
    foreignCategoryHint.hidden = true;
    sourceCard.append(sourceHeading, foreignCategoryHint, sourceGrid);

    const customCard = document.createElement('section');
    customCard.className = 'xkm-routing-card';

    const customHeading = document.createElement('h3');
    customHeading.textContent = xkmT("custom_rules");

    customCard.append(customHeading, customGrid);

    const columns = document.createElement('div');
    columns.className = 'xkm-routing-columns';
    columns.append(sourceCard, customCard);

    const modeCard = document.createElement('section');
    modeCard.className = 'xkm-routing-card';
    modeCard.style.marginBottom = '14px';

    const modeHeading = document.createElement('h3');
    modeHeading.textContent = xkmT("routing_mode");

    const adsLabel = document.createElement('label');
    adsLabel.className = 'routing-option routing-ad-option';
    const adsTitle = document.createElement('span');
    adsTitle.textContent = xkmT("ad_and_tracker_blocking");
    const adsSelect = document.createElement('select');
    adsSelect.name = 'ad-blocking';
    adsSelect.style.cssText = 'background:#111111;color:#ededed;border:1px solid #303030;min-width:0;';
    adsSelect.add(new Option(xkmT("routing_ads_no"), ''));
    adsSelect.add(new Option(xkmT("routing_ads_yes"), 'yes'));
    adsSelect.onchange = () => {
        selectedAdRefs = adsSelect.value ? [...availableAdRefs] : [];
        updateButtons();
    };
    adsLabel.append(adsTitle, adsSelect);

    const adsHint = document.createElement('div');
    adsHint.style.cssText = "font-size:12px;color:#ababab;line-height:1.55;margin-top:8px;margin-bottom:12px";
    const adsSources = document.createElement('ul');
    adsSources.className = 'xkm-ad-sources';

    function choicesFor(select, className, name, entries) {
        const group = document.createElement('fieldset');
        group.className = className;
        group.setAttribute('aria-label', name);
        for (const [value, caption, description] of entries) {
            const row = document.createElement('label');
            const input = document.createElement('input');
            input.type = 'radio';
            input.name = className;
            input.value = value;
            input.addEventListener('change', () => {
                select.value = value;
                select.dispatchEvent(new Event('change'));
            });
            const text = document.createElement('span');
            const title = document.createElement('strong');
            title.textContent = caption;
            text.append(title);
            if (description) {
                const note = document.createElement('small');
                note.textContent = description;
                text.append(note);
            }
            row.append(input, text);
            group.append(row);
        }
        return group;
    }

    function syncChoices(group, select, disabled, unavailable = () => false) {
        for (const input of group.querySelectorAll('input')) {
            input.checked = input.value === select.value;
            input.disabled = disabled || unavailable(input.value);
        }
    }

    const modeChoices = choicesFor(modeSelect, 'xkm-mode-choices', xkmT('routing_mode'), [
        ['selective', xkmT('selective'), xkmT('routing_selective_summary')],
        ['foreign', xkmT('all_foreign_traffic'), xkmT('routing_foreign_summary')]
    ]);
    const adsChoices = choicesFor(adsSelect, 'xkm-ads-choices', xkmT('ad_and_tracker_blocking'), [
        ['yes', xkmT('routing_ads_enabled')],
        ['', xkmT('routing_ads_disabled')]
    ]);
    optionsRow.remove();
    modeLabel.hidden = true;
    modeHint.hidden = true;
    adsLabel.hidden = true;
    const adsCard = document.createElement('section');
    adsCard.className = 'xkm-routing-card';
    const adsHeading = document.createElement('h3');
    adsHeading.textContent = xkmT('ad_and_tracker_blocking');
    adsCard.append(adsHeading, adsChoices, adsLabel, adsSources, adsHint);
    const adStats = document.createElement('div');
    adStats.className = 'xkm-ad-stats';
    adStats.hidden = true;
    adStats.style.cssText = 'align-items:baseline;gap:8px;flex-wrap:wrap;margin:12px 0';
    const hits = document.createElement('strong');
    hits.style.cssText = 'color:#ff8585;font-size:22px;font-variant-numeric:tabular-nums';
    const since = document.createElement('span');
    since.style.cssText = 'font-size:13px;color:#ababab';
    const resetHits = document.createElement('button');
    resetHits.type = 'button';
    resetHits.textContent = xkmT('ad_stats_reset');
    resetHits.style.cssText = 'font-size:13px;padding:5px 10px;margin-left:auto';
    const statsMessage = document.createElement('span');
    statsMessage.setAttribute('role', 'status');
    statsMessage.style.cssText = 'flex-basis:100%;font-size:13px';
    statsMessage.hidden = true;
    let statsSince;
    let confirmingReset = false;
    resetHits.onclick = async () => {
        if (statsBusy || confirmingReset || !statsSince) return;
        const epoch = statsSince;
        confirmingReset = true;
        resetHits.disabled = true;
        clearTimeout(statsTimer);
        try {
            if (await xkmDialog.confirm(xkmT('ad_stats_confirm'))) {
                await refreshAdStats(epoch);
            }
        } finally {
            confirmingReset = false;
            resetHits.disabled = false;
            scheduleStats();
        }
    };
    adStats.append(hits, document.createTextNode(xkmT('ad_stats_hits')), since, resetHits, statsMessage);
    adStats.title = xkmT('ad_stats_info');
    adsCard.append(adStats);

    // Poll only while the card is visible. An unavailable collector is not a zero.
    let statsVisible = false;
    let statsAvailable = false;
    let statsBusy = false;
    let statsTimer;
    function scheduleStats() {
        clearTimeout(statsTimer);
        if (statsVisible && !document.hidden && !confirmingReset && statsAvailable) {
            statsTimer = setTimeout(refreshAdStats, 15000);
        }
    }
    async function refreshAdStats(epoch) {
        const reset = Number.isSafeInteger(epoch);
        clearTimeout(statsTimer);
        if (statsBusy || (!reset && (!statsVisible || document.hidden || confirmingReset))) return;
        resetHits.disabled = true;
        statsBusy = true;
        const controller = new AbortController();
        const limit = setTimeout(() => controller.abort(), 5000);
        try {
            const request = {cache: 'no-store', signal: controller.signal};
            if (reset) {
                request.method = 'POST';
                request.headers = {'Content-Type':'application/json', 'X-XKeen-Manager':'1'};
                request.body = JSON.stringify({reset:true, since:epoch});
            }
            const response = await fetch('ad-stats.cgi', request);
            if (!response.ok) throw new Error('ad stats');
            const data = await response.json();
            if (typeof data.active === 'boolean' && Number.isSafeInteger(data.hits) && data.hits >= 0 &&
                    Number.isSafeInteger(data.since) && data.since > 0) {
                statsSince = data.since;
                statsMessage.hidden = true;
                hits.textContent = data.hits.toLocaleString();
                since.textContent = xkmT(data.active ? 'ad_stats_since' : 'ad_stats_paused') + new Date(data.since * 1000).toLocaleString();
                statsAvailable = true;
                adStats.hidden = false;
            } else {
                if (reset) throw new Error('ad stats reset');
                // A paused collector with a saved count is still displayed.
                // With no state, try again on the next visit to this card.
                statsAvailable = false;
                adStats.hidden = true;
            }
        } catch {
            if (reset) {
                statsMessage.textContent = xkmT('ad_stats_failed');
                statsMessage.hidden = false;
            } else {
                adStats.hidden = true;
            }
        } finally {
            clearTimeout(limit);
            statsBusy = false;
            resetHits.disabled = confirmingReset;
            scheduleStats();
        }
    }
    if (window.IntersectionObserver) {
        const observer = new IntersectionObserver(([entry]) => {
            statsVisible = entry.isIntersecting;
            refreshAdStats();
        });
        observer.observe(adsCard);
        document.addEventListener('visibilitychange', refreshAdStats);
    }

    const modeColumns = document.createElement('div');
    modeColumns.className = 'xkm-routing-columns xkm-mode-columns';
    const selectors = document.createElement('section');
    selectors.className = 'xkm-routing-card';
    selectors.append(modeHeading, modeLabel, modeChoices);
    modeColumns.append(selectors, adsCard);

    const asnPanel = document.createElement('section');
    asnPanel.className = 'xkm-routing-card xkm-asn';
    asnPanel.style.marginTop = '14px';
    const asnRow = document.createElement('div');
    asnRow.className = 'xkm-asn-row';
    const asnAdd = document.createElement('button');
    asnAdd.type = 'button';
    asnAdd.textContent = xkmT('routing_asn_add');
    const asnField = document.createElement('input');
    asnField.placeholder = 'AS13335';
    asnField.setAttribute('aria-label', xkmT('routing_asn_number'));
    asnField.maxLength = 12;
    const asnForm = document.createElement('div');
    asnForm.className = 'xkm-asn-row';
    asnForm.hidden = true;
    const asnLookup = document.createElement('button');
    asnLookup.type = 'button';
    asnLookup.textContent = xkmT('routing_asn_lookup');
    const asnCancel = document.createElement('button');
    asnCancel.type = 'button';
    asnCancel.textContent = xkmT('cancel');
    const asnStatus = document.createElement('p');
    asnStatus.setAttribute('aria-live', 'polite');
    const asnList = document.createElement('ul');
    const asnHint = document.createElement('p');
    const legacyAsnRow = document.createElement('li');
    const legacyAsnAction = asnActionSelect(xkmT('routing_legacy_asn'));
    legacyAsnAction.onchange = () => {
        legacyAsnAction.dataset.action = legacyAsnAction.value;
        if (legacyAsnAction.value === 'vpn') delete asnDraft.legacyAction;
        else asnDraft.legacyAction = legacyAsnAction.value;
        updateButtons();
    };
    legacyAsnRow.hidden = true;
    legacyAsnRow.append(asnLabel, legacyAsnAction);
    asnRow.append(asnAdd);
    asnForm.append(asnField, asnLookup, asnCancel);
    asnPanel.append(asnRow, asnForm, asnStatus, asnHint, asnList);
    modeCard.className = 'xkm-routing-settings';
    modeCard.append(modeColumns, modeHint);

    let asnDraft = {enabled:false, entries:[]};
    function loadAsn(settings) {
        asnDraft = structuredClone(settings ?? {enabled:false, entries:[]});
        if (!asnDraft.enabled) asnDraft.entries.forEach(entry => { entry.enabled = false; });
        asnStatus.textContent = '';
        asnForm.hidden = true;
        asnField.value = '';
        renderAsn();
    }

    function asnActionSelect(name) {
        const action = document.createElement('select');
        action.setAttribute('aria-label', xkmT('routing_asn_action') + ' ' + name);
        for (const [value, key] of [['vpn','routing_asn_vpn'], ['direct','routing_asn_direct'], ['block','routing_asn_block']]) {
            action.add(new Option(xkmT(key), value));
        }
        return action;
    }

    function renderAsn() {
        legacyAsnAction.value = asnDraft.legacyAction ?? 'vpn';
        legacyAsnAction.dataset.action = legacyAsnAction.value;
        asnHint.hidden = asnDraft.entries.length > 0;
        asnHint.textContent = xkmT('routing_asn_empty');
        asnList.replaceChildren(...asnDraft.entries.map(entry => {
            const row = document.createElement('li');
            row.dataset.asn = entry.number;
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = entry.enabled;
            const label = document.createElement('label');
            label.append(checkbox, 'AS' + entry.number + ' · ' + xkmNumber(entry.prefixes.length) +
                xkmT('subnets').replace(/\)$/, ''));
            const action = asnActionSelect('AS' + entry.number);
            action.value = entry.action;
            action.dataset.action = action.value;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = xkmT('delete');
            remove.setAttribute('aria-label', xkmT('delete') + ' AS' + entry.number);
            checkbox.onchange = () => { entry.enabled = checkbox.checked; updateButtons(); };
            action.onchange = () => {
                entry.action = action.value;
                action.dataset.action = action.value;
                updateButtons();
            };
            remove.onclick = () => {
                asnDraft.entries = asnDraft.entries.filter(value => value.number !== entry.number);
                renderAsn();
                updateButtons();
                asnAdd.focus();
            };
            row.append(label, action, remove);
            return row;
        }), legacyAsnRow);
    }

    asnAdd.onclick = () => {
        asnForm.hidden = false;
        asnField.focus();
    };
    asnCancel.onclick = () => {
        asnField.value = '';
        asnForm.hidden = true;
        asnStatus.textContent = '';
        asnAdd.focus();
    };
    asnField.onkeydown = event => {
        if (event.key === 'Enter') { event.preventDefault(); asnLookup.click(); }
    };
    asnLookup.onclick = async () => {
        if (busy) return;
        const match = /^(?:AS)?([0-9]{1,10})$/i.exec(asnField.value.trim());
        const number = match ? Number(match[1]) : 0;
        if (number < 1 || number > 4294967294 || asnDraft.entries.some(entry => entry.number === number)) {
            asnStatus.textContent = xkmT('routing_asn_invalid');
            return;
        }
        busy = asnLookup.disabled = asnCancel.disabled = true;
        asnStatus.textContent = xkmT('routing_asn_loading');
        updateButtons();
        try {
            const response = await fetch('routing-v140.cgi', {
                method:'POST',
                headers:{'Content-Type':'application/json','X-XKeen-Manager':'1'},
                body:JSON.stringify({action:'lookup_asn', number})
            });
            if (!response.ok) throw new Error();
            const entry = await response.json();
            const prefixCount = asnDraft.entries.reduce((total, item) => total + item.prefixes.length, entry.prefixes.length);
            if (asnDraft.entries.length >= 16 || prefixCount > 3000 ||
                JSON.stringify({enabled:true, entries:[...asnDraft.entries, entry]}).length > 90000) {
                asnStatus.textContent = xkmT('routing_asn_limit');
                return;
            }
            asnDraft.entries.push(entry);
            asnDraft.entries.sort((a,b) => a.number - b.number);
            asnField.value = '';
            asnForm.hidden = true;
            asnStatus.textContent = '';
            renderAsn();
        } catch {
            asnStatus.textContent = xkmT('routing_asn_failed');
        } finally {
            busy = asnLookup.disabled = asnCancel.disabled = false;
            updateButtons();
        }
    };

    const actions = dialog.querySelector('.xkm-routing-actions');
    actions.querySelector('.routing-heading').append(dialog.querySelector('h2'), label);
    save.textContent = xkmT("apply_settings");
    profileSave.textContent = xkmT("save_as_profile");
    close.textContent = xkmT("cancel");
    close.before(profileSave);

    dialog.replaceChildren(
        actions,
        profilePanel,
        modeCard,
        columns,
        fixed,
        asnPanel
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

    function sameAsn(left, right) {
        const empty = {enabled:false, entries:[]};
        const normalize = value => {
            const {enabled, entries, legacyAction = 'vpn'} = value ?? state?.options.asn ?? empty;
            return [legacyAction, entries.map(entry =>
                [entry.number, enabled && entry.enabled, entry.action, [...entry.prefixes].sort()])];
        };
        return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
    }

    function sameRouting(a, b) {
        const left = assignmentsOf(a);
        const right = assignmentsOf(b);
        return sameList(a.custom?.disabled||[],b.custom?.disabled||[]) && a.options.mode === b.options.mode &&
            a.options.asnEnabled === b.options.asnEnabled &&
            sameAsn(a.options.asn, b.options.asn) &&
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

    profileSelect.onchange = async () => {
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
                !await xkmDialog.confirm(xkmT("replace_unapplied_settings_with_this_profile"))) {
                profileSelect.value = previousSelection;
                return;
            }

            loadProfileDraft(profile);
            message.textContent = '';
        }

        describeProfile();
        window.panelUI?.profiles();
    };

    profileLoad.onclick = async () => {
        if (profileLoad.disabled) return;

        const profile = selectedProfile();
        const draft = readDraft();
        if (!sameRouting(draft, state) && !sameRouting(draft, profile) &&
            !await xkmDialog.confirm(xkmT("replace_unapplied_settings_with_this_profile"))) return;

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
            window.panelUI?.profiles();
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

        const heading = area.closest('.routing-group').querySelector('h3');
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

                const originalText = area.value;
                const originalState = state;
                const current = new Set(
                    originalText.split(/\r?\n/)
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
                    await xkmDialog.alert(summary);
                    return;
                }

                if (current.size + added.length > 200) {
                    throw new Error(
                        xkmT("the_200_entry_limit_was_exceeded") +
                        xkmT("import_cancelled_found") + xkmNumber(imported.size)
                    );
                }

                if (!await xkmDialog.confirm(summary + xkmT("add_to_this_field"))) {
                    return;
                }
                if (busy || state !== originalState || area.value !== originalText) return;

                area.value = [...current, ...added].join('\n');

                message.style.color = '#49d68a';
                message.textContent =
                    xkmT("entries_added") + xkmNumber(added.length) +
                    xkmT("routing_has_not_changed_yet");

                updateButtons();

            } catch(e) {
                message.style.color = '#ef6868';
                message.textContent = xkmT("import_error") + e.message;
                await xkmDialog.alert(message.textContent);
            }
        };
    }

    const updateBeforeImport = updateButtons;

    updateButtons = function() {
        updateBeforeImport();

        importButtons.forEach(button => {
            button.disabled = busy || !state || !!button.closest('.foreign17');
        });
    };

    // XKM_V140_ROUTING_USER_LISTS

    const namedListButtons = [];

    for (const [key, area] of Object.entries(fields)) {
        const isIP = key.endsWith('IPs');

        const heading = area.closest('.routing-group').querySelector('h3');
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
        area.parentElement.before(panel);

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
            button.disabled = busy || !state || !!button.closest('.foreign17');
        });
    };

    // XKM_V140_CATALOG_REFRESH

    let catalogNeedsRefresh = false;

    document.addEventListener('xkm:catalog-changed', () => {
        catalogNeedsRefresh = true;
    });

    document.addEventListener('xkm:tab', async e => {
        if (e.detail !== 'routing' ||
            !catalogNeedsRefresh || busy) return;

        if (draftChanged() &&
            !await xkmDialog.confirm(xkmT("reload_the_category_list_and_discard_unapplied_settings"))) {
            return;
        }

        catalogNeedsRefresh = false;
        openRoutingPage();
    });

    readRouting().then(header).catch(() => {
        label.textContent = xkmT("routing_error");
        label.style.color = '#ef6868';
    });
})();
