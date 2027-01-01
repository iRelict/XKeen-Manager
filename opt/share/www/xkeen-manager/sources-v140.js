(() => {
    const page = document.getElementById('xkm-sources');
    if (!page) return;
    const datReference = window.xkmDatReference;

    const style = document.createElement('style');

    style.textContent = `
        #xkm-sources .source-header {
            display:flex;
            align-items:center;
            justify-content:space-between;
            gap:15px;
            flex-wrap:wrap;
            margin-bottom:18px;
        }
        #xkm-sources .source-header h2 {
            margin:0 0 8px;
        }
        #xkm-sources .source-routing-hint {
            display:flex;
            align-items:center;
            flex-wrap:wrap;
            gap:8px;
            margin:0 0 16px;
            padding:10px 12px;
            background:#141c25;
            border:1px solid #344658;
            border-radius:6px;
        }
        #xkm-sources .source-routing-link {
            padding:3px 8px;
            color:#85caff;
            font-weight:bold;
        }
        #xkm-sources .source-muted {
            color:#91a9bc;
            font-size:12px;
            margin-top:5px;
        }
        #xkm-sources td {
            vertical-align:top;
            line-height:1.6;
        }
        #xkm-sources .category-item {
            display:inline-flex;
            align-items:center;
            flex-wrap:wrap;
            gap:6px;
            margin:2px 4px 2px 0;
            padding:3px 8px;
            background:#181f2a;
            border:1px solid #53677d;
            border-radius:5px;
            font-size:12px;
            color:#e5edf5;
        }
        #xkm-sources .category-item:focus {
            outline:2px solid #85caff;
            outline-offset:2px;
            background:#183047;
        }
        #xkm-sources .source-repository:link,
        #xkm-sources .source-repository:visited {
            color:#67d69d;
            text-decoration:underline;
            text-underline-offset:2px;
        }
        #xkm-sources .source-repository:hover { color:#abebc9; }
        #xkm-sources .source-checksum { margin-top:5px; }
        #xkm-sources .source-checksum summary { cursor:pointer; }
        #xkm-sources .source-checksum code { overflow-wrap:anywhere; word-break:break-all; }
        #xkm-sources .category-item button {
            padding:2px 6px;
            font-size:inherit;
        }
        #xkm-sources .category-system-note { color:#ffe08b; }
        #xkm-sources .source-row-actions { display:grid; gap:6px; width:max-content; }
        #xkm-sources .source-row-actions button { width:100%; }
    `;

    document.head.appendChild(style);

    page.innerHTML = `
        <div class="source-header">
            <div>
                <h2>${xkmT("sources")}</h2>
                <div class="source-muted" id="source-summary">
                    ${xkmT("loading")}
                </div>
            </div>

            <button type="button" id="source-refresh">
                ${xkmT("refresh_list")}
            </button>
        </div>

        <h3>${xkmT("installed_databases_and_lists")}</h3>

        <div class="source-routing-hint">
            <strong>${xkmT("source_routing_hint")}</strong>
            <button type="button" class="source-routing-link" aria-controls="routing-source-categories">
                ${xkmT("routing")} →
            </button>
        </div>

        <div class="table-wrap">
            <table>
                <thead>
                    <tr>
                        <th>${xkmT("source")}</th>
                        <th>${xkmT("type")}</th>
                        <th>${document.documentElement.lang==='ru'?'Категории':'Categories'}</th>
                        <th>${document.documentElement.lang==='ru'?'Размер и дата':'Size and date'}</th>
                        <th>${xkmT("actions")}</th>
                    </tr>
                </thead>
                <tbody id="source-rows"></tbody>
            </table>
        </div>

        <div class="source-muted" style="margin-top:15px">
            ${xkmT("only_categories_registered_in_the_configuration_are_sho")}
        </div>
    `;

    const label17=(ru,en)=>document.documentElement.lang==='ru'?ru:en;
    const rows = page.querySelector('#source-rows');
    const summary = page.querySelector('#source-summary');
    const refresh = page.querySelector('#source-refresh');
    const routingHint = page.querySelector('.source-routing-hint');
    const routingLink = routingHint.querySelector('button');
    for (const state of ['vpn', 'direct', 'block']) {
        routingLink.before(window.xkmCategoryStatus.badge(state));
    }
    routingLink.onclick = () => {
        window.xkmNavigate('routing');
        window.panelUI?.tab(0);
        const categories = document.getElementById(routingLink.getAttribute('aria-controls'));
        categories.querySelector('h3').focus({preventScroll:true});
        categories.scrollIntoView({block:'start'});
    };

    let loading = false;
    let pendingSource = null;

    window.xkmOpenSource = ref => {
        pendingSource = ref;
        window.panelUI?.sourceTab(0);
        window.xkmNavigate('sources');
    };

    function cell(row, text) {
        const td = document.createElement('td');
        td.textContent = text;
        row.appendChild(td);
        return td;
    }

    function sizeText(n) {
        if (typeof n !== 'number') return '—';

        if (n >= 1048576) {
            return xkmNumber(n / 1048576, {minimumFractionDigits:2, maximumFractionDigits:2}) + xkmT("mb_2");
        }

        if (n >= 1024) {
            return xkmNumber(n / 1024, {minimumFractionDigits:1, maximumFractionDigits:1}) + xkmT("kb_2");
        }

        return xkmNumber(n) + xkmT("b_2");
    }

    async function renderSources() {
        if (loading) return;

        loading = true;
        refresh.disabled = true;
        summary.textContent = xkmT("loading");

        try {
            const response = await fetch('sources-v140.cgi', {
                cache:'no-store'
            });

            if (!response.ok) {
                throw new Error('HTTP ' + response.status);
            }

            const data = await response.json();
            if (!Array.isArray(data.installed)) {
                throw new Error(xkmT("invalid_api_response"));
            }

            rows.replaceChildren();
            let target = null;

            let categories = 0;
            let system = 0;

            for (const db of data.installed) {
                const row = document.createElement('tr');

                const name = cell(row, db.file);
                name.title=[xkmT(db.metadata?'added_by_the_manager':'no_manager_metadata'),...db.aliases].join(' · ');
                cell(row,
                    db.kind === 'domain' ? 'GeoSite' :
                    db.kind === 'ip' ? 'GeoIP' : 'DAT'
                );

                const reference = datReference.database(db);
                const snapshot = db.metadata?.source === 'local' &&
                    /^RunetFreedom snapshot: [^;]+; upstream SHA-256 ([0-9a-f]{64})\s*$/i.exec(reference.description);
                const details=document.createElement('div');
                details.className='dbdesc17';
                details.textContent=snapshot?xkmT("source_runetfreedom_snapshot"):reference.description;
                name.append(details);
                if (snapshot) {
                    const disclosure = document.createElement('details');
                    disclosure.className = 'source-checksum source-muted';
                    const label = document.createElement('summary');
                    label.textContent = xkmT("source_upstream_checksum");
                    const hash = document.createElement('code');
                    hash.textContent = snapshot[1];
                    disclosure.append(label, hash);
                    details.appendChild(disclosure);
                }
                const repositoryId = snapshot
                    ? {domain:'runetfreedom-geosite', ip:'runetfreedom-geoip'}[db.kind]
                    : reference.id;
                const link = datReference.repositoryLink(repositoryId,
                    xkmT(db.metadata && !snapshot ? "official_repository" : "reference_repository"));
                if (link) {
                    const repository = document.createElement('div');
                    link.classList.add('source-repository');
                    repository.appendChild(link);
                    details.appendChild(repository);
                }

                const categoryCell = cell(row, '');

                for (const category of db.categories) {
                    const item = document.createElement('span');
                    item.className = 'category-item';
                    item.dataset.ref = category.ref;
                    if (category.ref === pendingSource) target = item;
                    item.textContent = category.category;
                    const description = datReference.category(db.file, db.kind, category.category,
                        category.description, reference.id).description;
                    item.title = [category.ref, category.name, description].filter(Boolean).join(' · ');
                    if (category.system || category.adDefault) {
                        const notes = {
                            'ext:geoip_v2fly.dat:private': 'source_system_private',
                            'ext:geoip_v2fly.dat:ru': 'source_system_ru'
                        };
                        const note = document.createElement('span');
                        note.className = 'category-system-note';
                        note.textContent = xkmT(category.adDefault
                            ? 'source_ads_protected'
                            : (notes[category.ref] ?? 'system_protected'));
                        item.append(note);
                    } else if (category.removable) {
                        const remove = document.createElement('button');
                        remove.type = 'button';
                        remove.className = 'delete category-remove';
                        remove.textContent = xkmT('source_remove_category');
                        remove.setAttribute('aria-label', xkmT('source_remove_category') + ' ' + category.category);
                        remove.onclick = () => removeCategory(category, remove, categoryCell);
                        item.append(remove);
                    }

                    if (category.system || category.adDefault) system++;
                    else categories++;

                    categoryCell.appendChild(item);
                }

                if (!db.categories.length) {
                    categoryCell.textContent = xkmT("no_registered_categories");
                }

                const size=cell(row,sizeText(db.size));
                const date=document.createElement('small');
                date.textContent=db.modified?new Date(db.modified*1000).toLocaleDateString(xkmLocale()):'—';
                date.title=db.modified?new Date(db.modified*1000).toLocaleString(xkmLocale()):'';
                size.append(date);
                const actions = document.createElement('div');
                actions.className = 'source-row-actions';
                cell(row, '').append(actions);
                if (db.kind !== "unknown") {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.textContent = label17('+ Добавить категорию','+ Add category');
                    button.onclick = () => openCategory(db);
                    actions.appendChild(button);
                }
                const removeButton = document.createElement('button');
                removeButton.type = 'button';
                removeButton.className = 'delete';
                removeButton.textContent = xkmT("delete_database");
                const systemCategory=db.categories.some(c=>c.system||c.adDefault);
                removeButton.disabled=systemCategory;
                removeButton.title=systemCategory ? label17('Системные категории защищены','Protected system categories') :
                    label17('Сначала отключите категории в маршрутизации и удалите их из источника','Detach categories from routing and remove them from this source first');
                if(systemCategory)actions.title=removeButton.title;
                else removeButton.onclick=()=>removeSource(db,removeButton);
                actions.appendChild(removeButton);
                if (db.metadata &&
                    (db.metadata.source === "repository" ||
                     db.metadata.source === "url")) {
                    const versions = document.createElement("button");
                    versions.type = "button";
                    versions.textContent = xkmT("versions");
                    versions.onclick = () => openSourceUpdate(db);
                    actions.insertBefore(versions, actions.lastChild);
                }
                rows.appendChild(row);
            }

            window.panelUI?.sources();
            summary.style.color = '';
            summary.textContent =
                xkmT("installed_databases") + xkmNumber(data.installed.length) +
                xkmT("categories_2") + xkmNumber(categories) +
                xkmT("system_categories") + xkmNumber(system);

            if (pendingSource && !page.hidden) {
                const destination = target || summary;
                if (!target) summary.textContent = xkmT('database_not_found') + ' · ' + pendingSource.split(':')[1];
                destination.tabIndex = -1;
                destination.focus({preventScroll:true});
                destination.scrollIntoView({block:'center', inline:'nearest'});
            }

        } catch(e) {
            summary.style.color = '#ef6868';
            summary.textContent = xkmT("error") + e.message;
        } finally {
            pendingSource = null;
            loading = false;
            refresh.disabled = false;
        }
    }

    // XKM_V140_CATEGORY_UI

    const categoryStyle = document.createElement('style');

    categoryStyle.textContent = `
        .xkm-category-form {
            border:1px solid #354354;
            background:#181f2a;
            border-radius:8px;
            padding:16px;
            margin-bottom:18px;
        }
        .xkm-category-fields {
            display:grid;
            grid-template-columns:1fr 1fr 2fr;
            gap:12px;
            margin:14px 0;
        }
        .xkm-category-fields label {
            color:#91a9bc;
            font-size:13px;
        }
        .xkm-category-fields input {
            display:block;
            margin-top:6px;
        }
        @media(max-width:800px) {
            .xkm-category-fields {
                grid-template-columns:1fr;
            }
        }
    `;

    document.head.appendChild(categoryStyle);

    const categoryForm = document.createElement('section');

    categoryForm.className = 'xkm-category-form';
    categoryForm.hidden = true;

    categoryForm.innerHTML = `
        <h3 style="margin-top:0" id="category-title"></h3>

        <div class="xkm-category-fields">
            <label>
                ${xkmT("category_code")}
                <input id="category-code"
                    placeholder="github">
            </label>
            <label>
                ${xkmT("name")}
                <input id="category-name"
                    placeholder="GitHub">
            </label>
            <label>
                ${xkmT("description")}
                <input id="category-description"
                    placeholder="${xkmT("github_domains")}">
            </label>
        </div>

        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button type="button" class="primary" id="category-save">
                ${xkmT("add_category")}
            </button>
            <button type="button" id="category-cancel">
                ${xkmT("cancel_2")}
            </button>
            <span id="category-message"
                style="font-size:13px"></span>
        </div>
    `;

    page.querySelector('.source-header').after(categoryForm);

    const categoryTitle = categoryForm.querySelector('#category-title');
    const categoryCode = categoryForm.querySelector('#category-code');
    const categoryName = categoryForm.querySelector('#category-name');
    const categoryDescription = categoryForm.querySelector('#category-description');
    const categoryMessage = categoryForm.querySelector('#category-message');
    const categorySave = categoryForm.querySelector('#category-save');
    const categoryCancel = categoryForm.querySelector('#category-cancel');

    let categoryFile = '';
    let categoryBusy = false;

    function openCategory(db) {
        if (categoryBusy) return;

        categoryFile = db.file;
        categoryTitle.textContent = xkmT("add_category_2") + db.file;

        categoryCode.value = '';
        categoryName.value = '';
        categoryDescription.value = '';
        categoryMessage.textContent = '';

        categoryForm.hidden = false;
        categoryCode.focus();
        categoryForm.scrollIntoView({block:'nearest'});
    }

    categoryCancel.onclick = () => {
        if (!categoryBusy) categoryForm.hidden = true;
    };

    categorySave.onclick = async () => {
        if (categoryBusy) return;

        const category = categoryCode.value.trim();
        const name = categoryName.value.trim() || category;

        if (!category) {
            categoryMessage.textContent = xkmT("enter_a_category_code");
            return;
        }

        categoryBusy = true;
        categorySave.disabled = true;
        categoryCancel.disabled = true;

        categoryMessage.style.color = '#e5be63';
        categoryMessage.textContent = xkmT("validating_with_xray");

        try {
            const response = await fetch('category-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify({
                    file:categoryFile,
                    category,
                    name,
                    description:categoryDescription.value.trim()
                })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(xkmApiMessage(result.message) || xkmT("could_not_add_category"));
            }

            await renderSources();

            document.dispatchEvent(
                new CustomEvent('xkm:catalog-changed')
            );

            categoryCode.value = '';
            categoryName.value = '';
            categoryDescription.value = '';

            categoryMessage.style.color = '#49d68a';
            categoryMessage.textContent =
                xkmT("category_added_routing_has_not_changed");

        } catch(e) {
            categoryMessage.style.color = '#ef6868';
            categoryMessage.textContent = e.message;
        } finally {
            categoryBusy = false;
            categorySave.disabled = false;
            categoryCancel.disabled = false;
        }
    };

    // XKM_V140_CATEGORY_SEARCH

    const codeLabel = categoryCode.parentElement;
    const searchBox = document.createElement('div');
    codeLabel.replaceWith(searchBox);
    searchBox.appendChild(codeLabel);

    codeLabel.firstChild.textContent = xkmT("search_categories");
    categoryCode.type = 'hidden';
    categoryCode.style.display = 'none';

    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = xkmT("code_or_country_name");
    codeLabel.appendChild(searchInput);

    const hideCountries = document.createElement('button');
    hideCountries.type = 'button';hideCountries.classList.add('country17');
    hideCountries.hidden = true;
    categoryCancel.before(hideCountries);

    const categoryList = document.createElement('select');
    categoryList.size = 7;
    categoryList.style.cssText =
        'width:100%;margin-top:8px;padding:8px;background:#131c27;' +
        'color:#e5e9f0;border:1px solid #3b4b5e;border-radius:5px';

    searchBox.appendChild(categoryList);

    const categoryCounter = document.createElement('div');
    categoryCounter.style.cssText =
        'font-size:13px;color:#91a9bc;margin-top:8px';

    categoryCounter.setAttribute('role', 'status');
    searchBox.appendChild(categoryCounter);

    let categoryChoices = [];
    let searchRequest = 0;
    let countriesHidden = false;

    function updateCategoryList() {
        const query = datReference.searchKey(searchInput.value);
        const visible = countriesHidden ? categoryChoices.filter(item => !item.country) : categoryChoices;
        const filtered = visible.filter(item => item.search.includes(query));
        hideCountries.textContent = xkmT(countriesHidden ? "show_geoip_countries" : "hide_geoip_countries");
        const selected = categoryCode.value;

        const fragment = document.createDocumentFragment();

        for (const {code, description} of filtered) {
            const option = document.createElement('option');
            option.value = code;
            option.textContent = description ? code + ' · ' + description : code;
            fragment.appendChild(option);
        }

        categoryList.replaceChildren(fragment);
        categoryList.value = selected;
        categoryCode.value = categoryList.value;
        categorySave.disabled = !categoryCode.value;
        categoryCounter.textContent = xkmT("found") + xkmNumber(filtered.length) +
            xkmT("of") + xkmNumber(visible.length);
    }

    hideCountries.onclick = () => {
        countriesHidden = !countriesHidden;
        updateCategoryList();
    };
    searchInput.oninput = updateCategoryList;

    categoryList.onchange = () => {
        categoryCode.value = categoryList.value;
        categoryName.value = categoryList.value;
        categoryDescription.value = '';
        categorySave.disabled = !categoryCode.value;
    };

    const originalOpenCategory = openCategory;

    openCategory = async function(db) {
        if (categoryBusy) return;

        originalOpenCategory(db);

        const request = ++searchRequest;

        searchInput.value = '';
        countriesHidden = false;
        hideCountries.hidden = db.kind !== 'ip';
        hideCountries.disabled = true;
        categoryChoices = [];
        updateCategoryList();

        categoryMessage.style.color = '#91a9bc';
        categoryMessage.textContent = xkmT("reading_database_categories");

        searchInput.focus();

        try {
            const response = await fetch(
                'category-list-v140.cgi?file=' +
                encodeURIComponent(db.file),
                {cache:'no-store'}
            );

            const result = await response.json();

            if (!response.ok)
                throw new Error(xkmApiMessage(result.message) || xkmT("read_error"));

            if (request !== searchRequest) return;

            const registered = new Set(
                db.categories.map(c => c.category.toLowerCase())
            );

            const {id} = datReference.database(db);
            categoryChoices = result.categories.filter(
                code => !registered.has(code.toLowerCase()) &&
                    /^[a-z0-9._!-]{1,128}$/i.test(code)
            ).map(code => {
                const {description, terms} = datReference.category(db.file, db.kind, code, '', id);
                return {code, description, search: datReference.searchKey(code, description, ...terms),
                    country: db.kind === 'ip' && datReference.isCountry(code)};
            });

            hideCountries.disabled = !categoryChoices.some(item => item.country);
            updateCategoryList();

            categoryMessage.textContent = categoryChoices.length
                ? '' : xkmT("no_new_categories_available");

        } catch(e) {
            if (request !== searchRequest) return;
            categoryMessage.style.color = '#ef6868';
            categoryMessage.textContent = e.message;
        }
    };

    const originalCategorySave = categorySave.onclick;

    categorySave.onclick = async () => {
        const selected = categoryCode.value;

        if (categoryBusy || !selected || !categoryChoices.some(item => item.code === selected)) return;

        searchInput.disabled = true;
        categoryList.disabled = true;
        hideCountries.disabled = true;

        try {
            await originalCategorySave();

            if (!categoryCode.value) {
                categoryChoices = categoryChoices.filter(
                    item => item.code !== selected
                );

            }
        } finally {
            searchInput.disabled = false;
            categoryList.disabled = false;
            hideCountries.disabled = !categoryChoices.some(item => item.country);
            updateCategoryList();
        }
    };

    const originalCategoryCancel = categoryCancel.onclick;

    categoryCancel.onclick = () => {
        searchRequest++;
        originalCategoryCancel();
    };

    // XKM_V140_CATEGORY_MANAGEMENT

    categoryName.placeholder = xkmT("display_name");
    categoryDescription.placeholder = xkmT("optional_description");

    let categoryRemoveBusy = false;
    const categoryRemovalResult = document.createElement('p');
    categoryRemovalResult.className = 'source-muted';
    categoryRemovalResult.setAttribute('role', 'status');
    categoryRemovalResult.hidden = true;
    page.querySelector('.table-wrap').before(categoryRemovalResult);

    async function removeCategory(category, button, cell) {
        if (loading || categoryBusy || categoryRemoveBusy || uploadBusy || sourceRemoveBusy) return;
        const owners=button.profileOwners || [];
        const payload={action:'remove', ref:category.ref};
        if (owners.length) {
            const ru=document.documentElement.lang==='ru';
            const names=owners.map(p=>ru?'«'+p.name+'»':'“'+p.name+'”').join(', ');
            const message=ru
                ? 'Категория «'+category.category+'» ('+category.ref.split(':')[1]+') будет удалена из каталога и из '+(owners.length===1?'профиля ':'профилей ')+names+'. Сами профили, действующие маршруты и файл DAT сохранятся.'
                : 'Remove '+category.category+' ('+category.ref.split(':')[1]+') from the catalog and '+(owners.length===1?'profile ':'profiles ')+names+'. The profiles, active routes and DAT file will be kept.';
            if (!await xkmDialog.confirm(message,ru?'Удалить категорию':'Remove category')) return;
            Object.assign(payload,{action:'remove-linked',owners,confirmed:true});
        } else if (!await xkmDialog.confirm(xkmT("remove_category") + category.category +
                     xkmT("from_the_routing_catalog_the_dat_file_will_be_kept"))) return;
        if (button.disabled || (button.profileOwners && button.profileOwners !== owners)) return;
        if (!button.isConnected || loading || categoryBusy || categoryRemoveBusy || uploadBusy || sourceRemoveBusy) return;

        categoryRemoveBusy = true;
        button.disabled = true;
        refresh.disabled = true;
        categoryRemovalResult.hidden = true;
        let notice = cell.querySelector('.category-remove-notice');
        if (!notice) {
            notice = document.createElement('div');
            notice.className = 'category-remove-notice source-muted';
            notice.setAttribute('role', 'status');
            cell.appendChild(notice);
        }
        notice.style.color = '';
        notice.textContent = xkmT("operation_in_progress");

        try {
            const response = await fetch('category-edit-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify(payload)
            });
            const result = await response.json();
            if (!response.ok)
                throw new Error(xkmApiMessage(result.message) || xkmT("operation_failed"));

            await renderSources();
            document.dispatchEvent(new CustomEvent('xkm:catalog-changed'));
            categoryRemovalResult.textContent = xkmApiMessage(result.message);
            categoryRemovalResult.hidden = false;
        } catch(e) {
            notice.style.color = '#ef6868';
            notice.textContent = e.message;
        } finally {
            categoryRemoveBusy = false;
            button.disabled = false;
            refresh.disabled = false;
        }
    }

    // XKM_V140_SOURCE_UPLOAD

    const uploadButton = document.createElement('button');
    uploadButton.type = 'button';
    uploadButton.className = 'primary';
    uploadButton.textContent = xkmT("add_source");

    const sourceActions = document.createElement('div');
    sourceActions.style.cssText =
        'display:flex;gap:10px;flex-wrap:wrap';

    refresh.replaceWith(sourceActions);
    sourceActions.append(uploadButton, refresh);

    const uploadForm = document.createElement('section');
    uploadForm.className = 'xkm-category-form';
    uploadForm.hidden = true;

    uploadForm.innerHTML = `
        <h3 style="margin-top:0">${xkmT("install_dat_database")}</h3>

        <div class="xkm-category-fields">
            <label>
                ${xkmT("dat_file")}
                <input type="file" id="source-upload-file" accept=".dat">
            </label>
            <label>
                ${xkmT("source_name")}
                <input id="source-upload-name"
                    placeholder="${xkmT("for_example_my_source")}" maxlength="48">
            </label>
            <label>
                ${xkmT("description")}
                <input id="source-upload-description"
                    placeholder="${xkmT("what_this_database_contains")}" maxlength="300">
            </label>
        </div>

        <p style="font-size:13px;color:#91a9bc">
            ${xkmT("geoip_or_geosite_is_detected_automatically")}
            ${xkmT("maximum_size_is_32_mb")}
            ${xkmT("routing_is_unaffected")}
        </p>

        <progress id="source-upload-progress"
            max="100" value="0" hidden
            style="width:100%;margin-bottom:12px">
        </progress>

        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <button type="button" class="primary" id="source-upload-save">
                ${xkmT("install_source")}
            </button>
            <button type="button" id="source-upload-cancel">${xkmT("close")}</button>
            <span id="source-upload-message" style="font-size:13px"></span>
        </div>
    `;

    page.querySelector('.source-header').after(uploadForm);

    const uploadFile = uploadForm.querySelector('#source-upload-file');
    const uploadName = uploadForm.querySelector('#source-upload-name');
    const uploadDescription = uploadForm.querySelector('#source-upload-description');
    const uploadSave = uploadForm.querySelector('#source-upload-save');
    const uploadCancel = uploadForm.querySelector('#source-upload-cancel');
    const uploadMessage = uploadForm.querySelector('#source-upload-message');
    const uploadProgress = uploadForm.querySelector('#source-upload-progress');

    let uploadBusy = false;

    uploadButton.onclick = () => {
        if (categoryBusy || categoryRemoveBusy || uploadBusy) return;

        searchRequest++;

        categoryForm.hidden = true;
        uploadForm.hidden = false;

        uploadForm.scrollIntoView({block:'nearest'});
    };

    uploadCancel.onclick = () => {
        if (!uploadBusy) uploadForm.hidden = true;
    };

    uploadFile.onchange = () => {
        const file = uploadFile.files[0];

        if (!file) return;

        uploadName.value = file.name.toLowerCase()
            .replace(/\.dat$/, '')
            .replace(/^geo(ip|site)_?/, '')
            .replace(/^xkm[_-]/, '')
            .replace(/[^a-z0-9_-]+/g, '_')
            .replace(/^[^a-z0-9]+/, '')
            .slice(0,48);

        uploadMessage.textContent = '';
    };

    const openAddBeforeUpload = openCategory;

    openCategory = function(db) {
        if (uploadBusy || categoryRemoveBusy) return;
        uploadForm.hidden = true;
        openAddBeforeUpload(db);
    };

    uploadSave.onclick = async () => {
        if (uploadBusy) return;

        const file = uploadFile.files[0];
        const slug = uploadName.value.trim().toLowerCase();

        uploadMessage.style.color = '#ef6868';

        if (!file || !/\.dat$/i.test(file.name)) {
            uploadMessage.textContent = xkmT("select_a_dat_file");
            return;
        }

        if (file.size === 0 || file.size > 33554432) {
            uploadMessage.textContent = xkmT("the_file_must_be_32_mb_or_smaller");
            return;
        }

        if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug)) {
            uploadMessage.textContent =
                xkmT("use_latin_letters_digits_hyphens_or_underscores");
            return;
        }

        const metadata = JSON.stringify({
            slug,
            description:uploadDescription.value.trim()
        });

        const bytes = new TextEncoder().encode(metadata);
        const encoded = btoa(String.fromCharCode(...bytes));

        uploadBusy = true;

        const controls = [
            uploadSave, uploadCancel, uploadButton,
            uploadFile, uploadName, uploadDescription
        ];

        controls.forEach(control => control.disabled = true);

        uploadProgress.hidden = false;
        uploadProgress.value = 0;
        uploadMessage.style.color = '#91a9bc';
        uploadMessage.textContent = xkmT("uploading_file");

        try {
            const result = await new Promise((resolve,reject) => {
                const xhr = new XMLHttpRequest();

                xhr.open('POST','dat-upload-v140.cgi');
                xhr.timeout = 120000;

                xhr.setRequestHeader('Content-Type','application/octet-stream');
                xhr.setRequestHeader('X-XKeen-Manager','1');
                xhr.setRequestHeader('X-XKeen-Source',encoded);

                xhr.upload.onprogress = event => {
                    if (event.lengthComputable) {
                        uploadProgress.value =
                            100 * event.loaded / event.total;
                    }
                };

                xhr.upload.onload = () => {
                    uploadProgress.removeAttribute('value');
                    uploadMessage.textContent = xkmT("validating_the_database_with_xray");
                };

                xhr.onload = () => {
                    try {
                        const data = JSON.parse(xhr.responseText);

                        if (xhr.status !== 201)
                            reject(new Error(xkmApiMessage(data.message) || xkmT("installation_failed")));
                        else
                            resolve(data);

                    } catch(e) {
                        reject(new Error(xkmT("server_response_error_http") + xhr.status));
                    }
                };

                xhr.onerror = xhr.ontimeout = () => {
                    reject(new Error(
                        xkmT("installation_could_not_be_confirmed_refresh_the_source")
                    ));
                };

                xhr.send(file);
            });

            await renderSources();

            uploadMessage.style.color = '#49d68a';
            uploadMessage.textContent =
                xkmT("source_installed") + result.file +
                xkmT("categories_2") + xkmNumber(result.categoryCount);

            uploadFile.value = '';
            uploadName.value = '';
            uploadDescription.value = '';

        } catch(e) {
            uploadMessage.style.color = '#ef6868';
            uploadMessage.textContent = e.message;
        } finally {
            uploadBusy = false;
            uploadProgress.hidden = true;
            controls.forEach(control => control.disabled = false);
        }
    };

    // XKM_V140_SOURCE_REMOVAL

    const sourceNotice = document.createElement('div');

    sourceNotice.style.cssText =
        'padding:12px 16px;margin-bottom:16px;' +
        'background:#181f2a;border:1px solid #354354;' +
        'border-radius:8px;font-size:14px';

    sourceNotice.setAttribute('role','status');
    sourceNotice.hidden = true;

    page.querySelector('.source-header').after(sourceNotice);

    let sourceRemoveBusy = false;

    async function removeSource(db, button) {
        if(button.disabled)return;
        if(db.categories.length || db.aliases.length){
            const warning=label17('Удалить можно только базу без активных категорий в маршрутизации. Сначала отключите категории в правилах и сохранённых профилях, примените настройки и уберите категории из источника.',
            'Only sources with no active routing categories can be deleted. Disable them in rules and saved profiles, apply changes, then remove the categories from this source.');
            const alias=db.aliases.length?label17(' У базы есть псевдонимы.',' This database has aliases.'):'';
            await xkmDialog.alert(db.file+' — '+warning+alias);
            return;
        }
        if (sourceRemoveBusy || uploadBusy ||
            categoryBusy || categoryRemoveBusy) return;

        if (!await xkmDialog.confirm(
            xkmT("delete_dat_database") + db.file +
            xkmT("from_the_router_this_will_remove_the_source_file")
        )) return;
        if (!button.isConnected || sourceRemoveBusy || uploadBusy || categoryBusy || categoryRemoveBusy) return;

        sourceRemoveBusy = true;
        button.disabled = true;

        sourceNotice.hidden = false;
        sourceNotice.style.color = '#91a9bc';
        sourceNotice.textContent = xkmT("checking_dependencies");

        try {
            const response = await fetch('dat-remove-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify({file:db.file})
            });

            const result = await response.json();

            if (!response.ok)
                throw new Error(xkmApiMessage(result.message) || xkmT("deletion_failed"));

            if (categoryFile === db.file) {
                searchRequest++;
                categoryForm.hidden = true;
            }

            await renderSources();

            sourceNotice.style.color = '#49d68a';
            sourceNotice.textContent = xkmT("source_removed") + db.file;

        } catch(e) {
            sourceNotice.style.color = '#ef6868';
            sourceNotice.textContent = e.message;
        } finally {
            sourceRemoveBusy = false;
            button.disabled = false;
        }
    }

    // XKM_V140_REPOSITORY_UI

    const uploadHeading = uploadForm.querySelector('h3');
    uploadHeading.textContent = xkmT("add_source_2");

    const methods = document.createElement('div');
    methods.style.cssText =
        'display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap';

    const localPanel = document.createElement('div');
    const repositoryPanel = document.createElement('div');

    for (const child of Array.from(uploadForm.children)) {
        if (child !== uploadHeading)
            localPanel.appendChild(child);
    }

    uploadForm.append(methods, localPanel, repositoryPanel);

    const localMethod = document.createElement('button');
    localMethod.type = 'button';
    localMethod.textContent = xkmT("from_file");

    const repositoryMethod = document.createElement('button');
    repositoryMethod.type = 'button';
    repositoryMethod.textContent = xkmT("from_repository");

    methods.append(localMethod, repositoryMethod);

    repositoryPanel.hidden = true;

    const repositoryList = document.createElement('div');

    const repositoryMessage = document.createElement('div');
    repositoryMessage.style.cssText =
        'font-size:13px;margin:12px 0';
    repositoryMessage.setAttribute('role','status');

    const repositoryProgress = document.createElement('progress');
    repositoryProgress.hidden = true;
    repositoryProgress.style.cssText =
        'width:100%;margin-bottom:12px';

    const repositoryActions = document.createElement('div');
    repositoryActions.style.cssText =
        'display:flex;gap:10px;flex-wrap:wrap';

    const repositoryRefresh = document.createElement('button');
    repositoryRefresh.type = 'button';
    repositoryRefresh.textContent = xkmT("refresh_list_2");

    const repositoryClose = document.createElement('button');
    repositoryClose.type = 'button';
    repositoryClose.textContent = xkmT("close");

    repositoryActions.append(repositoryRefresh, repositoryClose);

    repositoryPanel.append(
        repositoryList,
        repositoryMessage,
        repositoryProgress,
        repositoryActions
    );

    let repositoryLoading = false;
    let uploadMethod = 'local';

    async function renderRepositories() {
        if (repositoryLoading) return;

        repositoryLoading = true;
        repositoryRefresh.disabled = true;

        repositoryList.textContent = xkmT("loading_catalog");

        try {
            const response = await fetch('dat-repository-v140.cgi', {
                cache:'no-store'
            });

            const data = await response.json().catch(() => {
                throw new Error(xkmT("invalid_api_response") + ' (HTTP ' + response.status + ')');
            });

            if (!response.ok)
                throw new Error(xkmApiMessage(data.message) || xkmT("catalog_error"));

            if (!Array.isArray(data.repositories))
                throw new Error(xkmT("invalid_api_response"));

            repositoryList.replaceChildren();

            for (const entry of data.repositories) {
                const row = document.createElement('div');

                row.style.cssText =
                    'display:flex;align-items:center;' +
                    'justify-content:space-between;gap:16px;' +
                    'padding:14px 16px;margin-bottom:8px;' +
                    'border:1px solid #354354;border-radius:6px;' +
                    'background:#141c25;flex-wrap:wrap';

                const details = document.createElement('div');
                details.style.flex = '1 1 240px';

                const title = document.createElement('strong');
                title.textContent = entry.name;
                title.style.color = '#8bc5ef';

                const description = document.createElement('div');
                description.textContent = xkmApiMessage(entry.description);
                description.style.cssText =
                    'color:#91a9bc;font-size:13px;margin-top:5px';

                details.append(title, description);
                const size = document.createElement('div');
                size.className = 'source-download-size';
                const tooLarge = Number.isFinite(entry.downloadSize) && entry.downloadSize > data.maxDownloadSize;
                size.textContent = Number.isFinite(entry.downloadSize)
                    ? xkmT("source_download_size") + sizeText(entry.downloadSize)
                    : xkmT("source_size_unavailable");
                if (tooLarge) {
                    size.textContent += ' · ' + xkmT("source_download_limit") + sizeText(data.maxDownloadSize);
                    size.style.color = '#ff4545';
                }
                details.appendChild(size);
                const link = datReference.repositoryLink(entry.id);
                if (link) {
                    link.classList.add('source-repository');
                    details.appendChild(link);
                }

                const action = document.createElement('button');
                action.type = 'button';

                if (entry.installed) {
                    action.textContent = xkmT("installed");
                    action.style.color = '#49d68a';
                    action.disabled = true;

                } else if (entry.exists) {
                    action.textContent = xkmT("name_already_in_use");
                    action.disabled = true;

                } else {
                    action.textContent = xkmT("install");
                    action.className = 'primary';
                    action.disabled = uploadBusy || tooLarge;
                    action.onclick = () => installRepository(entry);
                }

                row.append(details, action);
                repositoryList.appendChild(row);
            }

        } catch(e) {
            repositoryList.textContent = xkmT("error") + e.message;

        } finally {
            repositoryLoading = false;
            repositoryRefresh.disabled = uploadBusy;
        }
    }

    function selectUploadMethod(method) {
        if (uploadBusy) return;

        uploadMethod = method;

        localPanel.hidden = method !== 'local';
        repositoryPanel.hidden = method !== 'repository';

        localMethod.classList.toggle('primary', method === 'local');
        repositoryMethod.classList.toggle('primary', method === 'repository');

        localMethod.setAttribute('aria-pressed', method === 'local');
        repositoryMethod.setAttribute('aria-pressed', method === 'repository');

        if (method === 'repository')
            renderRepositories();
    }

    async function installRepository(entry) {
        if (uploadBusy || sourceRemoveBusy ||
            categoryBusy || categoryRemoveBusy) return;

        uploadBusy = true;

        const controls = [
            localMethod,
            repositoryMethod,
            repositoryRefresh,
            repositoryClose,
            uploadButton
        ];

        controls.forEach(button => button.disabled = true);

        repositoryList.querySelectorAll('button').forEach(button => {
            button.disabled = true;
        });

        repositoryProgress.hidden = false;
        repositoryMessage.style.color = '#91a9bc';
        repositoryMessage.textContent =
            xkmT("downloading_and_validating") + entry.name +
            xkmT("this_may_take_a_few_minutes");

        try {
            const response = await fetch('dat-repository-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify({id:entry.id})
            });

            const result = await response.json();

            if (response.status !== 201)
                throw new Error(xkmApiMessage(result.message) || xkmT("installation_failed"));

            await renderSources();

            repositoryMessage.style.color = '#49d68a';
            repositoryMessage.textContent =
                xkmT("source_installed") + result.file +
                xkmT("categories_2") + xkmNumber(result.categoryCount);

        } catch(e) {
            repositoryMessage.style.color = '#ef6868';
            repositoryMessage.textContent =
                xkmT("installation_was_not_confirmed") + e.message +
                xkmT("the_source_list_will_refresh");

            await renderSources();

        } finally {
            uploadBusy = false;
            repositoryProgress.hidden = true;

            controls.forEach(button => button.disabled = false);

            await renderRepositories();
        }
    }

    localMethod.onclick = () => selectUploadMethod('local');

    repositoryMethod.onclick = () => {
        repositoryMessage.textContent = '';
        selectUploadMethod('repository');
    };

    repositoryRefresh.onclick = renderRepositories;

    repositoryClose.onclick = () => {
        if (!uploadBusy) uploadForm.hidden = true;
    };

    const openUploadBeforeRepositories = uploadButton.onclick;

    uploadButton.onclick = () => {
        if (uploadBusy || sourceRemoveBusy) return;

        openUploadBeforeRepositories();

        if (!uploadForm.hidden) {
            sourceNotice.hidden = true;
            selectUploadMethod(uploadMethod);
        }
    };

    selectUploadMethod('local');

    // XKM_V140_URL_UI

    const urlMethod = document.createElement('button');
    urlMethod.type = 'button';
    urlMethod.textContent = xkmT("by_url");

    methods.appendChild(urlMethod);

    const urlPanel = document.createElement('div');
    urlPanel.hidden = true;

    urlPanel.innerHTML = `
        <label style="display:block;color:#91a9bc;font-size:13px">
            ${xkmT("dat_file_url")}
            <input id="source-url-address" type="url"
                maxlength="2048"
                placeholder="https://example.org/geosite.dat"
                style="display:block;width:100%;margin-top:6px">
        </label>

        <div class="xkm-category-fields">
            <label>
                ${xkmT("source_name")}
                <input id="source-url-name" maxlength="48"
                    placeholder="${xkmT("for_example_my_source")}">
            </label>
            <label>
                ${xkmT("description")}
                <input id="source-url-description" maxlength="300"
                    placeholder="${xkmT("what_this_database_contains")}">
            </label>
            <label>
                ${xkmT("sha256_optional")}
                <input id="source-url-sha256" maxlength="64"
                    placeholder="${xkmT("file_checksum")}">
            </label>
        </div>

        <p style="font-size:13px;color:#91a9bc">
            ${xkmT("public_https_urls_maximum_size_is_32_mb")}
            ${xkmT("geoip_or_geosite_is_detected_automatically")}
            ${xkmT("the_url_is_stored_in_metadata_avoid_links")}
            ${xkmT("containing_personal_tokens_or_passwords")}
            ${xkmT("routing_is_unaffected")}
        </p>

        <progress id="source-url-progress" hidden
            style="width:100%;margin-bottom:12px"></progress>

        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button type="button" class="primary" id="source-url-save">
                ${xkmT("install_source")}
            </button>
            <button type="button" id="source-url-close">${xkmT("close")}</button>
            <span id="source-url-message" style="font-size:13px"
                role="status"></span>
        </div>
    `;

    uploadForm.appendChild(urlPanel);

    const urlAddress = urlPanel.querySelector('#source-url-address');
    const urlName = urlPanel.querySelector('#source-url-name');
    const urlDescription = urlPanel.querySelector('#source-url-description');
    const urlSha256 = urlPanel.querySelector('#source-url-sha256');
    const urlSave = urlPanel.querySelector('#source-url-save');
    const urlClose = urlPanel.querySelector('#source-url-close');
    const urlMessage = urlPanel.querySelector('#source-url-message');
    const urlProgress = urlPanel.querySelector('#source-url-progress');

    const selectBeforeUrl = selectUploadMethod;

    selectUploadMethod = function(method) {
        if (uploadBusy) return;

        selectBeforeUrl(method);

        urlPanel.hidden = method !== 'url';
        urlMethod.classList.toggle('primary', method === 'url');
        urlMethod.setAttribute('aria-pressed', method === 'url');
    };

    urlMethod.onclick = () => selectUploadMethod('url');

    urlClose.onclick = () => {
        if (!uploadBusy) uploadForm.hidden = true;
    };

    urlAddress.onchange = () => {
        urlMessage.textContent = '';

        if (urlName.value.trim()) return;

        try {
            const parsed = new URL(urlAddress.value.trim());

            let filename = parsed.pathname.split('/').pop() || '';

            filename = decodeURIComponent(filename);

            urlName.value = filename.toLowerCase()
                .replace(/\.dat$/, '')
                .replace(/^geo(ip|site)_?/, '')
                .replace(/^xkm[_-]/, '')
                .replace(/[^a-z0-9_-]+/g, '_')
                .replace(/^[^a-z0-9]+/, '')
                .slice(0,48);

        } catch(e) {}
    };

    urlSave.onclick = async () => {
        if (uploadBusy || sourceRemoveBusy ||
            categoryBusy || categoryRemoveBusy) return;

        urlMessage.style.color = '#ef6868';

        let parsed;

        try {
            parsed = new URL(urlAddress.value.trim());

            if (parsed.protocol !== 'https:' ||
                parsed.username || parsed.password ||
                parsed.port || parsed.hash)
                throw new Error();

        } catch(e) {
            urlMessage.textContent = xkmT("enter_a_valid_https_url");
            return;
        }

        const slug = urlName.value.trim().toLowerCase();
        const sha256 = urlSha256.value.trim().toLowerCase();

        if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug)) {
            urlMessage.textContent =
                xkmT("enter_a_name_using_latin_letters_digits_hyphens_or_unde");
            return;
        }

        if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
            urlMessage.textContent = xkmT("invalid_sha256_checksum");
            return;
        }

        uploadBusy = true;

        const controls = [
            urlAddress, urlName, urlDescription, urlSha256,
            urlSave, urlClose, localMethod, repositoryMethod,
            urlMethod, uploadButton
        ];

        controls.forEach(control => control.disabled = true);

        urlProgress.hidden = false;
        urlMessage.style.color = '#91a9bc';
        urlMessage.textContent =
            xkmT("downloading_and_validating_the_database_this_may_take_a");

        try {
            const response = await fetch('dat-url-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify({
                    url:parsed.href,
                    slug,
                    description:urlDescription.value.trim(),
                    sha256
                })
            });

            const result = await response.json();

            if (response.status !== 201)
                throw new Error(xkmApiMessage(result.message) || xkmT("installation_failed"));

            await renderSources();

            urlMessage.style.color = '#49d68a';
            urlMessage.textContent =
                xkmT("source_installed") + result.file +
                xkmT("categories_2") + xkmNumber(result.categoryCount);

            urlAddress.value = '';
            urlName.value = '';
            urlDescription.value = '';
            urlSha256.value = '';

        } catch(e) {
            urlMessage.style.color = '#ef6868';
            urlMessage.textContent =
                xkmT("installation_was_not_confirmed") + e.message;

            await renderSources();

        } finally {
            uploadBusy = false;
            urlProgress.hidden = true;

            controls.forEach(control => control.disabled = false);
        }
    };

    selectUploadMethod('local');

    // XKM_V140_UPDATE_UI

    const updatePanel = document.createElement('section');
    updatePanel.className = 'xkm-category-form';
    updatePanel.hidden = true;

    updatePanel.innerHTML = `
        <h3 id="source-update-title" style="margin-top:0"></h3>
        <div id="source-update-state"
            style="color:#91a9bc;font-size:13px;margin-bottom:12px"></div>

        <label id="source-update-sha-label"
            style="display:block;color:#91a9bc;font-size:13px;margin-bottom:12px">
            ${xkmT("new_version_sha256_if_needed")}
            <input id="source-update-sha" maxlength="64"
                style="display:block;margin-top:6px;max-width:640px"
                placeholder="${xkmT("checksum")}">
        </label>

        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button type="button" class="primary" id="source-update-save">
                ${xkmT("update_database")}
            </button>
            <button type="button" id="source-update-close">${xkmT("close")}</button>
            <span id="source-update-message" role="status"
                style="font-size:13px"></span>
        </div>

        <h3 style="margin:22px 0 12px">${xkmT("backup_versions")}</h3>

        <div id="source-update-backups"></div>
    `;

    page.querySelector('.source-header').after(updatePanel);

    const updateTitle = updatePanel.querySelector('#source-update-title');
    const updateState = updatePanel.querySelector('#source-update-state');
    const updateShaLabel = updatePanel.querySelector('#source-update-sha-label');
    const updateSha = updatePanel.querySelector('#source-update-sha');
    const updateSave = updatePanel.querySelector('#source-update-save');
    const updateClose = updatePanel.querySelector('#source-update-close');
    const updateMessage = updatePanel.querySelector('#source-update-message');
    const updateBackups = updatePanel.querySelector('#source-update-backups');

    let updateFile = '';

    async function loadUpdateState() {
        updateSave.disabled = true;
        updateBackups.textContent = xkmT("loading");

        const response = await fetch(
            'dat-update-v140.cgi?file=' + encodeURIComponent(updateFile),
            {cache:'no-store'}
        );

        const data = await response.json();

        if (!response.ok)
            throw new Error(xkmApiMessage(data.message) || xkmT("could_not_load_versions"));

        updateShaLabel.hidden = data.source !== 'url';

        updateState.textContent = data.canUpdate
            ? xkmT("an_update_is_available_routing_will_remain_unchanged")
            : xkmT("update_unavailable_because_the_active_xray_configuratio");

        updateSave.disabled = !data.canUpdate;

        updateBackups.replaceChildren();

        if (!data.backups.length) {
            updateBackups.textContent = xkmT("no_backup_versions_yet");
            return;
        }

        for (const backup of data.backups) {
            const row = document.createElement('div');

            row.style.cssText =
                'display:flex;align-items:center;justify-content:space-between;' +
                'gap:12px;padding:12px;margin-bottom:8px;' +
                'border:1px solid #354354;border-radius:6px;flex-wrap:wrap';

            const info = document.createElement('span');

            const date = new Date(backup.date * 1000)
                .toLocaleString(xkmLocale());

            info.textContent =
                date + ' · ' + sizeText(backup.size) +
                xkmT("categories_2") + xkmNumber(backup.categoryCount);

            info.title = 'SHA256: ' + backup.sha256;

            const restore = document.createElement('button');
            restore.type = 'button';

            if (backup.sha256 === data.sha256) {
                restore.textContent = xkmT("current_version");
                restore.disabled = true;

            } else {
                restore.textContent = xkmT("restore");
                restore.disabled = !data.canUpdate;

                restore.onclick = async () => {
                    if (uploadBusy) return;

                    if (await xkmDialog.confirm(xkmT("restore_version_from") + date + '?') &&
                        !uploadBusy && restore.isConnected)
                        performSourceUpdate('restore', backup.version);
                };
            }

            row.append(info, restore);
            updateBackups.appendChild(row);
        }
    }

    async function openSourceUpdate(db) {
        if (uploadBusy || sourceRemoveBusy ||
            categoryBusy || categoryRemoveBusy) return;

        searchRequest++;

        uploadForm.hidden = true;
        categoryForm.hidden = true;
        sourceNotice.hidden = true;

        updateFile = db.file;
        updateTitle.textContent = xkmT("manage_versions") + db.file;
        updateState.textContent = '';
        updateMessage.textContent = '';
        updateSha.value = '';

        updatePanel.hidden = false;
        uploadBusy = true;
        updateClose.disabled = true;

        updatePanel.scrollIntoView({block:'nearest'});

        try {
            await loadUpdateState();

        } catch(e) {
            updateState.textContent = e.message;
            updateBackups.textContent = '';

        } finally {
            uploadBusy = false;
            updateClose.disabled = false;
        }
    }

    async function performSourceUpdate(action, version = '') {
        if (uploadBusy || sourceRemoveBusy ||
            categoryBusy || categoryRemoveBusy) return;

        const sha256 = action === 'update'
            ? updateSha.value.trim().toLowerCase()
            : '';

        if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
            updateMessage.style.color = '#ef6868';
            updateMessage.textContent = xkmT("invalid_sha256");
            return;
        }

        uploadBusy = true;

        updateSave.disabled = true;
        updateClose.disabled = true;
        updateSha.disabled = true;

        updateBackups.querySelectorAll('button').forEach(button => {
            button.disabled = true;
        });

        updateMessage.style.color = '#91a9bc';
        updateMessage.textContent = action === 'restore'
            ? xkmT("validating_and_restoring")
            : xkmT("downloading_and_validating_the_new_version");

        try {
            const response = await fetch('dat-update-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify({
                    file:updateFile,
                    action,
                    version,
                    sha256
                })
            });

            const data = await response.json();

            if (!response.ok)
                throw new Error(xkmApiMessage(data.message) || xkmT("operation_failed"));

            updateMessage.style.color = '#49d68a';

            updateMessage.textContent = data.status === 'unchanged'
                ? xkmT("the_database_is_up_to_date")
                : data.status === 'restored'
                    ? xkmT("previous_version_restored")
                    : xkmT("database_updated_the_previous_version_was_kept");

            updateSha.value = '';

            await renderSources();

        } catch(e) {
            updateMessage.style.color = '#ef6868';
            updateMessage.textContent = e.message;

        } finally {
            try {
                await loadUpdateState();
            } catch(e) {
                updateState.textContent = e.message;
                updateBackups.textContent = '';
            }

            uploadBusy = false;
            updateClose.disabled = false;
            updateSha.disabled = false;
        }
    }

    updateSave.onclick = () => performSourceUpdate('update');

    updateClose.onclick = () => {
        if (!uploadBusy) updatePanel.hidden = true;
    };

    const uploadBeforeUpdate = uploadButton.onclick;

    uploadButton.onclick = () => {
        if (uploadBusy) return;
        updatePanel.hidden = true;
        uploadBeforeUpdate();
    };

    const categoryBeforeUpdate = openCategory;

    openCategory = function(db) {
        if (uploadBusy) return;
        updatePanel.hidden = true;
        categoryBeforeUpdate(db);
    };

    // XKM_V140_USER_LISTS

    (() => {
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
            return /^\d{1,3}$/.test(parts[1]) &&
                Number(parts[1]) > 0 &&
                Number(parts[1]) <= (v6 ? 128 : 32);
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


        const section = document.createElement('section');
        section.style.marginTop = '26px';

        section.innerHTML = `
            <div style="display:flex;align-items:center;
                justify-content:space-between;margin-bottom:16px">
                <h3 style="margin:0">${xkmT("custom_lists")}</h3>
                <button type="button" class="primary" id="ul-add">
                    ${xkmT("add_list")}
                </button>
            </div>

            <div class="xkm-category-form" id="ul-form" hidden>
                <h3 id="ul-title" style="margin-top:0"></h3>

                <div class="xkm-category-fields">
                    <label>
                        ${xkmT("name")}
                        <input id="ul-name" maxlength="80"
                            placeholder="${xkmT("my_services")}">
                    </label>

                    <label>
                        ${xkmT("list_type")}
                        <select id="ul-kind"
                            style="display:block;width:100%;margin-top:6px">
                            <option value="domain">${xkmT("domains")}</option>
                            <option value="ip">IP / CIDR</option>
                        </select>
                    </label>

                    <label>
                        ${xkmT("description")}
                        <input id="ul-description" maxlength="300"
                            placeholder="${xkmT("optional")}">
                    </label>
                </div>

                <div style="display:flex;justify-content:space-between;
                    align-items:center;margin-bottom:8px">
                    <span style="color:#91a9bc;font-size:13px">
                        ${xkmT("entries_one_per_line")}
                    </span>
                    <button type="button" id="ul-import">${xkmT("import")}</button>
                </div>

                <input type="file" id="ul-file" hidden>

                <textarea id="ul-entries" rows="8"
                    style="width:100%;resize:vertical;padding:12px;
                    background:#111821;border:1px solid #354354;
                    border-radius:6px;color:inherit;font-family:monospace">
                </textarea>

                <div id="ul-count"
                    style="color:#91a9bc;font-size:13px;margin:10px 0"></div>

                <button type="button" class="primary" id="ul-save">
                    ${xkmT("save")}
                </button>
                <button type="button" id="ul-cancel">${xkmT("cancel_2")}</button>
            </div>

            <div id="ul-notice" role="status"
                style="font-size:13px;margin:12px 0"></div>

            <div id="ul-rows"></div>
        `;

        page.appendChild(section);

        const $ = id => section.querySelector('#' + id);

        const add = $('ul-add');
        const form = $('ul-form');
        const title = $('ul-title');
        const name = $('ul-name');
        const kind = $('ul-kind');
        const description = $('ul-description');
        const entries = $('ul-entries');
        const fileInput = $('ul-file');
        const importButton = $('ul-import');
        const save = $('ul-save');
        const cancel = $('ul-cancel');
        const notice = $('ul-notice');
        const rows = $('ul-rows');
        const count = $('ul-count');

        let id = '';
        let busy = false;

        function tell(text, error = false) {
            notice.textContent = text;
            notice.style.color = error ? '#ef6868' : '#49d68a';
        }

        function values() {
            return [...new Set(entries.value.split(/\r?\n/)
                .map(value => value.trim().toLowerCase())
                .filter(Boolean))];
        }

        let savedList;
        function draftList() {
            return {name:name.value.trim(), description:description.value.trim(), kind:kind.value, entries:values()};
        }
        function updateSave() {
            save.disabled = busy || JSON.stringify(draftList()) === savedList;
        }
        name.oninput = description.oninput = updateSave;
        function updateCount() {
            updateSave();
            count.textContent = xkmT("unique_entries") +
                xkmNumber(values().length) + xkmT("of_200");

            fileInput.accept = kind.value === 'ip' ? '.bat,.txt' : '.txt';

            entries.placeholder = kind.value === 'ip'
                ? '203.0.113.0/24\n2001:db8::/32'
                : 'example.org\nexample.net';
        }

        function edit(item = null) {
            if (busy) return;

            id = item ? item.id : '';

            title.textContent = item
                ? xkmT("edit_list")
                : xkmT("new_custom_list");

            name.value = item ? item.name : '';
            kind.value = item ? item.kind : 'domain';
            description.value = item ? item.description : '';
            entries.value = item ? item.entries.join('\n') : '';

            savedList = JSON.stringify(draftList());
            tell('');
            updateCount();

            form.hidden = false;
            name.focus();
        }

        async function api(payload) {
            const response = await fetch('user-lists-v140.cgi',
                payload ? {
                    method:'POST',
                    headers:{
                        'Content-Type':'application/json',
                        'X-XKeen-Manager':'1'
                    },
                    body:JSON.stringify(payload)
                } : {cache:'no-store'});

            const data = await response.json();

            if (!response.ok)
                throw new Error(xkmApiMessage(data.message) || xkmT("operation_failed"));

            return data;
        }

        async function render() {
            try {
                const data = await api();

                rows.replaceChildren();

                for (const item of data.lists) {
                    const row = document.createElement('div');

                    row.style.cssText =
                        'display:flex;align-items:center;' +
                        'justify-content:space-between;gap:12px;' +
                        'padding:14px 16px;margin-bottom:8px;' +
                        'border:1px solid #354354;border-radius:6px;' +
                        'background:#181f2a;flex-wrap:wrap';

                    const details = document.createElement('div');
                    details.style.flex = '1 1 240px';

                    const heading = document.createElement('strong');
                    heading.textContent = item.name;

                    const summary = document.createElement('div');
                    summary.style.cssText =
                        'font-size:13px;color:#91a9bc;margin-top:5px';

                    summary.textContent =
                        (item.kind === 'ip' ? 'IP / CIDR' : xkmT("domains")) +
                        xkmT("entries") + xkmNumber(item.entries.length) +
                        (item.description ? ' · ' + item.description : '');

                    details.append(heading, summary);

                    const actions = document.createElement('div');
                    actions.style.cssText = 'display:flex;gap:8px';

                    const editButton = document.createElement('button');
                    editButton.type = 'button';
                    editButton.textContent = xkmT("edit");
                    editButton.onclick = () => edit(item);

                    const remove = document.createElement('button');
                    remove.type = 'button';
                    remove.textContent = xkmT("delete");
                    remove.style.color = '#ef6868';

                    remove.onclick = async () => {
                        if (busy || !await xkmDialog.confirm(xkmT("delete_list") +
                            item.name + xkmT("saved_profiles_will_remain_unchanged")))
                            return;
                        if (busy || !remove.isConnected) return;

                        busy = true;

                        try {
                            await api({action:'delete',id:item.id});

                            if (id === item.id) form.hidden = true;

                            await render();
                            tell(xkmT("list_deleted"));

                        } catch(e) {
                            tell(e.message, true);
                        } finally {
                            busy = false;
                        }
                    };

                    actions.append(editButton, remove);
                    row.append(details, actions);
                    rows.appendChild(row);
                }

                if (!data.lists.length)
                    rows.textContent = xkmT("no_custom_lists_yet");

            } catch(e) {
                tell(e.message, true);
            }
        }

        add.onclick = () => edit();
        cancel.onclick = () => {
            if (!busy) form.hidden = true;
        };

        kind.onchange = updateCount;
        entries.oninput = updateCount;

        importButton.onclick = () => {
            if (!busy) fileInput.click();
        };

        fileInput.onchange = async () => {
            const file = fileInput.files[0];
            fileInput.value = '';

            if (!file || busy) return;

            const isIP = kind.value === 'ip';
            const isBat = /\.bat$/i.test(file.name);

            try {
                if (file.size > 2 * 1024 * 1024)
                    throw new Error(xkmT("file_exceeds_2_mb"));

                if (isBat && !isIP)
                    throw new Error(xkmT("bat_files_contain_ip_routes"));

                const bytes = new Uint8Array(await file.arrayBuffer());

                const encoding =
                    bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' :
                    bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' :
                    'utf-8';

                const raw = new TextDecoder(encoding).decode(bytes);

                const current = new Set(values());
                const imported = new Set();

                let skipped = 0;

                for (let line of raw.split(/\r?\n/)) {
                    line = line.trim().toLowerCase();

                    if (!line || /^(#|;|::|rem\b|@?echo\b)/i.test(line))
                        continue;

                    const value = isBat ? batRoute(line) : line;

                    if (value && (isIP ? validIP(value) : validDomain(value)))
                        imported.add(value);
                    else
                        skipped++;
                }

                const before = current.size;

                imported.forEach(value => current.add(value));

                if (current.size > 200)
                    throw new Error(xkmT("the_200_entry_limit_was_exceeded_2"));

                entries.value = [...current].join('\n');

                updateCount();

                tell(xkmT("added") + xkmNumber(current.size - before) +
                    xkmT("skipped_lines_2") + xkmNumber(skipped));

            } catch(e) {
                tell(e.message, true);
            }
        };

        save.onclick = async () => {
            if (busy) return;

            const list = values();
            const isIP = kind.value === 'ip';

            if (!name.value.trim() || !list.length || list.length > 200) {
                tell(xkmT("enter_a_name_and_1_to_200_entries"), true);
                return;
            }

            const invalid = list.find(value =>
                !(isIP ? validIP(value) : validDomain(value)));

            if (invalid) {
                tell(xkmT("invalid_entry") + invalid, true);
                return;
            }

            busy = true;
            save.disabled = true;

            try {
                await api({
                    action:'save',
                    id,
                    ...draftList()
                });

                form.hidden = true;

                await render();

                tell(xkmT("list_saved_routing_has_not_changed"));

            } catch(e) {
                tell(e.message, true);

            } finally {
                busy = false;
                updateSave();
            }
        };

        render();
    })();

    refresh.onclick = renderSources;

    document.addEventListener('xkm:tab', e => {
        if (e.detail === 'sources') renderSources();
        else pendingSource = null;
    });
})();
