let metadataQueue = Promise.resolve();
let moving = false;

function metadataRequest(data) {
    const task = metadataQueue.then(async () => {
        const response = await fetch('metadata.cgi', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-XKeen-Manager': '1'
            },
            body: JSON.stringify(data)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(xkmApiMessage(result.message));
    });

    metadataQueue = task.catch(() => {});
    return task;
}

function enableMetadata(row, profile, index, profiles) {
    const title = row.querySelector('.name');
    const comment = row.cells[6].querySelector('input');

    title.value = profile.title;
    comment.value = profile.comment;

    [title, comment].forEach((input, i) => {
        input.readOnly = false;
        input.maxLength = i === 0 ? 120 : 1000;

        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') input.blur();
        });

        input.addEventListener('change', async () => {
            const field = i === 0 ? 'title' : 'comment';
            if (field === 'title' && !input.value.trim()) {
                input.value = profile.title;
                return;
            }

            try {
                await metadataRequest({
                    action: 'set',
                    name: profile.name,
                    field: field,
                    value: input.value
                });

                if (field === 'title' && profile.active && !switching) {
                    document.getElementById('status').textContent =
                        xkmT("active_profile") + input.value;
                }
            } catch (e) {
                await xkmDialog.alert(xkmT("save_error") + e.message);
                await loadProfiles();
            }
        });
    });

    const [up, down] = row.querySelectorAll('.arrows button');

    up.disabled = index === 0;
    down.disabled = index === profiles.length - 1;

    up.onclick = () => moveProfile(profiles, index, -1);
    down.onclick = () => moveProfile(profiles, index, 1);
}

async function moveProfile(profiles, index, direction) {
    if (moving) return;

    const target = index + direction;
    if (target < 0 || target >= profiles.length) return;

    moving = true;

    const order = profiles.map(p => p.name);
    [order[index], order[target]] = [order[target], order[index]];

    try {
        await metadataRequest({action: 'order', order});
        await loadProfiles();
    } catch (e) {
        await xkmDialog.alert(xkmT("reordering_error") + e.message);
    } finally {
        moving = false;
    }
}
