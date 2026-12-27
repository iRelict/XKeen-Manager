// Settings in 1.7 checks stable releases only, on explicit request.
async function xkmCheckRelease(installed, translate) {
    const unavailable = translate('Не удалось определить версию.', 'Could not determine the version.');
    function parse(tag) {
        const match = typeof tag === 'string' && /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(tag);
        if (!match) throw new Error(unavailable);
        const parts = match.slice(1).map(Number);
        if (!parts.every(Number.isSafeInteger)) throw new Error(unavailable);
        return parts;
    }
    const current = parse(installed);
    let response;
    try {
        response = await fetch('https://api.github.com/repos/iRelict/XKeen-Manager/releases/latest', {
            credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
            signal: AbortSignal.timeout(10000)
        });
    } catch {
        throw new Error(translate('Не удалось связаться с GitHub. Повторите попытку.', 'Could not reach GitHub. Try again.'));
    }
    if (!response.ok) throw new Error('GitHub · HTTP ' + response.status);
    const release = await response.json().catch(() => null);
    if (!release || release.draft || release.prerelease) throw new Error(unavailable);
    const latest = parse(release.tag_name);
    const diff = latest.findIndex((value, index) => value !== current[index]);
    const newer = diff >= 0 && latest[diff] > current[diff];
    const message = newer ? translate('Доступно обновление', 'Update available')
                          : translate('Новых версий нет', 'No newer release');
    return message + ' · GitHub ' + release.tag_name;
}
