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

function cancelConnection(name) {
    const cancel = vpnTransition?.cancel;
    if (!cancel || cancel.signal.aborted || vpnTransition.name !== name) return;
    const ru = document.documentElement.lang === 'ru';
    // Stop before commit if possible. If the restart has begun, the receipt
    // returned by the original command lets us restore just that session.
    if (vpnTransition.requestId) {
        vpnCommand({action:'cancelPending',name,requestId:vpnTransition.requestId}).catch(()=>{});
    }
    cancel.abort();
    cancelRequested = true;
    wakeRetry?.();
    setVpnTransition({...vpnTransition, cancel:null, retry:0,
        message:ru ? 'Отменяем подключение…' : 'Cancelling connection…',
        button:ru ? 'Отмена…' : 'Cancelling…'});
}

async function vpnCommand(body) {
    const response = await fetch('control.cgi', {
        method:'POST',
        headers:{'Content-Type':'application/json','X-XKeen-Manager':'1'},
        body:JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(xkmApiMessage(result.message));
    return result;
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
    const cancel = disconnect ? null : new AbortController();
    const requestId = cancel && Array.from(crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2,'0')).join('');
    switching = true;
    setVpnTransition({name, title, message, cancel, requestId, button:reconnect ? (ru ? 'Обновление' : 'Reconnecting') : disconnect
        ? (ru ? 'Отключение' : 'Disconnecting') : (ru ? 'Подключение' : 'Connecting')});

    let error;
    let state = 'warning';
    let outcome = ru ? 'Не удалось подтвердить состояние VPN' : 'Could not confirm VPN status';
    try {
        const command = {action,name};
        if (cancel) command.requestId = requestId;
        if (action === 'connect') command.allowUndo = true;
        const result = await vpnCommand(command);
        if (result.cancelled) {
            outcome = ru ? 'Отменено до перезапуска VPN' : 'Cancelled before VPN restart';
            state = 'off';
            await loadProfiles();
            return;
        }
        if (!disconnect && !cancel?.signal.aborted) {
            setVpnTransition({name, title, cancel, message:ru ? 'Проверяем связь…' : 'Checking connection…',
                button:ru ? 'Проверка' : 'Checking'});
        }
        const profiles = cancel?.signal.aborted ? null : await loadProfiles();
        window.refreshGuard?.();
        if (disconnect) {
            if (profiles && !profiles.some(p => p.active)) {
                state = 'off';
                outcome = ru ? 'VPN отключён' : 'VPN disconnected';
            }
        } else {
            switching = false;
            const check = cancel?.signal.aborted ? null : await checkProfiles([name], true, cancel?.signal);
            if (cancel?.signal.aborted) {
                switching = true;
                if (reconnect) {
                    // The original profile has already restarted. Do not restart it twice.
                    await loadProfiles();
                    outcome = ru ? 'VPN уже перезапущен. Проверка остановлена' : 'VPN already restarted. Check stopped';
                    return;
                }
                if (!result.undo) throw Error(ru ? 'Роутер не подтвердил возможность отмены' : 'No undo receipt from router');
                await vpnCommand({action:'cancel',name,undo:result.undo});
                const restored = await loadProfiles();
                window.refreshGuard?.();
                const previous = restored?.find(p => p.active);
                if (previous) {
                    outcome = (ru ? 'Отменено. Активный профиль — ' : 'Cancelled. Active profile — ') + (previous.title || previous.name);
                    state = 'off';
                } else if (restored) {
                    outcome = ru ? 'Подключение отменено. VPN выключен' : 'Connection cancelled. VPN off';
                    state = 'off';
                }
                return;
            }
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
        outcome = cancel?.signal.aborted ? (ru ? 'Отмена не подтверждена' : 'Cancellation unconfirmed')
                : reconnect ? (ru ? 'Ошибка переподключения' : 'Reconnect failed')
                : disconnect ? (ru ? 'Ошибка отключения' : 'Disconnect failed')
                             : (ru ? 'Ошибка подключения' : 'Connection failed');
        await loadProfiles();
        window.refreshGuard?.();
    } finally {
        switching = false;
        if (cancel?.signal.aborted) cancelRequested = false;
        setVpnTransition(null);
        showVpnNotice(name, title, outcome, state);
    }
    if (error) await xkmDialog.alert(error);
}
