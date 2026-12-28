"Linux, jq and flock. Exercise the real CGI and counter in a disposable tree."
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
web = root / 'opt/share/www/xkeen-manager'
with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
    base = Path(tmp)
    for folder in ('opt/etc/xray', 'opt/etc/xkeen-manager', 'opt/var/run', 'opt/etc/init.d', 'run'):
        (base / folder).mkdir(parents=True)
    meta = base / 'opt/etc/xkeen-manager/meta.json'
    meta.write_text('{"profiles":{},"order":["2"]}')
    config = {'outbounds': [{'protocol': 'vless'}]}
    backup = base / 'opt/etc/xray/04_outbounds_2.bak'
    backup.write_text(json.dumps(config))
    cgi = re.sub('^export PATH=.*$', '', (web / 'configs.cgi').read_text(), flags=re.M)
    cgi = cgi.replace('/opt/', '/proc/self/cwd/opt/')

    def post(title, cfg=config, **fields):
        body = json.dumps(dict(action='restore-meta', name='2', title=title,
                               comment='Комментарий', config=cfg, **fields)).encode()
        env = dict(os.environ, REQUEST_METHOD='POST', REMOTE_USER='admin',
                   HTTP_X_XKEEN_MANAGER='1', XKM_ALLOWED_HOST='router',
                   HTTP_HOST='router', CONTENT_LENGTH=str(len(body)))
        return subprocess.check_output(['sh', '-c', cgi], input=body, cwd=tmp, env=env)

    assert b'409 Conflict' in post('Wrong', {'outbounds': [{}]})
    assert b'restored' in post('🇩🇪 Германия 2')
    assert b'unchanged' in post('Replacement')
    assert json.loads(meta.read_text()) == dict(order=['2'], profiles={
        '2': dict(title='🇩🇪 Германия 2', comment='Комментарий')})
    assert b'409 Conflict' in post('Bad mode', reconnect='bad')
    assert b'restored' in post('Same', reconnect='persistent')
    assert b'unchanged' in post('Same', reconnect='normal')
    assert json.loads(meta.read_text())['profiles']['2']['reconnect']=='persistent'
    assert json.loads(backup.read_text()) == config
    print('PASS restore, conflict, preservation, repeat import')

    manual = (root / 'uninstall.sh').read_text()
    auto = (root / 'tools/uninstall-auto.sh').read_text()
    for path in ('uninstall.sh', 'tools/uninstall-auto.sh', web / 'configs.cgi'):
        subprocess.run(['sh', '-n', root / path], check=True)
    for script in (manual, auto):
        assert script.index('\nsave_ad_stats\n') < script.index('mv ', script.index('\nsave_ad_stats\n')) < script.index('\ndetach_ad_stats\n')
    tool = Path('opt/etc/xkeen-manager/v140/backend/ad-stats.sh')
    target = base / 'pkg' / tool
    target.parent.mkdir(parents=True)
    # The fixture runs as an ordinary user on a Windows-mounted volume.
    target.write_text((root / tool).read_text().replace('/opt/', '/proc/self/cwd/opt/')
                      .replace('/tmp/xkm-adstats-v2', '/proc/self/cwd/run')
                      .replace('private_run || exit 1', 'true'))
    (base / 'opt/etc/init.d/S05xkeen').write_text('# XKM-AD-STATS BEGIN\n')
    (base / 'run/count').write_text('107\n')
    (base / 'run/since').write_text('456 7\n')
    (base / 'opt/etc/xkeen-manager/ad-stats.total').write_text('1 456\n')
    save = manual[manual.index('save_ad_stats()'):manual.index('detach_ad_stats()')]
    subprocess.run(['sh', '-ec', save.replace('= /opt ]', '= opt ]') +
                    '\nprefix=opt; package=pkg; save_ad_stats\nmv opt/etc/xkeen-manager archived'],
                   cwd=tmp, check=True)
    assert (base / 'archived/ad-stats.total').read_text() == '100 456\n'
    print('PASS uninstall counter snapshot before archive')
