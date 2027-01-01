let checking = false;
let manualProbe = null;
let cancelRequested = false;
let wakeRetry;

const toolbarButtons = document.querySelectorAll('.toolbar button');
const checkAllButton = toolbarButtons[1];

checkAllButton.disabled = false;

checkAllButton.onclick = () => {
    if (checking) {
        cancelRequested = true;
        wakeRetry?.();
        checkAllButton.textContent = xkmT("stopping");
        checkAllButton.disabled = true;
        return;
    }

    checkProfiles(
        Array.from(document.querySelectorAll('#profiles tr'),
            row => row.dataset.profile)
    );
};

function attemptSuffix(result) {
    const ru = document.documentElement.lang === 'ru';
    if (result.available && result.attempts === 2)
        return ru ? ' · со 2-й попытки' : ' · on attempt 2';
    if (result.available && result.attempts === 3)
        return ru ? ' · с 3-й попытки' : ' · on attempt 3';
    if (result.available === false && result.attempts === 3)
        return ru ? ' · 3 неудачные попытки' : ' · 3 failed attempts';
    return '';
}

function retryLabel(step) {
    return (document.documentElement.lang === 'ru' ? 'Повторная проверка ' : 'Retrying ') + step + '/2';
}

function showRetry(name, step, dashboard, afterConnect) {
    const message = retryLabel(step);
    const row = Array.from(document.querySelectorAll('#profiles tr')).find(r => r.dataset.profile === name);
    if (afterConnect && vpnTransition?.name === name) {
        setVpnTransition({...vpnTransition, message, retry:step});
        return;
    }
    if (dashboard) pendingRetry = step;
    else {
        manualProbe = {name, message, retry:step};
        showVpnNotice(name, row?.querySelector('.name')?.value || name, message, 'pending');
    }
    if (row) paintCheck(row, row.profileData);
}

async function checkRequest(name, dashboard = false, afterConnect = false, signal) {
    const body = {name, series:true};
    if (dashboard) body.dashboard = true;
    if (afterConnect) body.afterConnect = true;
    for (let attempt = 0; ; attempt++) {
        const response = await fetch('check.cgi', {
            method:'POST',
            headers:{'Content-Type':'application/json','X-XKeen-Manager':'1'},
            signal:dashboard ? AbortSignal.timeout(attempt ? 68000 : 35000) : signal,
            body:JSON.stringify(body)
        });
        if (body.cancel || signal?.aborted) return;
        if (dashboard && !response.ok) return response;
        const result = await response.json();
        if (signal?.aborted) return;
        if (!response.ok) throw Object.assign(new Error(xkmApiMessage(result.message)),
            {code: response.status === 409 && !attempt ? result.code : undefined});
        if (!result.retryToken) {
            if (result.message !== 'skipped') document.dispatchEvent(new Event('xkm-probe-finished'));
            return dashboard ? response : result;
        }
        if (attempt >= 2 || result.retry !== attempt + 1) throw Error(xkmT('diagnostic_errors'));
        showRetry(name, result.retry, dashboard, afterConnect);
        body.retryToken = result.retryToken;
        if (dashboard) {
            await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 3000 : 5000));
        } else {
            if (!cancelRequested) await new Promise(resolve => {
                const timer = setTimeout(resolve, attempt === 0 ? 3000 : 5000);
                wakeRetry = () => { clearTimeout(timer); resolve(); };
            });
            wakeRetry = undefined;
            if (cancelRequested) body.cancel = true;
        }
    }
}

async function checkAfterConnect(name, signal) {
    // Release both router locks between attempts. Never repeat a completed probe.
    const waits = [400, 800, 1200, 1600, 2000];
    for (let attempt = 0; ; attempt++) {
        try {
            return await checkRequest(name, false, true, signal);
        } catch (e) {
            const retryable = e.code === 'live_not_ready' ||
                ['probe_busy', 'manager_busy'].includes(e.code);
            if (!retryable || attempt >= waits.length || cancelRequested) throw e;
            await new Promise(resolve => {
                const timer = setTimeout(resolve, waits[attempt]);
                wakeRetry = () => { clearTimeout(timer); resolve(); };
            });
            wakeRetry = undefined;
            if (cancelRequested) return;
        }
    }
}

