let switching = false;

async function switchProfile(name, action = 'connect') {
    if (switching || checking) return;

    switching = true;

    const row = Array.from(document.querySelectorAll('#profiles tr'))
        .find(r => r.dataset.profile === name);

    const title = row ? row.querySelector('.name').value : name;

    document.querySelectorAll('.profile-connect').forEach(b => {
        b.disabled = true;
    });

    document.getElementById('status').textContent =
        action === 'disconnect'
            ? '⏳ Отключение: ' + title
            : '⏳ Подключение: ' + title;

    let success = false;

    try {
        const response = await fetch('control.cgi', {
            method:'POST',
            headers:{
                'Content-Type':'application/json',
                'X-XKeen-Manager':'1'
            },
            body:JSON.stringify({action,name})
        });

        const result = await response.json();

        if (!response.ok) throw new Error(result.message);

        success = true;

        await loadProfiles();

    } catch (e) {
        await loadProfiles();
        alert('Ошибка управления XKeen: ' + e.message);
    } finally {
        switching = false;
    }

    if (success && action === 'connect') {
        await checkProfiles([name]);
    }
}
