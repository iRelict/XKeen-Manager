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

    const grip = row.querySelector('.order-grip');
    const ru = document.documentElement.lang === 'ru';
    grip.disabled = profiles.length < 2;
    grip.title = ru ? 'Перетащите профиль или используйте ↑ и ↓. Esc — отмена'
                    : 'Drag profile or use ↑ and ↓. Esc to cancel';
    grip.setAttribute('aria-label', (ru ? 'Переместить профиль ' : 'Move profile ') +
        (index + 1) + ' · ' + profile.title);
    grip.onpointerdown = event => dragProfile(event, row, profiles, index);
    grip.onkeydown = event => {
        const targets = {ArrowUp:index - 1, ArrowDown:index + 1, Home:0, End:profiles.length - 1};
        if (!Object.hasOwn(targets, event.key)) return;
        event.preventDefault();
        if (!draggingProfile) moveProfile(profiles, index, targets[event.key], true);
    };
}

let draggingProfile = false;

function dragProfile(event, row, profiles, index) {
    if (!event.isPrimary || event.button !== 0 || draggingProfile || moving || checking || switching) return;
    const grip = event.currentTarget;
    const id = event.pointerId;
    const rows = [...row.parentElement.rows].filter(other => other !== row);
    const header = document.querySelector('header.xkm-masthead');
    let x = event.clientX, y = event.clientY, target = index;
    let badge, marker, frame;
    const listeners = new AbortController();
    const options = {signal:listeners.signal};
    grip.setPointerCapture(id);
    draggingProfile = true;

    function update() {
        // Count insertion slots without the moving profile, including rows of different heights.
        const next = rows.findIndex(other => {
            const rect = other.getBoundingClientRect();
            return y < rect.top + rect.height / 2;
        });
        target = next === -1 ? rows.length : next;
        marker?.classList.remove('insert-before', 'insert-after');
        marker = null;
        if (target !== index) {
            marker = rows[target] || rows.at(-1);
            marker.classList.add(rows[target] ? 'insert-before' : 'insert-after');
        }
        badge.textContent = (target + 1) + ' · ' + row.querySelector('.name').value;
        badge.style.left = Math.max(4, Math.min(x + 14, innerWidth - badge.offsetWidth - 8)) + 'px';
        badge.style.top = Math.max(4, Math.min(y - 20, innerHeight - badge.offsetHeight - 4)) + 'px';
    }

    function scroll() {
        if (!row.isConnected || checking || switching) return cancel();
        const top = header?.getBoundingClientRect().bottom || 0;
        const distance = y < top + 60 ? y - top - 60 : Math.max(0, y - innerHeight + 60);
        if (distance) {
            window.scrollBy(0, Math.max(-18, Math.min(18, distance / 3)));
            update();
        }
        frame = requestAnimationFrame(scroll);
    }

    function cancel() {
        listeners.abort();
        cancelAnimationFrame(frame);
        if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
        marker?.classList.remove('insert-before', 'insert-after');
        row.classList.remove('dragging-profile');
        badge?.remove();
        draggingProfile = false;
    }

    grip.addEventListener('pointermove', e => {
        if (e.pointerId !== id) return;
        x = e.clientX;
        y = e.clientY;
        if (!badge) {
            if (Math.abs(y - event.clientY) < 4) return;
            badge = document.createElement('div');
            badge.className = 'profile-drag-label';
            document.body.append(badge);
            row.classList.add('dragging-profile');
            frame = requestAnimationFrame(scroll);
        }
        update();
    }, options);
    grip.addEventListener('pointerup', e => {
        if (e.pointerId !== id) return;
        const drop = badge && row.isConnected && e.clientX >= 0 && e.clientX < innerWidth &&
            e.clientY >= 0 && e.clientY < innerHeight;
        if (drop) {
            y = e.clientY;
            update();
        }
        cancel();
        if (drop) moveProfile(profiles, index, target);
    }, options);
    for (const type of ['pointercancel', 'lostpointercapture']) {
        // A refresh can detach the captured handle and send lostpointercapture to document.
        document.addEventListener(type, e => { if (e.pointerId === id) cancel(); }, options);
    }
    window.addEventListener('blur', cancel, options);
    window.addEventListener('keydown', e => { if (e.key === 'Escape') cancel(); }, options);
}

async function moveProfile(profiles, index, target, keyboard = false) {
    if (moving || checking || switching || target === index || target < 0 || target >= profiles.length) return;
    const order = profiles.map(p => p.name);
    const [name] = order.splice(index, 1);
    order.splice(target, 0, name);

    moving = true;
    try {
        await metadataRequest({action:'order', order});
        await loadProfiles();
        if (keyboard) tbody.rows[target]?.querySelector('.order-grip').focus();
    } catch (e) {
        await xkmDialog.alert(xkmT("reordering_error") + e.message);
    } finally {
        moving = false;
    }
}
