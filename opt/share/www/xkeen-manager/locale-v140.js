const {xkmT, xkmLocale, xkmNumber, xkmApiMessage} = (() => {
    const key = 'xkm-language';
    const locales = window.xkmLocales;
    const valid = value => value === 'ru' || value === 'en';
    const url = new URL(location.href);
    const explicit = url.searchParams.get(key);
    let preferred;
    try {
        preferred = localStorage.getItem(key);
    } catch (_) {
        // The URL also carries the selection when storage is unavailable.
    }
    const language = valid(explicit) ? explicit : valid(preferred) ? preferred : 'ru';
    const messages = locales[language];
    const apiKeys = new Map(Object.entries(locales.ru).map(([id, value]) => [value, id]));
    const translate = id => messages[id] ?? locales.ru[id] ?? id;
    const locale = () => language === 'ru' ? 'ru-RU' : 'en-US';
    const number = (value, options) => Number(value).toLocaleString(locale(), options);
    const apiMessage = value => language === 'en' && apiKeys.has(value) ? translate(apiKeys.get(value)) : value;

    document.documentElement.lang = language;
    for (const element of document.querySelectorAll('[data-i18n]')) {
        element.textContent = translate(element.dataset.i18n);
    }

    const picker = document.getElementById(key);
    if (picker) {
        picker.value = language;
        picker.onchange = async () => {
            const next = picker.value;
            if (!valid(next) || next === language) return;
            if (!await xkmDialog.confirm(translate('language_reload'))) {
                picker.value = language;
                return;
            }
            let saved = false;
            try {
                localStorage.setItem(key, next);
                saved = localStorage.getItem(key) === next;
            } catch (_) {
                // Storage can be disabled or full.
            }
            if (!saved) url.searchParams.set(key, next);
            else url.searchParams.delete(key);
            if (url.href === location.href) location.reload();
            else location.replace(url.href);
        };
    }

    return {xkmT: translate, xkmLocale: locale, xkmNumber: number, xkmApiMessage: apiMessage};
})();