function paintProfileTags(row, tags) {
    let group = row.querySelector('.profile-tags');
    if (!tags?.protocol) {
        group?.remove();
        return;
    }
    const key = JSON.stringify(tags);
    if (group?.dataset.tags === key) return;
    if (!group) {
        group = document.createElement('div');
        group.className = 'profile-tags';
        row.querySelector('.name').after(group);
    }
    group.dataset.tags = key;
    group.replaceChildren();
    function add(kind, label) {
        if (!label) return;
        const tag = document.createElement('span');
        tag.className = kind;
        tag.textContent = label;
        group.append(tag);
    }
    add(tags.protocol === 'Hysteria 2' ? 'tag-hy2' : 'tag-vless', tags.protocol);
    add('tag-transport', tags.transport);
    add('tag-security', tags.security);
    if (tags.salamander) add('tag-obfs', 'Salamander');
}

// One target can fail independently of the tunnel. Evaluate every fresh connection.
function vpnReachable(score) {
    if (!score) return false;
    const rounds = score.rounds ?? score.history?.at(-1)?.rounds;
    return score.hits === 9 || (rounds?.length === 3 && rounds.every(n => n >= 2));
}

// Test results inform the user. Only a concurrent operation locks the buttons.
function syncConnectButton(row) {
    const button = row.querySelector('.profile-connect');
    const busy = !!vpnTransition || checking;
    if (button) button.disabled = busy;
    const renew = row.querySelector('.renewVpn17');
    if (renew) {
        renew.disabled = busy;
        renew.hidden = !!vpnTransition?.cancel && vpnTransition.name === row.dataset.profile;
    }
    const cancel = row.querySelector('.cancelVpn17');
    if (cancel) {
        cancel.hidden = !(vpnTransition?.name === row.dataset.profile && vpnTransition.cancel);
        cancel.disabled = cancel.hidden || vpnTransition.cancel.signal.aborted;
    }
}

function enableCheckActions(row, profile) {
    paintProfileTags(row, profile.tags);
    row.dataset.profile = profile.name;

    const btn = row.cells[8].querySelector('button');
    btn.disabled = checking;
    btn.onclick = () => checkProfiles([profile.name]);
    paintCheck(row, profile);

    if (checking) {
        row.querySelectorAll('button:not(.cancelVpn17)').forEach(b => b.disabled = true);
        row.querySelectorAll('input').forEach(i => i.readOnly = true);
    }
}

const checkInterval = 60;
const activeExpiry = 90; // One minute plus the two HTTPS timeouts and Xray startup.

