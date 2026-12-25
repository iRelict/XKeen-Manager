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
    const preview = current && Number.isFinite(current[3]);
    const action = t('Проверить обновления', 'Check for updates');
    const all = t('Все выпуски на GitHub', 'All releases on GitHub');
    button.title = action;
    button.setAttribute('aria-label', installed + ' · ' + action);
    get('title').textContent = t('Обновления XKeen Manager', 'XKeen Manager updates');
    get('close').textContent = t('Закрыть', 'Close');
    get('mode').textContent = t('Установлена ', 'Installed: ') + installed +
        (preview ? t('. Проверяем стабильные и предварительные версии.', '. Checking stable and preview releases.')
                 : t('. Проверяем стабильные версии.', '. Checking stable releases.'));

    button.onclick = async () => {
        if (button.disabled) return;
        link.href = releases;
        link.textContent = all;
        dialog.showModal();
        if (!current) {
            result.textContent = t('Не удалось определить установленную версию.', 'Could not identify the installed version.');
            return;
        }
        button.disabled = true;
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
                if (!parts || release.prerelease !== Number.isFinite(parts[3])) continue;
                if (release.prerelease && !preview) continue;
                if (!best || newer(parts, best.parts)) best = {parts, tag: release.tag_name};
            }
            if (!best) {
                result.textContent = t('Подходящих выпусков на GitHub пока нет.', 'No matching releases on GitHub yet.');
            } else if (newer(best.parts, current)) {
                result.textContent = (best.parts[3] === Infinity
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
            button.disabled = false;
        }
    };
})();
