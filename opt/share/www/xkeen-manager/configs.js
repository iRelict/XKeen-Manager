let editingProfile = null;
let configBusy = false;

const dialog = document.createElement('dialog');

dialog.innerHTML = `
    <h2 id="editor-title"></h2>
    <div id="new-profile-fields">
        <label>Название профиля</label>
        <input id="new-profile-name" maxlength="120">
        <label>Загрузить JSON-файл или вставить JSON / VLESS-ссылку</label>
        <input type="file" id="config-file" accept=".json,.bak,application/json">
    </div>
    <textarea id="config-text" spellcheck="false"></textarea>
    <div id="editor-message"></div>
    <div class="editor-buttons">
        <button id="editor-cancel">Закрыть</button>
        <button class="primary" id="editor-save">Сохранить</button>
    </div>
`;

document.body.appendChild(dialog);

const style = document.createElement('style');

style.textContent = `
    dialog {
        width:min(820px,94vw);
        color:#e5e9f0;
        background:#19212c;
        border:1px solid #435368;
        border-radius:12px;
        padding:24px;
    }
    dialog::backdrop {background:#080d15bb}
    dialog h2 {margin-top:0}
    dialog label {display:block;margin:12px 0 6px}
    dialog textarea {
        width:100%;
        height:55vh;
        resize:vertical;
        margin-top:14px;
        border:1px solid #435368;
        border-radius:7px;
        background:#101720;
        color:#d5e7ff;
        font:14px/1.5 monospace;
        padding:14px;
        tab-size:4;
        outline:none;
    }
    .editor-buttons {
        display:flex;
        justify-content:flex-end;
        gap:10px;
        margin-top:16px;
    }
    #editor-message {
        min-height:20px;
        margin-top:10px;
        color:#e8bc65;
    }
`;

document.head.appendChild(style);

const editorTitle = document.getElementById('editor-title');
const editorText = document.getElementById('config-text');
const editorMessage = document.getElementById('editor-message');
const editorSave = document.getElementById('editor-save');
const newFields = document.getElementById('new-profile-fields');
const newName = document.getElementById('new-profile-name');
const fileInput = document.getElementById('config-file');

async function configRequest(data) {
    const response = await fetch('configs.cgi', {
        method:'POST',
        headers:{
            'Content-Type':'application/json',
            'X-XKeen-Manager':'1'
        },
        body:JSON.stringify(data)
    });

    const result = await response.json();

    if (!response.ok) throw new Error(result.message);

    return result;
}

function openAddProfile() {
    editingProfile = null;
    editorTitle.textContent = 'Добавить профиль';
    newFields.hidden = false;
    newName.value = '';
    editorText.value = '';
    if (typeof refreshJsonHighlight === "function") refreshJsonHighlight();
    editorText.readOnly = false;
    editorText.placeholder = 'Вставь JSON или vless://ссылку...';
    fileInput.value = '';
    editorMessage.textContent = '';
    editorSave.disabled = false;
    dialog.showModal();
}

async function openConfig(profile) {
    editingProfile = profile;
    editorTitle.textContent = 'Конфиг: ' + profile.title;
    newFields.hidden = true;
    editorText.value = '';
    if (typeof refreshJsonHighlight === "function") refreshJsonHighlight();
    editorText.readOnly = true;
    editorMessage.textContent = 'Загрузка...';
    editorSave.disabled = true;

    dialog.showModal();

    try {
        const result = await configRequest({
            action:'get',
            name:profile.name
        });

        editorText.value = JSON.stringify(result.config, null, 4);
    if (typeof refreshJsonHighlight === "function") refreshJsonHighlight();
        editorText.readOnly = profile.active;
        editorSave.disabled = profile.active;

        editorMessage.textContent = profile.active
            ? 'Активный профиль. Для редактирования переключись на другой.'
            : '';

    } catch (e) {
        editorMessage.textContent = e.message;
    }
}

fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (!file) return;

    if (file.size > 100000) {
        editorMessage.textContent = 'Файл слишком большой';
        return;
    }

    editorText.value = await file.text();
    if (typeof refreshJsonHighlight === "function") refreshJsonHighlight();

    if (!newName.value) {
        newName.value = file.name.replace(/\.(json|bak)$/i,'');
    }
};

editorSave.onclick = async () => {
    if (configBusy) return;

    let config;
    try {
        config = parseImport(editorText.value, !editingProfile);
    } catch (e) {
        editorMessage.textContent = 'Ошибка импорта: ' + e.message;
        return;
    }

    const title = newName.value.trim();

    if (!editingProfile && !title) {
        editorMessage.textContent = 'Укажи название профиля';
        return;
    }

    let id = editingProfile ? editingProfile.name :
        title.toLowerCase().replace(/[^a-z0-9_-]+/g,'_')
            .replace(/^_+|_+$/g,'');

    if (!id || id.startsWith('before_')) {
        id = 'profile_' + Date.now().toString(36);
    }

    configBusy = true;
    editorSave.disabled = true;
    editorMessage.textContent = 'Проверка конфигурации Xray...';

    try {
        await configRequest({
            action:editingProfile ? 'update' : 'create',
            name:id,
            config:config
        });

        if (!editingProfile) {
            try {
                await metadataRequest({
                    action:'set',
                    name:id,
                    field:'title',
                    value:title
                });
            } catch (e) {
                alert('Профиль создан, но название не сохранено.');
            }
        }

        dialog.close();
        await loadProfiles();

    } catch (e) {
        editorMessage.textContent = e.message;
    } finally {
        configBusy = false;
        editorSave.disabled = false;
    }
};

document.getElementById('editor-cancel').onclick = () => {
    if (!configBusy) dialog.close();
};

async function deleteProfile(profile) {
    if (!confirm('Удалить профиль «' + profile.title + '»?')) return;

    try {
        await configRequest({
            action:'delete',
            name:profile.name
        });

        await loadProfiles();

    } catch (e) {
        alert('Ошибка удаления: ' + e.message);
    }
}

function enableConfigActions(row, profile) {
    const edit = row.cells[7].querySelector('button');
    const del = row.cells[10].querySelector('button');

    edit.disabled = false;
    edit.onclick = () => openConfig(profile);

    del.disabled = profile.active;
    del.onclick = () => deleteProfile(profile);
}

const addButton = document.querySelector('.toolbar .primary');
addButton.disabled = false;
addButton.onclick = openAddProfile;
