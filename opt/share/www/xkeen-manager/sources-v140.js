(() => {
    const page = document.getElementById('xkm-sources');
    if (!page) return;
    const categoryStatus = window.xkmCategoryStatus;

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
            display:inline-block;
            margin:2px 4px 2px 0;
            padding:3px 8px;
            background:#181f2a;
            border:1px solid #53677d;
            border-radius:5px;
            font-size:12px;
            color:#e5edf5;
        }
    `;

    document.head.appendChild(style);

    page.innerHTML = `
        <div class="source-header">
            <div>
                <h2>Источники</h2>
                <div class="source-muted" id="source-summary">
                    Загрузка...
                </div>
            </div>

            <button type="button" id="source-refresh">
                ⟳ Обновить список
            </button>
        </div>

        <h3>Установленные базы и списки</h3>

        <div class="table-wrap">
            <table aria-describedby="sources-category-legend">
                <thead>
                    <tr>
                        <th>Источник</th>
                        <th>Тип</th>
                        <th>Описание</th>
                        <th>Категории в маршрутизации</th>
                        <th>Размер</th>
                        <th>Дата файла</th>
                        <th>Действия</th>
                    </tr>
                </thead>
                <tbody id="source-rows"></tbody>
            </table>
        </div>

        <div class="source-muted" style="margin-top:15px">
            Показаны категории, зарегистрированные в конфигурации.
        </div>
    `;

    const sourceLegend = categoryStatus.legend();
    sourceLegend.id = 'sources-category-legend';
    page.querySelector('.table-wrap').before(sourceLegend);

    const rows = page.querySelector('#source-rows');
    const summary = page.querySelector('#source-summary');
    const refresh = page.querySelector('#source-refresh');

    let loading = false;

    function cell(row, text) {
        const td = document.createElement('td');
        td.textContent = text;
        row.appendChild(td);
        return td;
    }

    function sizeText(n) {
        if (typeof n !== 'number') return '—';

        if (n >= 1048576) {
            return (n / 1048576).toFixed(2) + ' МБ';
        }

        if (n >= 1024) {
            return (n / 1024).toFixed(1) + ' КБ';
        }

        return n + ' Б';
    }

    async function renderSources() {
        if (loading) return;

        loading = true;
        refresh.disabled = true;
        summary.textContent = 'Загрузка...';

        try {
            const response = await fetch('sources-v140.cgi', {
                cache:'no-store'
            });

            if (!response.ok) {
                throw new Error('HTTP ' + response.status);
            }

            const data = await response.json();
            const editableCatalog = new Map();
            let liveActions;

            try {
                const catalogResponse = await fetch(
                    'routing-v140.cgi', {cache:'no-store'}
                );

                if (catalogResponse.ok) {
                    const catalogData = await catalogResponse.json();

                    liveActions = categoryStatus.active(catalogData);
                    for (const entry of (catalogData.catalog || [])) {
                        editableCatalog.set(entry.ref, entry);
                    }
                }
            } catch(e) {
                console.warn('Category catalog unavailable', e);
            }

            if (!Array.isArray(data.installed)) {
                throw new Error('Некорректный ответ API');
            }

            rows.replaceChildren();

            let categories = 0;
            let system = 0;

            for (const db of data.installed) {
                const row = document.createElement('tr');

                const name = cell(row, db.file);
                const origin = document.createElement('div');
                origin.className = 'source-muted';
                origin.textContent = db.metadata ? 'Добавлена менеджером' : 'Без метаданных менеджера';
                name.appendChild(origin);
                if (db.aliases.length) {
                    const aliases = document.createElement('div');

                    aliases.className = 'source-muted';
                    aliases.textContent =
                        'Псевдоним: ' + db.aliases.join(', ');

                    name.appendChild(aliases);
                }

                cell(row,
                    db.kind === 'domain' ? 'GeoSite' :
                    db.kind === 'ip' ? 'GeoIP' : 'DAT'
                );

                const reference = datReference.database(db);
                const details = cell(row, reference.description);
                const link = datReference.repositoryLink(reference.id,
                    db.metadata ? 'Официальный репозиторий' : 'Репозиторий по справочнику');
                if (link) {
                    const repository = document.createElement('div');
                    repository.appendChild(link);
                    details.appendChild(repository);
                }

                const categoryCell = cell(row, db.categories.length ? 'Зарегистрировано: ' + db.categories.length : '');
                if (db.categories.length) categoryCell.appendChild(document.createElement('br'));

                for (const category of db.categories) {
                    const metadata = editableCatalog.get(category.ref);
                    const item = document.createElement(metadata ? "button" : "span");

                    item.className = 'category-item';
                    item.textContent = category.category;
                    const description = datReference.category(db.file, db.kind, category.category,
                        metadata?.description, reference.id).description;
                    item.title = [category.ref, metadata?.name, description].filter(Boolean).join(' · ');
                    if (metadata) {
                        item.type = 'button';
                        item.textContent = category.category + ' ✎';
                        item.style.cursor = 'pointer';

                        item.onclick = () =>
                            openCategoryEdit(metadata);
                    }

                    if (category.system) system++;
                    else categories++;

                    const state = category.system ? 'system' :
                        liveActions ? liveActions.get(category.ref) || 'inactive' : 'unknown';
                    item.append(' ', categoryStatus.badge(state));
                    categoryCell.appendChild(item);
                }

                if (!db.categories.length) {
                    categoryCell.textContent = 'Не зарегистрированы';
                }

                cell(row, sizeText(db.size));

                cell(row, db.modified
                    ? new Date(db.modified * 1000)
                        .toLocaleString('ru-RU')
                    : '—'
                );

                const actions = cell(row, "");
                if (db.kind !== "unknown") {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.textContent = "+ Категория";
                    button.onclick = () => openCategory(db);
                    actions.appendChild(button);
                }
                const removeButton = document.createElement('button');
                removeButton.type = 'button';
                removeButton.className = 'delete';
                removeButton.textContent = 'Удалить базу';
                removeButton.style.marginLeft = '8px';
                removeButton.onclick = () => removeSource(db, removeButton);
                actions.appendChild(removeButton);
                if (db.metadata &&
                    (db.metadata.source === "repository" ||
                     db.metadata.source === "url")) {
                    const versions = document.createElement("button");
                    versions.type = "button";
                    versions.textContent = "Версии";
                    versions.onclick = () => openSourceUpdate(db);
                    actions.insertBefore(versions, actions.lastChild);
                }
                rows.appendChild(row);
            }

            summary.style.color = '';
            summary.textContent =
                'Установлено баз: ' + data.installed.length +
                ' · Категорий: ' + categories +
                ' · Системных категорий: ' + system;

        } catch(e) {
            summary.style.color = '#ef6868';
            summary.textContent = 'Ошибка: ' + e.message;
        } finally {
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
                Код категории
                <input id="category-code"
                    placeholder="github">
            </label>
            <label>
                Название
                <input id="category-name"
                    placeholder="GitHub">
            </label>
            <label>
                Описание
                <input id="category-description"
                    placeholder="Домены GitHub">
            </label>
        </div>

        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button type="button" class="primary" id="category-save">
                Добавить категорию
            </button>
            <button type="button" id="category-cancel">
                Отмена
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
        categoryTitle.textContent = 'Добавить категорию: ' + db.file;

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
            categoryMessage.textContent = 'Укажите код категории';
            return;
        }

        categoryBusy = true;
        categorySave.disabled = true;
        categoryCancel.disabled = true;

        categoryMessage.style.color = '#e5be63';
        categoryMessage.textContent = 'Проверка Xray...';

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
                throw new Error(result.message || 'Ошибка добавления');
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
                'Категория добавлена. Маршрутизация не изменена.';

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

    codeLabel.firstChild.textContent = 'Поиск категории';
    categoryCode.type = 'hidden';
    categoryCode.style.display = 'none';

    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Код или название страны';
    codeLabel.appendChild(searchInput);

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

    const showMore = document.createElement('button');
    showMore.type = 'button';
    showMore.textContent = 'Показать ещё';
    showMore.hidden = true;
    searchBox.appendChild(showMore);
    const categoryPageSize = 100;
    let visibleCategories = categoryPageSize;

    let categoryChoices = [];
    let searchRequest = 0;

    function updateCategoryList() {
        const query = datReference.searchKey(searchInput.value);
        const filtered = categoryChoices.filter(item => item.search.includes(query));
        const visible = filtered.slice(0, visibleCategories);
        const selected = categoryCode.value;

        const fragment = document.createDocumentFragment();

        for (const {code, description} of visible) {
            const option = document.createElement('option');
            option.value = code;
            option.textContent = description ? code + ' · ' + description : code;
            fragment.appendChild(option);
        }

        categoryList.replaceChildren(fragment);
        categoryList.value = selected;
        categoryCode.value = categoryList.value;
        categorySave.disabled = !categoryCode.value;
        showMore.hidden = visible.length >= filtered.length;
        categoryCounter.textContent = 'Найдено: ' + filtered.length + ' из ' + categoryChoices.length +
            (showMore.hidden ? '' : ' · Показано: ' + visible.length);
    }

    searchInput.oninput = () => {
        visibleCategories = categoryPageSize;
        updateCategoryList();
    };
    showMore.onclick = () => {
        visibleCategories += categoryPageSize;
        updateCategoryList();
    };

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
        visibleCategories = categoryPageSize;
        categoryChoices = [];
        updateCategoryList();

        categoryMessage.style.color = '#91a9bc';
        categoryMessage.textContent = 'Чтение категорий базы...';

        searchInput.focus();

        try {
            const response = await fetch(
                'category-list-v140.cgi?file=' +
                encodeURIComponent(db.file),
                {cache:'no-store'}
            );

            const result = await response.json();

            if (!response.ok)
                throw new Error(result.message || 'Ошибка чтения');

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
                return {code, description, search: datReference.searchKey(code, description, ...terms)};
            });

            updateCategoryList();

            categoryMessage.textContent = categoryChoices.length
                ? '' : 'Нет новых доступных категорий';

        } catch(e) {
            if (request !== searchRequest) return;
            categoryMessage.style.color = '#ef6868';
            categoryMessage.textContent = e.message;
        }
    };

    const originalCategorySave = categorySave.onclick;

    categorySave.onclick = async () => {
        const selected = categoryCode.value;

        if (!selected || !categoryChoices.some(item => item.code === selected)) return;

        searchInput.disabled = true;
        categoryList.disabled = true;
        showMore.disabled = true;

        try {
            await originalCategorySave();

            if (!categoryCode.value) {
                categoryChoices = categoryChoices.filter(
                    item => item.code !== selected
                );

                updateCategoryList();
            }
        } finally {
            searchInput.disabled = false;
            categoryList.disabled = false;
            showMore.disabled = false;
        }
    };

    const originalCategoryCancel = categoryCancel.onclick;

    categoryCancel.onclick = () => {
        searchRequest++;
        originalCategoryCancel();
    };

    // XKM_V140_CATEGORY_MANAGEMENT

    categoryName.placeholder = 'Отображаемое название';
    categoryDescription.placeholder = 'Необязательное описание';

    const editForm = document.createElement('section');

    editForm.className = 'xkm-category-form';
    editForm.hidden = true;

    editForm.innerHTML = `
        <h3 style="margin-top:0">Редактирование категории</h3>

        <div class="xkm-category-fields">
            <label>
                Код категории
                <input id="category-edit-ref" readonly>
            </label>
            <label>
                Название
                <input id="category-edit-name" maxlength="100">
            </label>
            <label>
                Описание
                <input id="category-edit-description" maxlength="300">
            </label>
        </div>

        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <button type="button" class="primary" id="category-edit-save">
                Сохранить
            </button>
            <button type="button" class="delete" id="category-edit-remove">
                Удалить из каталога
            </button>
            <button type="button" id="category-edit-cancel">
                Отмена
            </button>
            <span id="category-edit-message" style="font-size:13px"></span>
        </div>
    `;

    page.querySelector('.source-header').after(editForm);

    const editRef = editForm.querySelector('#category-edit-ref');
    const editName = editForm.querySelector('#category-edit-name');
    const editDescription = editForm.querySelector('#category-edit-description');
    const editSave = editForm.querySelector('#category-edit-save');
    const editRemove = editForm.querySelector('#category-edit-remove');
    const editCancel = editForm.querySelector('#category-edit-cancel');
    const editMessage = editForm.querySelector('#category-edit-message');

    let editBusy = false;
    let editReference = '';

    function openCategoryEdit(entry) {
        if (editBusy || categoryBusy) return;

        searchRequest++;
        categoryForm.hidden = true;

        editReference = entry.ref;
        editRef.value = entry.ref;
        editName.value = entry.name;
        editDescription.value = entry.description || '';

        editMessage.textContent = '';
        editForm.hidden = false;
        editSave.disabled = false;
        editRemove.disabled = false;

        editForm.scrollIntoView({block:'nearest'});
        editName.focus();
    }

    const openCategoryAddition = openCategory;

    openCategory = function(db) {
        if (editBusy) return;

        editForm.hidden = true;
        openCategoryAddition(db);
    };

    editCancel.onclick = () => {
        if (!editBusy) editForm.hidden = true;
    };

    async function manageCategory(action) {
        if (editBusy || !editReference) return;

        if (action === 'remove' && !confirm(
            'Удалить категорию «' + editName.value +
            '» из каталога маршрутизации? DAT-файл будет сохранён.'
        )) return;

        editBusy = true;

        const controls = [
            editSave, editRemove, editCancel,
            editName, editDescription
        ];

        controls.forEach(control => control.disabled = true);

        editMessage.style.color = '#91a9bc';
        editMessage.textContent = 'Выполняется операция...';

        try {
            const response = await fetch('category-edit-v140.cgi', {
                method:'POST',
                headers:{
                    'Content-Type':'application/json',
                    'X-XKeen-Manager':'1'
                },
                body:JSON.stringify({
                    action,
                    ref:editReference,
                    name:editName.value.trim(),
                    description:editDescription.value.trim()
                })
            });

            const result = await response.json();

            if (!response.ok)
                throw new Error(result.message || 'Ошибка операции');

            await renderSources();

            document.dispatchEvent(
                new CustomEvent('xkm:catalog-changed')
            );

            editMessage.style.color = '#49d68a';
            editMessage.textContent = result.message;

            if (action === 'remove') {
                editReference = '';
                editRef.value = '';
                editName.value = '';
                editDescription.value = '';
            }

        } catch(e) {
            editMessage.style.color = '#ef6868';
            editMessage.textContent = e.message;
        } finally {
            editBusy = false;

            controls.forEach(control => control.disabled = false);

            editSave.disabled = !editReference;
            editRemove.disabled = !editReference;
        }
    }

    editSave.onclick = () => manageCategory('edit');
    editRemove.onclick = () => manageCategory('remove');

    // XKM_V140_SOURCE_UPLOAD

    const uploadButton = document.createElement('button');
    uploadButton.type = 'button';
    uploadButton.className = 'primary';
    uploadButton.textContent = '+ Добавить источник';

    const sourceActions = document.createElement('div');
    sourceActions.style.cssText =
        'display:flex;gap:10px;flex-wrap:wrap';

    refresh.replaceWith(sourceActions);
    sourceActions.append(uploadButton, refresh);

    const uploadForm = document.createElement('section');
    uploadForm.className = 'xkm-category-form';
    uploadForm.hidden = true;

    uploadForm.innerHTML = `
        <h3 style="margin-top:0">Установка DAT-базы</h3>

        <div class="xkm-category-fields">
            <label>
                Файл DAT
                <input type="file" id="source-upload-file" accept=".dat">
            </label>
            <label>
                Имя источника
                <input id="source-upload-name"
                    placeholder="Например: my_source" maxlength="48">
            </label>
            <label>
                Описание
                <input id="source-upload-description"
                    placeholder="Что содержит эта база" maxlength="300">
            </label>
        </div>

        <p style="font-size:13px;color:#91a9bc">
            GeoIP или GeoSite определяется автоматически.
            Максимальный размер — 32 МБ.
            Маршрутизация не изменяется.
        </p>

        <progress id="source-upload-progress"
            max="100" value="0" hidden
            style="width:100%;margin-bottom:12px">
        </progress>

        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <button type="button" class="primary" id="source-upload-save">
                Установить источник
            </button>
            <button type="button" id="source-upload-cancel">Закрыть</button>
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
        if (categoryBusy || editBusy || uploadBusy) return;

        searchRequest++;

        categoryForm.hidden = true;
        editForm.hidden = true;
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
    const openEditBeforeUpload = openCategoryEdit;

    openCategory = function(db) {
        if (uploadBusy) return;
        uploadForm.hidden = true;
        openAddBeforeUpload(db);
    };

    openCategoryEdit = function(entry) {
        if (uploadBusy) return;
        uploadForm.hidden = true;
        openEditBeforeUpload(entry);
    };

    uploadSave.onclick = async () => {
        if (uploadBusy) return;

        const file = uploadFile.files[0];
        const slug = uploadName.value.trim().toLowerCase();

        uploadMessage.style.color = '#ef6868';

        if (!file || !/\.dat$/i.test(file.name)) {
            uploadMessage.textContent = 'Выберите DAT-файл';
            return;
        }

        if (file.size === 0 || file.size > 33554432) {
            uploadMessage.textContent = 'Допустимый размер файла — до 32 МБ';
            return;
        }

        if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug)) {
            uploadMessage.textContent =
                'Используйте латинские буквы, цифры, дефис или подчёркивание';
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
        uploadMessage.textContent = 'Загрузка файла...';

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
                    uploadMessage.textContent = 'Проверка базы через Xray...';
                };

                xhr.onload = () => {
                    try {
                        const data = JSON.parse(xhr.responseText);

                        if (xhr.status !== 201)
                            reject(new Error(data.message || 'Ошибка установки'));
                        else
                            resolve(data);

                    } catch(e) {
                        reject(new Error('Ошибка ответа сервера: HTTP ' + xhr.status));
                    }
                };

                xhr.onerror = xhr.ontimeout = () => {
                    reject(new Error(
                        'Не удалось подтвердить установку. Обновите список источников.'
                    ));
                };

                xhr.send(file);
            });

            await renderSources();

            uploadMessage.style.color = '#49d68a';
            uploadMessage.textContent =
                'Источник установлен: ' + result.file +
                ' · Категорий: ' + result.categoryCount;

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
        if (sourceRemoveBusy || uploadBusy ||
            categoryBusy || editBusy) return;

        if (!confirm(
            'Удалить DAT-базу «' + db.file +
            '» с роутера? Это действие удалит файл источника.'
        )) return;

        sourceRemoveBusy = true;
        button.disabled = true;

        sourceNotice.hidden = false;
        sourceNotice.style.color = '#91a9bc';
        sourceNotice.textContent = 'Проверка зависимостей...';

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
                throw new Error(result.message || 'Ошибка удаления');

            if (categoryFile === db.file) {
                searchRequest++;
                categoryForm.hidden = true;
            }

            await renderSources();

            sourceNotice.style.color = '#49d68a';
            sourceNotice.textContent = 'Источник удалён: ' + db.file;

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
    uploadHeading.textContent = 'Добавить источник';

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
    localMethod.textContent = 'Из файла';

    const repositoryMethod = document.createElement('button');
    repositoryMethod.type = 'button';
    repositoryMethod.textContent = 'Из репозитория';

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
    repositoryRefresh.textContent = 'Обновить список';

    const repositoryClose = document.createElement('button');
    repositoryClose.type = 'button';
    repositoryClose.textContent = 'Закрыть';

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

        repositoryList.textContent = 'Загрузка каталога...';

        try {
            const response = await fetch('dat-repository-v140.cgi', {
                cache:'no-store'
            });

            const data = await response.json();

            if (!response.ok)
                throw new Error(data.message || 'Ошибка каталога');

            if (!Array.isArray(data.repositories))
                throw new Error('Некорректный ответ API');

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
                description.textContent = entry.description;
                description.style.cssText =
                    'color:#91a9bc;font-size:13px;margin-top:5px';

                details.append(title, description);
                const link = datReference.repositoryLink(entry.id);
                if (link) details.appendChild(link);

                const action = document.createElement('button');
                action.type = 'button';

                if (entry.installed) {
                    action.textContent = 'Установлено';
                    action.style.color = '#49d68a';
                    action.disabled = true;

                } else if (entry.exists) {
                    action.textContent = 'Имя занято';
                    action.disabled = true;

                } else {
                    action.textContent = 'Установить';
                    action.className = 'primary';
                    action.disabled = uploadBusy;
                    action.onclick = () => installRepository(entry);
                }

                row.append(details, action);
                repositoryList.appendChild(row);
            }

        } catch(e) {
            repositoryList.textContent = 'Ошибка: ' + e.message;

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
            categoryBusy || editBusy) return;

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
            'Скачивание и проверка ' + entry.name +
            '... Это может занять несколько минут.';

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
                throw new Error(result.message || 'Ошибка установки');

            await renderSources();

            repositoryMessage.style.color = '#49d68a';
            repositoryMessage.textContent =
                'Источник установлен: ' + result.file +
                ' · Категорий: ' + result.categoryCount;

        } catch(e) {
            repositoryMessage.style.color = '#ef6868';
            repositoryMessage.textContent =
                'Установка не подтверждена: ' + e.message +
                '. Список источников будет обновлён.';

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
    urlMethod.textContent = 'По URL';

    methods.appendChild(urlMethod);

    const urlPanel = document.createElement('div');
    urlPanel.hidden = true;

    urlPanel.innerHTML = `
        <label style="display:block;color:#91a9bc;font-size:13px">
            URL DAT-файла
            <input id="source-url-address" type="url"
                maxlength="2048"
                placeholder="https://example.org/geosite.dat"
                style="display:block;width:100%;margin-top:6px">
        </label>

        <div class="xkm-category-fields">
            <label>
                Имя источника
                <input id="source-url-name" maxlength="48"
                    placeholder="Например: my_source">
            </label>
            <label>
                Описание
                <input id="source-url-description" maxlength="300"
                    placeholder="Что содержит эта база">
            </label>
            <label>
                SHA256 (необязательно)
                <input id="source-url-sha256" maxlength="64"
                    placeholder="Контрольная сумма файла">
            </label>
        </div>

        <p style="font-size:13px;color:#91a9bc">
            Публичные HTTPS-адреса. Максимальный размер — 32 МБ.
            GeoIP или GeoSite определяется автоматически.
            URL сохраняется в метаданных: не используйте ссылки
            с персональными токенами или паролями.
            Маршрутизация не изменяется.
        </p>

        <progress id="source-url-progress" hidden
            style="width:100%;margin-bottom:12px"></progress>

        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button type="button" class="primary" id="source-url-save">
                Установить источник
            </button>
            <button type="button" id="source-url-close">Закрыть</button>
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
            categoryBusy || editBusy) return;

        urlMessage.style.color = '#ef6868';

        let parsed;

        try {
            parsed = new URL(urlAddress.value.trim());

            if (parsed.protocol !== 'https:' ||
                parsed.username || parsed.password ||
                parsed.port || parsed.hash)
                throw new Error();

        } catch(e) {
            urlMessage.textContent = 'Укажите корректный HTTPS-адрес';
            return;
        }

        const slug = urlName.value.trim().toLowerCase();
        const sha256 = urlSha256.value.trim().toLowerCase();

        if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(slug)) {
            urlMessage.textContent =
                'Укажите имя латинскими буквами, цифрами, дефисом или подчёркиванием';
            return;
        }

        if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
            urlMessage.textContent = 'Некорректная контрольная сумма SHA256';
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
            'Скачивание и проверка базы... Это может занять несколько минут.';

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
                throw new Error(result.message || 'Ошибка установки');

            await renderSources();

            urlMessage.style.color = '#49d68a';
            urlMessage.textContent =
                'Источник установлен: ' + result.file +
                ' · Категорий: ' + result.categoryCount;

            urlAddress.value = '';
            urlName.value = '';
            urlDescription.value = '';
            urlSha256.value = '';

        } catch(e) {
            urlMessage.style.color = '#ef6868';
            urlMessage.textContent =
                'Установка не подтверждена: ' + e.message;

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
            SHA256 новой версии (при необходимости)
            <input id="source-update-sha" maxlength="64"
                style="display:block;margin-top:6px;max-width:640px"
                placeholder="Контрольная сумма">
        </label>

        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button type="button" class="primary" id="source-update-save">
                Обновить базу
            </button>
            <button type="button" id="source-update-close">Закрыть</button>
            <span id="source-update-message" role="status"
                style="font-size:13px"></span>
        </div>

        <h3 style="margin:22px 0 12px">Резервные версии</h3>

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
        updateBackups.textContent = 'Загрузка...';

        const response = await fetch(
            'dat-update-v140.cgi?file=' + encodeURIComponent(updateFile),
            {cache:'no-store'}
        );

        const data = await response.json();

        if (!response.ok)
            throw new Error(data.message || 'Ошибка получения версий');

        updateShaLabel.hidden = data.source !== 'url';

        updateState.textContent = data.canUpdate
            ? 'Обновление доступно. Маршрутизация не изменяется.'
            : 'Обновление недоступно: база используется в действующей конфигурации Xray.';

        updateSave.disabled = !data.canUpdate;

        updateBackups.replaceChildren();

        if (!data.backups.length) {
            updateBackups.textContent = 'Резервных версий пока нет';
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
                .toLocaleString('ru-RU');

            info.textContent =
                date + ' · ' + sizeText(backup.size) +
                ' · Категорий: ' + backup.categoryCount;

            info.title = 'SHA256: ' + backup.sha256;

            const restore = document.createElement('button');
            restore.type = 'button';

            if (backup.sha256 === data.sha256) {
                restore.textContent = 'Текущая версия';
                restore.disabled = true;

            } else {
                restore.textContent = 'Восстановить';
                restore.disabled = !data.canUpdate;

                restore.onclick = () => {
                    if (uploadBusy) return;

                    if (confirm('Восстановить версию от ' + date + '?'))
                        performSourceUpdate('restore', backup.version);
                };
            }

            row.append(info, restore);
            updateBackups.appendChild(row);
        }
    }

    async function openSourceUpdate(db) {
        if (uploadBusy || sourceRemoveBusy ||
            categoryBusy || editBusy) return;

        searchRequest++;

        uploadForm.hidden = true;
        categoryForm.hidden = true;
        editForm.hidden = true;
        sourceNotice.hidden = true;

        updateFile = db.file;
        updateTitle.textContent = 'Управление версиями: ' + db.file;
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
            categoryBusy || editBusy) return;

        const sha256 = action === 'update'
            ? updateSha.value.trim().toLowerCase()
            : '';

        if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
            updateMessage.style.color = '#ef6868';
            updateMessage.textContent = 'Некорректная SHA256';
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
            ? 'Проверка и восстановление...'
            : 'Скачивание и проверка новой версии...';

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
                throw new Error(data.message || 'Ошибка операции');

            updateMessage.style.color = '#49d68a';

            updateMessage.textContent = data.status === 'unchanged'
                ? 'База уже актуальна'
                : data.status === 'restored'
                    ? 'Предыдущая версия восстановлена'
                    : 'База успешно обновлена. Предыдущая версия сохранена.';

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

    const editBeforeUpdate = openCategoryEdit;

    openCategoryEdit = function(entry) {
        if (uploadBusy) return;
        updatePanel.hidden = true;
        editBeforeUpdate(entry);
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
                <h3 style="margin:0">Пользовательские списки</h3>
                <button type="button" class="primary" id="ul-add">
                    + Добавить список
                </button>
            </div>

            <div class="xkm-category-form" id="ul-form" hidden>
                <h3 id="ul-title" style="margin-top:0"></h3>

                <div class="xkm-category-fields">
                    <label>
                        Название
                        <input id="ul-name" maxlength="80"
                            placeholder="Мои сервисы">
                    </label>

                    <label>
                        Тип списка
                        <select id="ul-kind"
                            style="display:block;width:100%;margin-top:6px">
                            <option value="domain">Домены</option>
                            <option value="ip">IP / CIDR</option>
                        </select>
                    </label>

                    <label>
                        Описание
                        <input id="ul-description" maxlength="300"
                            placeholder="Необязательно">
                    </label>
                </div>

                <div style="display:flex;justify-content:space-between;
                    align-items:center;margin-bottom:8px">
                    <span style="color:#91a9bc;font-size:13px">
                        Записи, по одной на строку
                    </span>
                    <button type="button" id="ul-import">Импорт</button>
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
                    Сохранить
                </button>
                <button type="button" id="ul-cancel">Отмена</button>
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

        function updateCount() {
            count.textContent = 'Уникальных записей: ' +
                values().length + ' из 200';

            fileInput.accept = kind.value === 'ip' ? '.bat,.txt' : '.txt';

            entries.placeholder = kind.value === 'ip'
                ? '203.0.113.0/24\n2001:db8::/32'
                : 'example.org\nexample.net';
        }

        function edit(item = null) {
            if (busy) return;

            id = item ? item.id : '';

            title.textContent = item
                ? 'Редактирование списка'
                : 'Новый пользовательский список';

            name.value = item ? item.name : '';
            kind.value = item ? item.kind : 'domain';
            description.value = item ? item.description : '';
            entries.value = item ? item.entries.join('\n') : '';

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
                throw new Error(data.message || 'Ошибка операции');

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
                        (item.kind === 'ip' ? 'IP / CIDR' : 'Домены') +
                        ' · Записей: ' + item.entries.length +
                        (item.description ? ' · ' + item.description : '');

                    details.append(heading, summary);

                    const actions = document.createElement('div');
                    actions.style.cssText = 'display:flex;gap:8px';

                    const editButton = document.createElement('button');
                    editButton.type = 'button';
                    editButton.textContent = 'Редактировать';
                    editButton.onclick = () => edit(item);

                    const remove = document.createElement('button');
                    remove.type = 'button';
                    remove.textContent = 'Удалить';
                    remove.style.color = '#ef6868';

                    remove.onclick = async () => {
                        if (busy || !confirm('Удалить список «' +
                            item.name + '»? Сохранённые профили не изменятся.'))
                            return;

                        busy = true;

                        try {
                            await api({action:'delete',id:item.id});

                            if (id === item.id) form.hidden = true;

                            await render();
                            tell('Список удалён');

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
                    rows.textContent = 'Пользовательских списков пока нет';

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
                    throw new Error('Файл больше 2 МБ');

                if (isBat && !isIP)
                    throw new Error('BAT содержит IP-маршруты');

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
                    throw new Error('Превышен лимит 200 записей');

                entries.value = [...current].join('\n');

                updateCount();

                tell('Добавлено: ' + (current.size - before) +
                    ' · Пропущено строк: ' + skipped);

            } catch(e) {
                tell(e.message, true);
            }
        };

        save.onclick = async () => {
            if (busy) return;

            const list = values();
            const isIP = kind.value === 'ip';

            if (!name.value.trim() || !list.length || list.length > 200) {
                tell('Укажите название и от 1 до 200 записей', true);
                return;
            }

            const invalid = list.find(value =>
                !(isIP ? validIP(value) : validDomain(value)));

            if (invalid) {
                tell('Некорректная запись: ' + invalid, true);
                return;
            }

            busy = true;
            save.disabled = true;

            try {
                await api({
                    action:'save',
                    id,
                    name:name.value.trim(),
                    description:description.value.trim(),
                    kind:kind.value,
                    entries:list
                });

                form.hidden = true;

                await render();

                tell('Список сохранён. Маршрутизация не изменена.');

            } catch(e) {
                tell(e.message, true);

            } finally {
                busy = false;
                save.disabled = false;
            }
        };

        render();
    })();

    refresh.onclick = renderSources;

    document.addEventListener('xkm:tab', e => {
        if (e.detail === 'sources') renderSources();
    });
})();
