let editingProfile = null;
let configBusy = false;

const dialog = document.createElement('dialog');
dialog.className = 'xkm-modal';

dialog.innerHTML = `
    <h2 id="editor-title"></h2>
    <div id="new-profile-fields">
        <label for="new-profile-name">${xkmT("profile_name")}</label>
        <input id="new-profile-name" maxlength="120">
        <label for="config-file" id="json-file-label">JSON</label>
        <input type="file" id="config-file" accept=".json,.bak,application/json">
    </div>
    <textarea id="config-text" spellcheck="false"></textarea>
    <div id="editor-message"></div>
    <div class="editor-buttons">
        <button id="editor-cancel">${xkmT("close")}</button>
        <button class="primary" id="editor-save">${xkmT("save")}</button>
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

let savedEditorText = '';
function updateEditorSave() {
    editorSave.disabled = configBusy || editorText.readOnly ||
        (editingProfile ? editorText.value === savedEditorText : !editorText.value.trim());
}
editorText.addEventListener('input', updateEditorSave);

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

    if (!response.ok) throw new Error(xkmApiMessage(result.message));

    return result;
}

function openAddProfile() {
    editingProfile = null;
    editorTitle.textContent = xkmT("add_profile");
    newFields.hidden = false;
    newName.value = '';
    editorText.value = '';
    if (typeof refreshJsonHighlight === "function") refreshJsonHighlight();
    editorText.readOnly = false;
    editorText.placeholder = xkmT("paste_json_or_a_vless_link");
    fileInput.value = '';
    editorMessage.textContent = '';
    updateEditorSave();
    window.prepareImport17?.(true);
    dialog.showModal();
    editorText.focus();
}

async function openConfig(profile) {
    editingProfile = profile;
    window.prepareImport17?.(false);
    editorTitle.textContent = xkmT("configuration") + profile.title;
    newFields.hidden = true;
    editorText.value = '';
    if (typeof refreshJsonHighlight === "function") refreshJsonHighlight();
    editorText.readOnly = true;
    editorMessage.textContent = xkmT("loading");
    editorSave.disabled = true;

    dialog.showModal();

    try {
        const result = await configRequest({
            action:'get',
            name:profile.name
        });

        editorText.value = JSON.stringify(result.config, null, 4);
        savedEditorText = editorText.value;
        if (typeof refreshJsonHighlight === "function") refreshJsonHighlight();
        editorText.readOnly = profile.active;
        updateEditorSave();

        editorMessage.textContent = profile.active
            ? xkmT("this_profile_is_active_switch_to_another_profile_before")
            : '';

    } catch (e) {
        editorMessage.textContent = e.message;
    }
}

fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (!file) return;

    if (file.size > 100000) {
        editorMessage.textContent = xkmT("file_is_too_large");
        return;
    }

    editorText.value = await file.text();
    updateEditorSave();
    if (typeof refreshJsonHighlight === "function") refreshJsonHighlight();

    if (!newName.value) {
        newName.value = file.name.replace(/\.(json|bak)$/i,'');
    }
};

editorSave.onclick = async () => {
    updateEditorSave();
    if (editorSave.disabled) return;

    let config;
    try {
        config = parseImport(editorText.value, !editingProfile, newName);
    } catch (e) {
        editorMessage.textContent = xkmT("import_error") + e.message;
        return;
    }

    const title = newName.value.trim();

    if (!editingProfile && !title) {
        editorMessage.textContent = xkmT("enter_a_profile_name");
        return;
    }

    // The title is display metadata. Transliteration and stripping non-ASCII
    // characters used to collapse unrelated titles to the same filename.
    const creating = !editingProfile;
    const id = editingProfile ? editingProfile.name : 'profile_' +
        Array.from(crypto.getRandomValues(new Uint8Array(12)), n=>n.toString(16).padStart(2,'0')).join('');

    configBusy = true;
    editorSave.disabled = true;
    editorMessage.textContent = xkmT("validating_the_xray_configuration");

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
                await xkmDialog.alert(xkmT("the_profile_was_created_but_its_name_could_not_be_saved"));
            }
        }

        dialog.close();
        await loadProfiles();
        if (creating) await checkProfiles([id]);

    } catch (e) {
        editorMessage.textContent = e.message;
    } finally {
        configBusy = false;
        updateEditorSave();
    }
};

document.getElementById('editor-cancel').onclick = () => {
    if (!configBusy) dialog.close();
};

async function deleteProfile(profile) {
    if (!await xkmDialog.confirm(xkmT("delete_profile") + profile.title + '»?')) return;

    try {
        await configRequest({
            action:'delete',
            name:profile.name
        });

        await loadProfiles();
        return true;

    } catch (e) {
        await xkmDialog.alert(xkmT("delete_error") + e.message);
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
