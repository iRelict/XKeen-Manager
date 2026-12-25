(() => {
    'use strict';
    const get = id => document.getElementById('ca-' + id);
    const open = get('open');
    if (!open) return;
    const en = xkmLocale().startsWith('en');
    const t = (ru, english) => en ? english : ru;
    const dialog = get('info');
    const status = get('status');
    const create = get('get');
    const hash = get('sha');
    const guide = get('guide');
    let download;
    get('title').textContent = t('Сертификат HTTPS', 'HTTPS certificate');
    get('intro').textContent = t(
        'В Windows обычно достаточно одного импорта для текущего пользователя. Chrome и Firefox 120+ используют доверенные сертификаты Windows по умолчанию. Сначала выполните на роутере в SSH-терминале:',
        'On Windows, you normally only need to install the certificate once for your account. Chrome and Firefox 120+ trust local Windows roots by default. Run this command in an SSH terminal on your router to verify the certificate.');
    get('close').textContent = t('Закрыть', 'Close');
    create.textContent = t('Скачать сертификат .cer', 'Download certificate .cer');
    function step(text) {
        const item = document.createElement('li');
        item.textContent = text;
        guide.append(item);
        return item;
    }
    const compare = step(t(
        'Скачайте файл .cer и выполните команду в PowerShell на компьютере. Сравните результат с отпечатком из SSH, игнорируя двоеточия и регистр букв. Если отпечатки отличаются, остановитесь.',
        'Download the .cer file and run this command in PowerShell on your PC. Compare it with the fingerprint from SSH, ignoring colons and letter case. Stop if they differ.'));
    const cmd = document.createElement('pre');
    cmd.textContent = 'Get-FileHash -LiteralPath "$env:USERPROFILE\\Downloads\\XKeen-Manager-CA.cer" -Algorithm SHA256 | Select-Object -ExpandProperty Hash';
    compare.append(cmd);
    const install = step(t(
        'Только если отпечатки совпали, выполните в PowerShell вторую команду и подтвердите установку. Она добавит сертификат в «Доверенные корневые центры сертификации» текущего пользователя Windows. Это даст доверие сайтам, подписанным этим центром.',
        'Only if the fingerprints match, run this second command in PowerShell and confirm the import. It adds the certificate to Trusted Root Certification Authorities for the current Windows user. This trusts sites signed by this authority.'));
    const importCmd = document.createElement('pre');
    importCmd.textContent = 'certutil.exe -user -addstore Root "$env:USERPROFILE\\Downloads\\XKeen-Manager-CA.cer"';
    install.append(importCmd);
    step(t('Перезапустите браузер и откройте панель по HTTPS. Если предупреждение исчезло, всё готово.',
           'Restart your browser and open the panel via HTTPS. If the warning is gone, you’re done.'));
    const help = document.createElement('p');
    help.textContent = t('Если предупреждение осталось, проверьте настройки браузера: ',
                         'If the warning persists, check certificate trust: ');
    for (const [label, href] of [
        ['Google Chrome', 'https://chromium.googlesource.com/chromium/src/+/main/net/data/ssl/chrome_root_store/faq.md#how-does-the-chrome-certificate-verifier-integrate-with-platform-trust-stores-for-local-trust-decisions'],
        ['Firefox', 'https://support.mozilla.org/' + (en ? 'en-US' : 'ru') + '/kb/automatically-trust-third-party-certificates']
    ]) {
        const link = document.createElement('a');
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = label;
        if (label === 'Firefox') help.append(' · ');
        help.append(link);
    }
    guide.after(help);
    function clear() {
        if (download) URL.revokeObjectURL(download);
        download = null;
        create.disabled = true;
        hash.hidden = true;
    }
    dialog.onclose = clear;
    open.onclick = async () => {
        if (dialog.open) return;
        clear();
        dialog.showModal();
        status.textContent = t('Проверяю сертификат панели…','Checking the panel certificate…');
        const generation = Symbol();
        dialog.requestId = generation;
        const current = () => dialog.open && generation === dialog.requestId;
        try {
            if (location.protocol !== 'https:') throw new Error();
            const r = await fetch('certificate.cgi', {cache:'no-store', credentials:'same-origin', redirect:'error',
                headers:{'X-XKeen-Manager':'1'}});
            if (!r.ok || r.headers.get('Content-Type')?.split(';')[0] !== 'application/pkix-cert') throw new Error();
            const bytes = await r.arrayBuffer();
            if (bytes.byteLength<128 || bytes.byteLength>65536 || new Uint8Array(bytes)[0]!==48) throw new Error();
            const fp = window.crypto?.subtle ? await crypto.subtle.digest('SHA-256',bytes) : null;
            if (!current()) return;
            if (fp) {
                hash.textContent = Array.from(new Uint8Array(fp), b => b.toString(16).padStart(2,'0')).join(':').toUpperCase();
                hash.hidden = false;
            }
            status.textContent = t('SHA-256 корневого сертификата для сравнения с выводом в SSH-терминале:', 'Compare the SHA-256 with the fingerprint in the SSH terminal.');
            download = URL.createObjectURL(new Blob([bytes],{type:'application/pkix-cert'}));
            create.disabled = false;
        } catch {
            if (current()) status.textContent = t('Сертификат недоступен. Проверьте адрес и срок действия через sh install.sh https check в каталоге установщика.',
                'Certificate unavailable. Check the address and validity using sh install.sh https check in the installer directory.');
        }
    };
    create.onclick = () => {
        if (!download) return;
        const a = document.createElement('a');
        a.href = download;
        a.download = 'XKeen-Manager-CA.cer';
        a.click();
    };
})();
