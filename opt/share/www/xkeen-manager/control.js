let switching = false;
let vpnTransition = null;
let noticeTimer;
const vpnNotice = document.createElement('div');
vpnNotice.className = 'vpn-notice';
vpnNotice.setAttribute('role', 'status');
vpnNotice.setAttribute('aria-atomic', 'true');
document.body.append(vpnNotice);

let noticeProfile;
function positionVpnNotice() {
    if (!vpnNotice.hasChildNodes()) return;
    const target = Array.from(document.querySelectorAll('#profiles tr'))
        .find(row => row.dataset.profile === noticeProfile);
    const rect = target?.getBoundingClientRect();
    const nearBottom = rect && rect.top < innerHeight && rect.bottom > innerHeight - vpnNotice.offsetHeight - 36;
    const header = document.querySelector('header.xkm-masthead');
    vpnNotice.style.top = nearBottom ? (header?.getBoundingClientRect().bottom || 0) + 12 + 'px' : '';
    vpnNotice.style.bottom = nearBottom ? 'auto' : '';
}
window.addEventListener('scroll', positionVpnNotice, {passive:true});
window.addEventListener('resize', positionVpnNotice);

function showVpnNotice(name, title, message, state) {
    noticeProfile = name;
    clearTimeout(noticeTimer);
    vpnNotice.dataset.state = state;
    const label = document.createElement('strong');
    label.textContent = title;
    const detail = document.createElement('span');
    detail.textContent = message;
    vpnNotice.replaceChildren(label, detail);
    positionVpnNotice();
    if (state !== 'pending') {
        noticeTimer = setTimeout(() => vpnNotice.replaceChildren(), 4500);
    }
}

// Rows are rebuilt between control.cgi and check.cgi. Always follow the profile ID.
function setVpnTransition(transition) {
    const name = transition?.name ?? vpnTransition?.name;
    vpnTransition = transition;
    for (const row of document.querySelectorAll('#profiles tr')) {
        syncConnectButton(row);
        if (row.dataset.profile === name) paintCheck(row, row.profileData);
    }
    window.panelUI?.sync();
    if (transition) showVpnNotice(transition.name, transition.title, transition.message, 'pending');
}

async function switchProfile(name, action = 'connect') {
    if (switching || checking || vpnTransition) return;
    const row = Array.from(document.querySelectorAll('#profiles tr'))
        .find(r => r.dataset.profile === name);
    const reconnect = action === 'reconnect';
    if (reconnect && !row?.profileData?.active) return;
    const title = row ? row.querySelector('.name').value : name;
    const ru = document.documentElement.lang === 'ru';
    const disconnect = action === 'disconnect';
    const message = reconnect ? (ru ? 'Переподключаем VPN…' : 'Reconnecting VPN…')
                  : disconnect ? (ru ? 'Отключаем VPN…' : 'Disconnecting VPN…')
                               : (ru ? 'Подключаем VPN…' : 'Connecting VPN…');
    switching = true;
    setVpnTransition({name, title, message, button:reconnect ? (ru ? 'Обновление' : 'Reconnecting') : disconnect
        ? (ru ? 'Отключение' : 'Disconnecting') : (ru ? 'Подключение' : 'Connecting')});

    let error;
    let state = 'warning';
    let outcome = ru ? 'Не удалось подтвердить состояние VPN' : 'Could not confirm VPN status';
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
        if (!response.ok) throw new Error(xkmApiMessage(result.message));

        if (!disconnect) {
            setVpnTransition({name, title, message:ru ? 'Проверяем связь…' : 'Checking connection…',
                button:ru ? 'Проверка' : 'Checking'});
        }
        const profiles = await loadProfiles();
        window.refreshGuard?.();
        if (disconnect) {
            if (profiles && !profiles.some(p => p.active)) {
                state = 'off';
                outcome = ru ? 'VPN отключён' : 'VPN disconnected';
            }
        } else {
            switching = false;
            const check = await checkProfiles([name], true);
            const active = check?.profiles?.find(p => p.name === name && p.active);
            if (check?.issue === 'live_not_ready') {
                outcome = ru ? 'Xray не готов к проверке. Связь не подтверждена' : 'Xray not ready. Connection unverified';
            } else if (['probe_busy', 'manager_busy'].includes(check?.issue)) {
                outcome = ru ? 'Проверка занята. Связь не подтверждена' : 'Check busy. Connection unverified';
            } else if (check?.errors.length) {
                error = xkmT('diagnostic_errors') + check.errors.join('\n');
                outcome = ru ? 'Не удалось проверить связь' : 'Connection check failed';
            } else if (active?.check && active.check.available === check.available) {
                if (check.available === true) {
                    state = 'online';
                    outcome = reconnect ? (ru ? 'VPN переподключён' : 'VPN reconnected')
                                        : (ru ? 'VPN подключён' : 'VPN connected');
                } else if (check.available === false) {
                    outcome = ru ? 'Профиль активен, но VPN недоступен' : 'Profile active, VPN unreachable';
                }
            }
        }
    } catch (e) {
        error = xkmT('xkeen_control_error') + e.message;
        outcome = reconnect ? (ru ? 'Ошибка переподключения' : 'Reconnect failed')
                : disconnect ? (ru ? 'Ошибка отключения' : 'Disconnect failed')
                             : (ru ? 'Ошибка подключения' : 'Connection failed');
        await loadProfiles();
        window.refreshGuard?.();
    } finally {
        switching = false;
        setVpnTransition(null);
        showVpnNotice(name, title, outcome, state);
    }
    if (error) await xkmDialog.alert(error);
}
