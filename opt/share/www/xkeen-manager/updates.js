(() => {
    'use strict';
    const get = id => document.getElementById('release-' + id);
    const button = get('check');
    if (!button) return;

    const en = xkmLocale().startsWith('en');
    const t = (ru, english) => en ? english : ru;
    const dialog = get('info');
    const result = get('result');
    const link = get('link');
    const releases = link.href;
    const installed = button.querySelector('.manager-version').textContent.trim();

    // A final release follows all RCs with the same major, minor and patch.
    function version(tag) {
        const match = /^v(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/.exec(tag);
        if (!match) return null;
        const parts = match.slice(1).map(n => n === undefined ? Infinity : Number(n));
        return parts.slice(0, 3).every(Number.isSafeInteger) &&
            (match[4] === undefined || Number.isSafeInteger(parts[3])) ? parts : null;
    }

    function newer(a, b) {
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return a[i] > b[i];
        }
        return false;
    }

    const current = version(installed);
    // GitHub published this numbered candidate on the stable channel.
    function isPreview(tag, parts) {
        return tag !== 'v1.6.18-rc.6' && Number.isFinite(parts[3]);
    }
    const preview = current && isPreview(installed, current);
    const action = t('Проверить обновления', 'Check for updates');
    const all = t('Все выпуски на GitHub', 'All releases on GitHub');
    const automatic = get('auto');
    const day = 24 * 60 * 60 * 1000;
    const cacheKey = 'xkm.release.last';
    const preference = 'xkm.release.auto';
    get('auto-label').textContent = t('Проверять обновления на GitHub раз в сутки при открытии панели',
                                     'Check GitHub for updates once a day when opening the panel');

    function indicate(tag) {
        const label = tag ? t('Доступно обновление ', 'Update available: ') + tag : action;
        get('icon').textContent = tag ? '↑' : '↻';
        button.classList.toggle('available', Boolean(tag));
        button.title = label;
        button.setAttribute('aria-label', installed + ' · ' + label);
    }

    function remember(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch {
            automatic.checked = false;
            automatic.disabled = true;
        }
    }

    indicate(null);
    get('title').textContent = t('Обновления XKeen Manager', 'XKeen Manager updates');
    get('close').textContent = t('Закрыть', 'Close');
    get('mode').textContent = t('Установлена ', 'Installed: ') + installed +
        (preview ? t('. Проверяем стабильные и предварительные версии.', '. Checking stable and preview releases.')
                 : t('. Проверяем стабильные версии.', '. Checking stable releases.'));

    let pending;
    function check() {
        if (!pending) pending = requestReleases().finally(() => { pending = null; });
        return pending;
    }

    async function requestReleases() {
        link.href = releases;
        link.textContent = all;
        if (!current) {
            result.textContent = t('Не удалось определить установленную версию.', 'Could not identify the installed version.');
            return;
        }
        result.textContent = t('Проверяю выпуски на GitHub…', 'Checking GitHub releases…');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
            const response = await fetch('https://api.github.com/repos/iRelict/XKeen-Manager/releases?per_page=100', {
                credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
                cache: 'no-store', signal: controller.signal
            });
            if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
                result.textContent = t('Достигнут лимит запросов GitHub. Повторите позже.', 'GitHub request limit reached. Try again later.');
                return;
            }
            if (!response.ok) throw new Error();
            const list = await response.json();
            let best = null;
            for (const release of list) {
                if (!release || release.draft !== false || typeof release.tag_name !== 'string') continue;
                const parts = version(release.tag_name);
                if (!parts || release.prerelease !== isPreview(release.tag_name, parts)) continue;
                if (release.prerelease && !preview) continue;
                if (!best || newer(parts, best.parts)) best = {parts, tag: release.tag_name};
            }
            const available = best && newer(best.parts, current) ? best.tag : null;
            indicate(available);
            remember(cacheKey, JSON.stringify({time: Date.now(), installed, available}));
            if (!best) {
                result.textContent = t('Подходящих выпусков на GitHub пока нет.', 'No matching releases on GitHub yet.');
            } else if (available) {
                result.textContent = (!isPreview(best.tag, best.parts)
                    ? t('Доступна стабильная версия ', 'Stable release available: ')
                    : t('Доступна предварительная версия ', 'Preview release available: ')) + best.tag;
                link.href = releases + '/tag/' + best.tag;
                link.textContent = t('Открыть выпуск и команду для SSH', 'View release and SSH command');
            } else {
                result.textContent = t('Новых версий нет.', 'No newer version available.');
            }
        } catch {
            result.textContent = t('Не удалось проверить обновления. Проверьте доступ к GitHub или откройте список выпусков.',
                                   'Update check failed. Check your connection or open the release list.');
        } finally {
            clearTimeout(timer);
        }
    }

    button.onclick = () => {
        if (!dialog.open) dialog.showModal();
        return check();
    };
    automatic.onchange = () => remember(preference, automatic.checked ? 'on' : 'off');

    function checkOnOpen() {
        if (!current || document.hidden || pending) return;
        let last;
        try {
            automatic.checked = localStorage.getItem(preference) !== 'off';
            if (!automatic.checked) return;
            last = JSON.parse(localStorage.getItem(cacheKey));
        } catch {
            automatic.checked = false;
            automatic.disabled = true;
            return;
        }
        const age = last && Date.now() - last.time;
        if (last && last.installed === installed && age >= 0 && age < day) {
            const parts = typeof last.available === 'string' && version(last.available);
            if (parts && (preview || !isPreview(last.available, parts)) && newer(parts, current)) indicate(last.available);
            return;
        }
        remember(cacheKey, JSON.stringify({time: Date.now(), installed}));
        if (automatic.checked) check();
    }

    checkOnOpen();
    document.addEventListener('visibilitychange', checkOnOpen);
})();