function paintCheck(row, profile) {
    const cell = row.cells[3];
    const delay = row.cells[5];
    const button = row.querySelector('.profile-connect');
    syncConnectButton(row);
    const result = profile.check;
    const score = profile.stability;
    // After failover the primary is inactive, but recovery checks keep running.
    // On equal timestamps keep the more comprehensive stability result.
    const shortCheck = Number.isFinite(result?.checked_at) && typeof result.available === 'boolean' &&
        (!Number.isFinite(score?.at) || result.checked_at > score.at);
    const useTest = !profile.active && score && !shortCheck;
    const passedTest = useTest && vpnReachable(score);
    if (vpnTransition?.name === profile.name) {
        row.classList.add('vpn-pending');
        row.classList.toggle('retrying', !!vpnTransition.retry);
        row.setAttribute('aria-busy','true');
        row.dataset.health = 'checking';
        row.dataset.healthLabel = vpnTransition.message;
        cell.removeAttribute('title');
        const phase = document.createElement('span');
        phase.className = 'vpn-phase';
        phase.textContent = vpnTransition.message;
        cell.replaceChildren(phase);
        delay.removeAttribute('title');
        delay.textContent = '—';
        if (button) button.textContent = vpnTransition.button;
        return;
    }
    if (row.classList.contains('vpn-pending')) {
        row.classList.remove('vpn-pending');
        row.removeAttribute('aria-busy');
        if (button) button.textContent = xkmT(profile.active ? 'disconnect' : 'connect');
    }
    const age = routerNow(profile) - result?.checked_at;
    const ru = document.documentElement.lang === 'ru';
    const dot = document.createElement('span');
    dot.className = 'dot';
    let state = 'unknown';
    let message = xkmT('untested');
    let color = '#99a7b8';

    const manual = manualProbe?.name === profile.name;
    const pending = profile.active && pendingProfile === profile.name;
    const recovery = profile.active && profile.recovery;
    const recovering = recovery && ['waiting','checking'].includes(recovery.status) &&
        [1,2].includes(recovery.attempt) && routerNow(profile) - recovery.at < 60;
    const retry = manual ? manualProbe.retry : pending ? pendingRetry :
        profile.retry || (recovering && recovery.attempt);
    const probing = manual || !!retry;
    row.classList.toggle('retrying', !!retry);
    row.classList.toggle('probing', probing);
    if (probing) {
        state = 'checking';
        message = retry ? retryLabel(retry) : manualProbe.message;
        color = retry ? '#e4b83a' : '#abd3ff';
    } else if (pending) {
        state = 'checking';
        message = ru ? 'Проверяем…' : 'Checking…';
        color = '#e4b83a';
    } else if (useTest && !passedTest) {
        const hits = profile.stability.hits;
        state = hits ? 'unstable' : 'offline';
        message = hits ? (ru ? 'Нестабилен' : 'Unstable') : xkmT('unreachable');
        color = hits ? '#ffc86b' : '#f06464';
    } else if (passedTest) {
        state = 'online';
        message = profile.stability.hits === 9 ? (ru ? 'Стабилен' : 'Stable') : xkmT('reachable');
        color = '#28df71';
        if (Date.now()/1000 - profile.stability.at > 5400) {
            color = '#e4b83a';
            message += xkmT('stale');
        }
    } else if (result?.checked_at && (profile.active || shortCheck)) {
        if (profile.active && (age < 0 || age >= activeExpiry)) {
            message = ru ? 'Данные устарели' : 'Outdated';
        } else {
            state = result.available ? 'online' : 'offline';
            message = xkmT(result.available ? 'reachable' : 'unreachable') + attemptSuffix(result);
            color = result.available ? '#28df71' : '#f06464';
            if (!profile.active && age > 90 * 60) {
                color = '#e4b83a';
                message += xkmT('stale');
            }
        }
    }

    row.dataset.health = state;
    row.dataset.healthLabel = message;
    dot.style.backgroundColor = color;
    if (probing) {
        const phase = document.createElement('span');
        phase.className = 'vpn-phase';
        phase.textContent = message;
        cell.replaceChildren(dot, phase);
    } else {
        // Live state takes precedence over an older isolated test on the active row.
        if (profile.active && state === 'online' && profile.stability?.hits === 9) {
            message = ru ? 'Стабилен' : 'Stable';
        }
        cell.replaceChildren(dot, (profile.active ? xkmT('active_2') : '') + message);
    }
    cell.removeAttribute('title');
    const mode = profile.reconnect;
    if (recovery && !retry && (mode === 'normal' || mode === 'persistent')) {
        const label = document.createElement('small');
        label.style.cssText = 'display:block;margin:4px 0 0 18px;font-size:12px;color:#75dec9';
        const messages = ru ? {
            checking:'Повторная проверка', waiting:'Повтор', restarting:'Переподключение',
            protected:'Перезапуск отложен', deferred:'Условия изменились', restored:'Связь восстановлена',
            retry:'Повтор через минуту', exhausted:'Повторный перезапуск не запланирован', unsupported:'Нужна проверка рабочего Xray'
        } : {
            checking:'Checking again', waiting:'Retry', restarting:'Reconnecting',
            protected:'Restart deferred', deferred:'Conditions changed', restored:'Connection restored',
            retry:'Retry in a minute', exhausted:'No further restart scheduled', unsupported:'Live Xray checks required'
        };
        if (messages[recovery.status]) {
            if (recovery.status !== 'restored') label.style.color='#ffc86b';
            label.textContent = '↻ ' + messages[recovery.status];
            if (recovery.status === 'waiting' && recovery.next > routerNow(profile))
                label.textContent += ' · ' + Math.ceil(recovery.next-routerNow(profile)) + (ru?' с':' s');
            label.className = 'recovery-status';
            cell.appendChild(label);
        }
    }
    delay.removeAttribute('title');
    delay.textContent = '—';
    if (probing) return;
    if (score && (profile.active || useTest)) {
        const {hits, at, latency, retries} = score;
        const label = document.createElement('small');
        label.className = 'stabilityHint17';
        const clock = new Date(at * 1000);
        const summary = ru ? 'Тест стабильности · ' + hits + ' из 9' : 'Stability test · ' + hits + ' of 9';
        label.textContent = summary + ' · ' + clock.toLocaleString(xkmLocale(),
            {day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
        label.title = summary + (retries ? (ru ? ' · Повторов ' : ' · Retries ') + retries : '');
        if (hits < 9) label.style.color='#ffc86b';
        cell.appendChild(label);
        if (passedTest && Number.isFinite(latency)) {
            delay.textContent = xkmNumber(latency) + xkmT('ms');
            delay.title = ru ? 'Медиана успешных коротких запросов' : 'Median of successful short requests';
        }
    }
    if (!profile.active && !shortCheck) return;
    if (!result?.checked_at) return;
    if (state === 'online' && result.latency != null) {
        delay.textContent = xkmNumber(result.latency) + xkmT('ms');
        delay.title = xkmT('https_request_time_through_the_profile');
    }
    const checkedAt = new Date(result.checked_at * 1000);
    const live = result.scope === 'live';
    cell.title = (live ? (document.documentElement.lang === 'ru' ? 'Рабочий Xray · ' : 'Running Xray · ') : xkmT('last_independent_check')) + checkedAt.toLocaleString(xkmLocale());
    const timestamp = document.createElement('small');
    timestamp.style.cssText = 'display:block;margin:5px 0 0 18px;font-size:11px;color:#99a7b8';
    timestamp.textContent = checkedAt.toLocaleString(xkmLocale(), {
        day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'
    });
    if (!profile.active) timestamp.textContent = (ru ? 'Последняя проверка · ' : 'Last check · ') + timestamp.textContent;
    else if (result.scope) timestamp.textContent = (live ? (ru ? 'Рабочий VPN' : 'Live VPN') : (ru ? 'Короткая проверка' : 'Short check')) + ' · ' + timestamp.textContent;
    cell.appendChild(timestamp);
}

async function checkProfiles(names, afterConnect = false, signal) {
    if (checking || switching || !names.length) return;

    checking = true;
    window.panelUI?.sync();
    cancelRequested = false;

    const batch = names.length > 1;

    toolbarButtons[0].disabled = true;
    toolbarButtons[2].disabled = true;

    checkAllButton.disabled = !batch;
    checkAllButton.textContent = batch
        ? xkmT("stop_checking")
        : xkmT("checking");

    const errors = [];
    let available, profiles, issue;

    try {
        for (let i = 0; i < names.length; i++) {
            if (cancelRequested) break;

            const name = names[i];

            const currentRow = Array.from(
                document.querySelectorAll('#profiles tr')
            ).find(row => row.dataset.profile === name);

            const title = currentRow
                ? currentRow.querySelector('.name').value
                : name;

            if (!afterConnect) {
                const count = batch ? ' · ' + (i + 1) + '/' + names.length : '';
                const message = (document.documentElement.lang === 'ru' ? 'Проверяем' : 'Checking') + count + '…';
                manualProbe = {name, message};
                if (currentRow) paintCheck(currentRow, currentRow.profileData);
                showVpnNotice(name, title, message, 'pending');
            }

            for (const row of document.querySelectorAll('#profiles tr')) {
                row.querySelectorAll('button:not(.cancelVpn17)').forEach(b => b.disabled = true);
                row.querySelectorAll('input').forEach(input => input.readOnly = true);

                if (row.dataset.profile === name) {
                    row.cells[8].querySelector('button').textContent =
                        xkmT("checking");
                }
            }

            try {
                if (afterConnect) {
                    if (dashboardRequest) await Promise.race([
                        dashboardRequest.catch(() => {}),
                        new Promise(resolve => signal?.addEventListener('abort', resolve, {once:true}))
                    ]);
                    if (signal?.aborted) break;
                    const result = await checkAfterConnect(name, signal);
                    available = result?.available;
                } else {
                    const prefix = manualProbe.message;
                    await window.panelUI.runStability(name, () => !cancelRequested, label => {
                        const message = prefix + ' · ' + label;
                        manualProbe = {name, message};
                        if (currentRow) paintCheck(currentRow, currentRow.profileData);
                        showVpnNotice(name, title, message, 'pending');
                    });
                }
            } catch (e) {
                issue = e.code;
                errors.push(title + ': ' + e.message);
            }

            manualProbe = null;
            if (!signal?.aborted) await loadProfiles();
        }
    } finally {
        manualProbe = null;
        if (!afterConnect) vpnNotice.replaceChildren();
        if (!signal?.aborted) await window.refreshTrafficNow?.();
        checking = false;
        window.panelUI?.sync();

        toolbarButtons[0].disabled = false;
        toolbarButtons[2].disabled = false;

        checkAllButton.disabled = false;
        checkAllButton.textContent = xkmT("check_all");

        if (!signal?.aborted) profiles = await loadProfiles();
    }

    if (afterConnect) return {available, profiles, errors, issue};
    if (errors.length) {
        await xkmDialog.alert(xkmT("diagnostic_errors") + errors.join('\n'));
    }
}

/* AUTOCHECK */
(() => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = xkmT("automatic_checks");
    button.disabled = true;
    document.querySelector('.toolbar').appendChild(button);

    const ru = document.documentElement.lang === 'ru';
    let enabled;
    async function update(body) {
        try {
            button.disabled=true;
            const response = await fetch('autocheck.cgi', {
                method:body===undefined?'GET':'POST', body, cache:'no-store',
                headers:{'X-XKeen-Manager':'1'}
            });
            if (!response.ok) throw new Error(response.status);
            const data=await response.json();
            enabled=data.enabled;
            button.textContent=ru?'Автопроверка':'Automatic checks';
            button.setAttribute('aria-pressed',String(enabled));
            button.dataset.schedule=data.managed===false?'cron':String(data.interval || 60);
        } catch (e) {
            enabled=undefined;
            button.removeAttribute('aria-pressed');
            delete button.dataset.schedule;
            button.textContent=xkmT('automatic_checks_error');
            if (body!==undefined) xkmDialog.alert(ru?'Не удалось изменить автопроверку. Проверьте состояние ещё раз.':'Could not change automatic checks. Check the status again.');
        } finally {
            button.disabled=false;
        }
    }

    button.onclick=()=>update(enabled===undefined?undefined:enabled?'0':'1');
    window.addEventListener('xkm-auto-refresh',()=>update());
    update();
})();

/* Reading saved results never starts a probe by itself. */
let pendingProfile = '';
let pendingRetry = 0;
let dashboardRequest;
let statusRefreshing = false;
let refreshAfterProbe = false;
let startedMonitoring = false;
let nextRefresh;
let expiryTimer;

function routerNow(profile) {
    return profile.serverTime == null ? Date.now() / 1000 :
        profile.serverTime + (Date.now() - (profile.receivedAt ?? Date.now())) / 1000;
}

function scheduleRefresh(seconds) {
    clearTimeout(nextRefresh);
    if (!document.hidden) {
        nextRefresh = setTimeout(() => refreshCheckStatuses(true), seconds * 1000);
    }
}

function expireActiveStatus() {
    clearTimeout(expiryTimer);
    const row = document.querySelector('#profiles tr.active');
    const profile = row?.profileData;
    if (!profile?.check?.checked_at) return;
    const remaining = profile.check.checked_at + activeExpiry - routerNow(profile);
    if (remaining > 0 && remaining <= activeExpiry) {
        expiryTimer = setTimeout(() => {
            if (row.isConnected && row.profileData === profile) paintCheck(row, profile);
        }, remaining * 1000 + 50);
    }
}

function startActiveChecks(profiles) {
    for (const profile of profiles) profile.receivedAt = Date.now();
    expireActiveStatus();
    if (startedMonitoring) return;
    startedMonitoring = true;
    if (!document.hidden) refreshCheckStatuses(true, profiles);
}

async function readProfiles() {
    const response = await fetch('profiles.cgi', {cache:'no-store', signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error(response.status);
    const profiles = await response.json();
    for (const profile of profiles) profile.receivedAt = Date.now();
    return profiles;
}

async function updateRows(profiles) {
    if (checking || switching) return;
    const byName = new Map(profiles.map(p => [p.name, p]));
    const active = profiles.filter(p => p.active);
    const displayed = [...document.querySelectorAll('#profiles tr.active')];
    if (active.length !== displayed.length || displayed.some(row => !byName.get(row.dataset.profile)?.active)) {
        if (!document.activeElement?.matches('#profiles input')) await loadProfiles();
        return;
    }
    for (const row of document.querySelectorAll('#profiles tr')) {
        const profile = byName.get(row.dataset.profile);
        if (!profile) continue;
        row.profileData = profile;
        paintProfileTags(row, profile.tags);
        paintCheck(row, profile);
    }
    expireActiveStatus();
}

async function refreshCheckStatuses(monitor = false, initial) {
    if (document.hidden) return;
    if (checking || switching || statusRefreshing) {
        if (!monitor && statusRefreshing) refreshAfterProbe = true;
        if (monitor) scheduleRefresh(5);
        return;
    }
    statusRefreshing = true;
    let delay = checkInterval;
    let profiles;
    try {
        profiles = initial || await readProfiles();
        const active = profiles.find(p => p.active);
        if (monitor && active?.dashboardProbeAllowed === false && active.check?.checked_at) {
            // Read the cron result before the previous sample expires.
            const age = routerNow(active) - active.check.checked_at;
            if (age >= 0 && age < activeExpiry) delay = Math.min(checkInterval, Math.max(10, checkInterval + 5 - age));
        }
        if (monitor && active?.dashboardProbeAllowed === true && !active.retry && !document.hidden && !checking && !switching) {
            const age = routerNow(active) - (active.check?.started_at ?? active.check?.checked_at);
            if (age >= 0 && age < checkInterval) {
                delay = Math.max(1, checkInterval - age);
            } else {
                pendingProfile = active.name;
                await updateRows(profiles);
                if (!document.hidden && !checking && !switching) {
                    const started = Date.now();
                    dashboardRequest = checkRequest(active.name, true);
                    const response = await dashboardRequest;
                    if (response.status === 409) delay = 5;
                    else if (response.ok) delay = Math.max(1, checkInterval - (Date.now() - started) / 1000);
                    profiles = await readProfiles();
                }
            }
        }
    } catch (error) {
        console.warn('Status refresh:', error);
    } finally {
        dashboardRequest = undefined;
        pendingProfile = '';
        pendingRetry = 0;
        statusRefreshing = false;
        const tracked = profiles?.find(p => p.active && ['normal','persistent'].includes(p.reconnect));
        if (tracked && (tracked.recovery || tracked.check?.available === false)) delay = Math.min(delay, 4);
        if (profiles?.some(p=>p.retry)) delay = Math.min(delay, 3);
        if (monitor) scheduleRefresh(delay);
        if (profiles) await updateRows(profiles);
        if (refreshAfterProbe) {
            refreshAfterProbe = false;
            await refreshCheckStatuses();
        }
    }
}

document.addEventListener('visibilitychange', () => {
    clearTimeout(nextRefresh);
    if (!document.hidden) refreshCheckStatuses(true);
});
