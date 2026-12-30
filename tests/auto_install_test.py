"""Offline Entware scenarios. Only Xray run -test, jq and OpenSSL run for real."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from manager_install_test import Stand, ROOT, LIVE, WEB, MANAGER, script, snapshot, ad_fixture

IP = "192.168.10.1"
URL = f"https://{IP}:8443/xkeen-manager/"
READY = '\n\ny\n'


def fixture(s):
    opt = s.opt
    shutil.copyfile(s.template, s.work / LIVE)
    s.xkeen[s.work / LIVE] = s.template.read_bytes()
    db = ad_fixture(s)
    shutil.copyfile(db, s.work / LIVE.parents[1] / "dat" / db.name)
    s.xkeen[s.work / LIVE.parents[1] / "dat" / db.name] = db.read_bytes()
    for name in ('etc/init.d', 'var/spool/cron/crontabs', 'lib/lighttpd', 'etc/ssl/certs', 'tmp', 'var/log'):
        (opt / name).mkdir(parents=True, exist_ok=True)
    (opt / 'etc/ssl/certs/ca-certificates.crt').write_bytes(b'local')
    for mod in ('alias', 'auth', 'authn_file', 'openssl', 'cgi'):
        (opt / f'lib/lighttpd/mod_{mod}.so').write_bytes(b'test')
    for cmd in ('nslookup', 'timeout', 'base64', 'readlink', 'nslookup', 'md5sum', 'sha256sum'):
        if not shutil.which(cmd, path=s.env['PATH']):
            script(opt / 'bin' / cmd, 'exit 1')
    script(opt / 'bin/cp', r'''case "$*" in
    *tools/xkm-web.sh*) printf '#!/bin/sh\necho "$1" >> dedicated.calls\n' > "$2";;
    *) exec /usr/bin/cp "$@";;
esac''')
    if os.name == 'nt':
        script(opt / 'bin/chmod', 'test -e "$2"')
    script(opt / 'bin/df', 'echo "disk 90000 100 89900 1% /opt"')
    script(opt / 'bin/ip', f'echo "1: br0 inet {IP}/24 brd 192.168.10.255 scope global br0"')
    script(opt / 'bin/netstat', 'echo "tcp 0 0 0.0.0.0:8444 0.0.0.0:* LISTEN"')
    if not shutil.which("sleep", path=s.env['PATH']):
        script(opt / 'bin/sleep', ':')
    script(opt / 'bin/pidof', '[ "$1" = cron ] && [ -f cron.running ]')
    script(opt / 'etc/init.d/S10cron', '''ENABLED=yes
case "$1" in start) touch cron.running;; stop) rm -f cron.running;; *) exit 4;; esac''')
    if not shutil.which("cmp", path=s.env['PATH']):
        script(opt / 'bin/cmp', 'exec python -c "from pathlib import Path;import sys;sys.exit(Path(sys.argv[-2]).read_bytes()!=Path(sys.argv[-1]).read_bytes())" "$@"')
    script(opt / 'sbin/cron', 'exit 1')
    script(opt / 'bin/crontab', '''file=opt/var/spool/cron/crontabs/root
case "$1" in
 -l) if [ -f "$file" ]; then cat "$file"; else echo "no crontab for root" >&2; exit 1; fi;;
 *) [ ! -f cron-fail ] || exit 1
    cp "$1" "$file"; echo write >> cron.writes
    if [ -f fail-after-write ] && grep -q xkm-auto "$1"; then
        if [ -f concurrent-edit ]; then echo "# concurrent" >> "$file"; fi
        exit 1
    fi;;
esac''')
    script(opt / 'bin/opkg', '''echo "$*" >> packages
case "$1" in
    update) exit 0;;
    install)
        shift
        for pkg in "$@"; do
            case "$pkg" in
                lighttpd)
                    cp mock-lighttpd opt/sbin/lighttpd
                    chmod 755 opt/sbin/lighttpd
                    printf '#!/bin/sh\\nENABLED=yes\\nexit 91\\n' > opt/etc/init.d/S80lighttpd;;
                *) echo "Unexpected dependency $pkg" >&2; exit 8;;
            esac
        done;;
    *) exit 5;;
esac''')
    script(s.work / 'mock-lighttpd', '''test "$1" = -tt
test "$2" = -f
test -s "$3"
[ ! -e invalid-web ]''')
    script(opt / 'bin/curl', r'''case "$*" in
    *-V*) echo "Protocols: https smtp smtps";;
    *https://192.168.10.1:844[35]/xkeen-manager/*)
        case "$*" in
          *--config*) grep -q '^user = "admin:' || exit 1
                      [ ! -e bad-cgi ] || exit 7
                      case "$*" in
                        *failover-notifications.cgi*) printf '{"writable":true}';;
                        *)
                          dest=''
                          while [ "$#" -gt 1 ]; do
                              if [ "$1" = -o ]; then dest=$2; break; fi
                              shift
                          done
                          test -n "$dest" || exit 3
                          case "$*" in
                            *index.html*) echo '<title>XKeen Manager</title>' > "$dest";;
                            *first-run.cgi*) echo '<form id="wizard">' > "$dest";;
                            *routing-profiles-v140.cgi*) echo '{"profiles":[]}' > "$dest";;
                            *routing-v140.cgi*) echo '{"options":{"mode":"foreign"}}' > "$dest";;
                            *sources-v140.cgi*) echo '{"installed":[{}]}' > "$dest";;
                            *profiles.cgi*) echo '[]' > "$dest";;
                            *) exit 13;;
                          esac
                          printf 200;;
                      esac;;
          *--cacert*)
              case "$*" in *--digest*|*--user*|*--config*) exit 92;; esac
              for last do :; done
              echo "$last" >> probes
              case "$last" in
                  */profiles.cgi) [ ! -e bad-auth ] || { printf 200; exit 0; };;
              esac
              printf 401;;
          *) exit 60;;
        esac;;
    *) exit 8;;
esac''')
    s.env['SSH_CONNECTION'] = f'192.168.10.10 2000 {IP} 22'
    s.env['TMPDIR'] = s.work.as_posix()
    return opt / 'var/spool/cron/crontabs/root'


def run(s, *args, answers='y\n', success=True, package=ROOT):
    proc = subprocess.run([s.shell, package / "install.sh", *args], input=answers.encode(),
                          cwd=s.work, env=s.env, capture_output=True, timeout=160)
    log = (proc.stdout + proc.stderr).decode('utf8', 'replace')
    import re
    log = re.sub(r'admin: [a-f0-9]{28}', 'admin: ***', log)
    if not success:
        if (s.work / 'bad-cgi').exists():
            assert 'HTTPS' in log and (s.work/'dedicated.calls').exists(),log[-530:]
        if (s.work / 'cron-fail').exists():
            assert 'crontab' in log and (s.work / 'dedicated.calls').exists(),log[-530:]
        if (s.work / 'bad-auth').exists():
            assert 'HTTPS' in log, log[-500:]
    assert (proc.returncode == 0) == success, (proc.returncode, log[-870:])
    assert not (s.work / 'xkeen-was-called').exists()
    assert snapshot(s.xkeen) == s.xkeen
    return log


def fresh(s):
    cron = fixture(s)
    # A non-managed domain rule must fail before probing all the optional DATs.
    route = s.work / LIVE
    original = route.read_bytes()
    import json
    rules = json.loads(original)
    for rule in rules["routing"]["rules"]:
        if rule.get("domain"):
            rule["domain"] = ["domain:example.org"]
    route.write_bytes(json.dumps(rules).encode())
    s.xkeen[route] = route.read_bytes()
    log = run(s, 'auto', answers=READY, success=False)
    assert '05_routing.json' in log and 'доменных категорий' in log and 'Пропускаю ' not in log, log[-350:]
    route.write_bytes(original)
    s.xkeen[route] = original
    cancelled = run(s, 'auto', answers='\nN\n', success=False)
    assert 'Установить недостающие пакеты Entware?' not in cancelled
    assert 'Порт HTTPS' in cancelled and 'Установка отменена' in cancelled
    assert (s.work / 'packages').read_text().splitlines() == ['update', 'install lighttpd']
    assert not (s.opt / 'etc/xkm-web').exists()
    declined = run(s, 'auto', answers='\n\nN\n', success=False)
    assert 'Пароль сохранён?' in declined and 'Подтвердить адрес панели?' not in declined
    assert not (s.work / WEB).exists() and not (s.work / MANAGER).exists()
    (s.work / WEB).mkdir(parents=True)
    (s.work / MANAGER / 'v140/backend').mkdir(parents=True)
    log = run(s, 'auto', answers=READY)
    assert 'Установить недостающие пакеты Entware?' not in log
    assert "8443" in log and "Подтвердить адрес панели?" not in log
    assert 'Панель проверена по HTTPS' in log and ("Откройте панель: " + URL) in log
    assert URL in log and 'SHA-256' in log
    s.assert_package()
    config = s.opt / 'etc/xkm-web'
    tls = s.opt / 'etc/xkeen-manager-https'
    assert f'server.bind = "{IP}"' in (config / 'conf.d/99-xkeen-manager.conf').read_text()
    assert 'ssl.engine = "enable"' in (config / 'conf.d/zz-xkm-https.conf').read_text()
    assert 'auth.require' in (config / 'lighttpd.conf').read_text()
    assert 'ENABLED=no' in (s.opt / 'etc/init.d/S80lighttpd').read_text()
    assert (s.work / 'cron.running').exists()
    before = snapshot([cron, config/'users', tls/'ca.key', tls/'server.pem', tls/'settings',
                       s.work/'packages', s.work/'cron.writes'])
    for job in ['failover', 'autocheck', 'traffic']:
        assert cron.read_text().count('/' + job + '.sh') == 1
    (s.work / 'probes').write_bytes(b'')
    updated = run(s, 'auto', answers='1\n')
    assert 'Пароль admin' not in updated and 'Панель проверена по HTTPS' not in updated
    probes = (s.work / 'probes').read_text().splitlines()
    for target in ('', 'index.html', 'profiles.cgi', 'routing-v140.cgi', 'sources-v140.cgi',
                   'routing-profiles-v140.cgi', 'failover-notifications.cgi'):
        assert URL + target in probes, target
    assert 'Продолжить?' not in updated and 'Чтобы продолжить' not in updated
    assert 'HTTPS и расписание проверены.' in updated
    assert snapshot(before) == before, [str(k.relative_to(s.work)) for k,v in before.items() if not k.exists() or k.read_bytes()!=v]
    tick = '* * * * * /opt/etc/xkeen-manager/autocheck.sh --tick >/dev/null 2>&1 # xkm-auto'
    old = '0 * * * * /opt/etc/xkeen-manager/autocheck.sh >/dev/null 2>&1 # xkm-auto'
    expected = cron.read_text()
    assert tick in expected
    period = s.work/MANAGER/'autocheck.interval'
    period.write_text('5 30000000\n')
    for cmd in ('update', 'auto'):
        cron.write_text(expected.replace(tick, old))
        run(s, cmd, answers='1\n' if cmd=='auto' else '')
        assert cron.read_text() == expected
        assert period.read_text() == '5 30000000\n'
    print('PASS clean HTTPS-only, dependency, port conflict, managed tick upgrade and repeat')


def remove_auto(s):
    cron = fixture(s)
    keep = b'7 3 * * * /opt/bin/other\n# xkm-auto\n* * * * * /other/traffic.sh >/dev/null 2>&1 # xkm-auto\n'
    cron.write_bytes(keep)
    # A separate test package pins the mock unit; never invoke the host's init scripts.
    package = s.work / 'offline-remove'
    (package / 'tools').mkdir(parents=True)
    for f in ('install.sh', 'tools/auto.sh', 'tools/prompts.sh', 'uninstall.sh', 'install.manifest', 'tools/uninstall-auto.sh'):
        shutil.copyfile(ROOT / f, package / f)

    if os.name == 'nt':
        # The Windows stand uses a stub flock. NTFS cannot rename a directory
        # while Git Bash holds a handle to any of its descendants.
        path = package / 'uninstall.sh'
        text = path.read_text(encoding="utf-8").replace(
            '>>"$prefix/$manager/v140/', '>>"$prefix/var/run/')
        path.write_text(text, encoding='utf-8', newline='\n')

    def remove(answer, status=0, direct=False):
        command = ['uninstall.sh', '--auto'] if direct else ['install.sh', 'auto']
        proc = subprocess.run([s.shell, package / command[0], command[1]], cwd=s.work, env=s.env,
                              input=answer.encode(), timeout=40, capture_output=True)
        log = (proc.stdout + proc.stderr).decode('utf8','replace')
        assert proc.returncode == status, (proc.returncode, log[-500:])
        assert snapshot(s.xkeen) == s.xkeen
        return log

    manager, web = s.work / MANAGER, s.work / WEB
    (manager / 'v140/backend').mkdir(parents=True)
    web.mkdir(parents=True)
    assert 'Пустые каталоги' in remove('', direct=True)
    (manager/'.user-data').write_bytes(b'preserve me')
    run(s, 'auto', answers=READY, success=False)
    assert (manager/'.user-data').read_bytes() == b'preserve me'
    (manager/'.user-data').unlink()
    run(s, 'auto', answers=READY)
    unit = s.opt / 'etc/init.d/S89xkm-web'
    script(unit, 'case "$1" in status) exit 0;; stop|start) echo "$1" >> calls; [ "$1" != stop ] || [ ! -f stop-fail ];; *) exit 88;; esac')
    shutil.copyfile(unit, package / 'tools/xkm-web.sh')
    state = manager / 'profiles-test.json'
    state.write_bytes(b'local profile state\n')
    keys = s.opt / 'etc/xkeen-manager-https'
    conf = s.opt / 'etc/xkm-web'
    stock = s.opt / 'etc/init.d/S80lighttpd'
    before = snapshot([unit,stock,keys/'settings',web/'index.html',state,cron])
    assert 'Выход без изменений' in remove('\n')
    assert 'Выход без изменений' in remove('x\n0\n')
    assert 'Выход без изменений' in remove('')
    assert 'отменено' in remove('2\n\n')
    assert 'отменено' in remove('2\nY\n')
    assert snapshot(before)==before and not (s.work/'calls').exists()
    hint = 'Закройте панель XKeen Manager во всех вкладках браузера и повторите удаление.'
    (s.work/'stop-fail').touch()
    stopped = remove('2\nREMOVE\n',1)
    assert hint in stopped and 'Проверьте состояние панели' not in stopped
    assert snapshot(before)==before and (s.work/'calls').read_text().split()==['stop','start']
    (s.work/'stop-fail').unlink()
    (s.work/'calls').unlink()
    (s.work/'cron-fail').touch()
    assert hint not in remove('2\nREMOVE\n',1)
    assert snapshot(before)==before and (s.work/'calls').read_text().split()==['stop','start']
    (s.work/'cron-fail').unlink()
    script(s.opt/'bin/mv', """case "$1" in */share/www/xkeen-manager) exit 5;; esac
exec /usr/bin/mv "$@" """)
    remove('2\nREMOVE\n',1)
    assert snapshot(before)==before
    (s.opt/'bin/mv').unlink()
    # Removal must work even when Xray and package installation are unavailable.
    binary = s.opt / 'sbin/xray'
    binary.rename(binary.with_suffix('.offline'))
    assert 'Manager удалён' in remove('2\nREMOVE\n')
    binary.with_suffix('.offline').rename(binary)
    assert all(not f.exists() for f in (unit,keys,conf,manager,web))
    assert cron.read_bytes()==keep and stock.read_bytes()==before[stock]
    assert (s.work/'cron.running').exists()
    saved, = (s.opt/'var/backups').glob('xkm-uninstall.*/etc/xkeen-manager/profiles-test.json')
    assert saved.read_bytes()==before[state]
    assert 'не обнаружена' in remove('REMOVE\n', direct=True)
    # The local Windows build used CRLF, while the GitHub tarball uses LF.
    # A changed outbound must still stop installation before any publication.
    tail = s.work / LIVE.parent / "99_xkm-category-tail.json"
    original = tail.read_bytes()
    assert b'blackhole' in original
    tail.write_bytes(original.replace(b'blackhole', b'freedom'))
    s.xkeen[tail] = tail.read_bytes()
    refused = run(s, 'auto', answers=READY, success=False)
    assert tail.name in refused and not web.exists() and not manager.exists()
    crlf = original.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
    tail.write_bytes(crlf)
    s.xkeen[tail] = crlf
    run(s, 'auto', answers=READY)
    assert tail.read_bytes() == crlf
    assert web.joinpath('index.html').is_file() and saved.read_bytes()==before[state]
    print('PASS empty retry, cancel, service and cron rollback, archive, removal and reinstall')


def builtin_alias(s):
    """Retry after Entware installed lighttpd and its config-only alias package."""
    fixture(s)
    web = s.opt / 'sbin/lighttpd'
    shutil.copyfile(s.work / 'mock-lighttpd', web)
    web.chmod(0o755)
    unit = s.opt / 'etc/init.d/S80lighttpd'
    unit.write_bytes(b'#!/bin/sh\nENABLED=no\nexit 91\n')
    (s.opt / 'etc/.xkm-factory-web').touch()
    (s.opt / 'lib/lighttpd/mod_alias.so').unlink()
    conf = s.opt / 'etc/lighttpd/conf.d/30-alias.conf'
    conf.parent.mkdir(parents=True, exist_ok=True)
    conf.write_bytes(b'server.modules += ( "mod_alias" )\n')
    before = snapshot([unit, conf])
    log = run(s, 'auto', answers='\n80\n65536\n8444\n8445\ny\n')
    assert 'Подтвердить адрес панели?' not in log
    assert 'Порт 8444 занят' in log and ':8445/xkeen-manager/' in log
    assert 'lighttpd-mod-alias' not in log and not (s.work / 'packages').exists()
    assert snapshot(before) == before
    assert '"mod_alias"' in (s.opt / 'etc/xkm-web/lighttpd.conf').read_text()
    print('PASS retry with built-in mod_alias, no opkg writes, factory service preserved')


def legacy(s, legacy_path):
    cron = fixture(s)
    # The legacy installer requires all four V2Fly categories, including the two now optional ones.
    db = s.work / LIVE.parents[1] / "dat/geosite_v2fly.dat"
    shutil.copyfile(ROOT / "defaults" / db.name, db)
    s.xkeen[db] = db.read_bytes()
    # BusyBox Entware uses S05crond and the crond applet.
    (s.opt/'sbin/cron').rename(s.opt/'sbin/crond')
    (s.opt/'etc/init.d/S10cron').rename(s.opt/'etc/init.d/S05crond')
    script(s.opt/'bin/pidof', '[ "$1" = crond ] && [ -f cron.running ]')

    run(s, 'install', package=legacy_path, answers='')
    light = s.opt / 'etc/lighttpd'
    conf = light / 'conf.d'
    conf.mkdir(parents=True)
    (light / 'lighttpd.conf').write_text('include "conf.d/*.conf"\n', encoding='ascii')
    (conf / '99-xkeen-manager.conf').write_text(
        f'server.bind = "{IP}"\nserver.port = 8080\nauth.require = ( "/" => ( "require" => "valid-user" ) )\n',
        encoding='ascii', newline='\n')
    (light / 'users').write_bytes(b'fixture')
    shutil.copyfile(s.work / 'mock-lighttpd', s.opt / 'sbin/lighttpd')
    (s.opt / 'sbin/lighttpd').chmod(0o755)
    script(s.opt / 'etc/init.d/S80lighttpd', 'echo "$1" >> web.calls')
    # Run the previous TLS wizard against local service and HTTP doubles.
    wrapper = (s.opt/'bin/curl').read_text()
    script(s.opt/'bin/curl', 'case "$*" in *http://192.168.10.1:8080/xkeen-manager/*) printf 401; exit 0;; esac\n'+wrapper)
    run(s, 'https', answers='\ny\n', package=legacy_path)
    (s.work/'cron.running').touch()
    cron.write_text('7 3 * * * /opt/bin/other\n' + ''.join(
        f'{period} /opt/etc/xkeen-manager/{job}.sh >/dev/null 2>&1\n'
        for period, job in [('* * * * *','failover'),('12 * * * *','autocheck'),('*/3 * * * *','traffic')]),
        encoding='utf8', newline='\n')
    for n in ('failover.json', 'failover-notifications.json', 'routing-profiles.json'):
        (s.work/MANAGER/n).write_bytes(b'{"fixture":true}\n')
    before = snapshot([cron,s.work/'web.calls',*(s.work/MANAGER/n for n in
                       ('failover.json','failover-notifications.json','routing-profiles.json')),
                       *(f for d in (light,s.opt/'etc/xkeen-manager-https') for f in d.rglob('*') if f.is_file())])
    index = s.work / WEB / 'index.html'
    index.write_bytes(index.read_bytes()+b'<!-- old build -->')
    (s.work/'bad-auth').touch()
    run(s, 'auto', answers='1\n', success=False)
    assert index.read_bytes().endswith(b'<!-- old build -->')
    (s.work/'bad-auth').unlink()
    for _ in range(2):
        updated = run(s, 'auto', answers='1\n')
        assert 'Пароль admin' not in updated
        assert 'Чтобы продолжить' not in updated and 'HTTPS и расписание проверены.' in updated
        assert snapshot(before) == before, [str(k.relative_to(s.work)) for k,v in before.items() if not k.exists() or k.read_bytes()!=v]
        assert not any((s.work/f).exists() for f in ('packages','cron.writes','opt/etc/xkm-web'))
        s.assert_package()
    print('PASS upgrade from an earlier version, existing HTTPS and custom cron, repeated upgrade')


def rollback(s):
    cron = fixture(s)
    cron.write_bytes(b'0 0 * * * /opt/bin/other\n')
    (s.work/'cron-fail').touch()
    run(s, 'auto', answers=READY, success=False)
    assert cron.read_bytes() == b'0 0 * * * /opt/bin/other\n'
    for f in ('etc/xkm-web','etc/xkeen-manager-https','etc/init.d/S89xkm-web','share/www/xkeen-manager/index.html'):
        assert not (s.opt/f).exists(),f
    (s.work/'cron-fail').unlink()
    (s.work/'fail-after-write').touch()
    log = run(s, 'auto', answers=READY, success=False)
    assert 'Rollback incomplete' not in log and 'crontab' in log, log[-500:]
    assert cron.read_bytes() == b'0 0 * * * /opt/bin/other\n'
    (s.work/'concurrent-edit').touch()
    log = run(s, 'auto', answers=READY, success=False)
    assert 'Rollback incomplete' in log and 'Cannot verify crontab rollback' in log, log[-500:]
    assert cron.read_bytes().endswith(b'# concurrent\n')
    assert not (s.work/WEB/'index.html').exists()
    print('PASS failures before and after cron write, concurrent edit preserved')

def conflict(s):
    cron = fixture(s)
    shared = s.opt/'etc/lighttpd/lighttpd.conf'
    shared.parent.mkdir(exist_ok=True, parents=True)
    shared.write_bytes(b'# unrelated service\n')
    run(s,'auto',answers=READY,success=False)
    assert shared.read_bytes() == b'# unrelated service\n'
    assert not (s.work/'packages').exists() and not cron.exists()
    assert not (s.work/WEB/'index.html').exists()
    shared.unlink()
    # Abort after startup if a credentialed CGI probe fails, then retry.
    (s.work/'bad-cgi').touch()
    run(s,'auto',answers=READY,success=False)
    assert not cron.exists() and not (s.opt/'etc/xkm-web').exists()
    assert not (s.work/WEB/'index.html').exists()
    (s.work/'bad-cgi').unlink()
    run(s,'auto',answers=READY)
    assert cron.is_file()
    s.assert_package()
    print('PASS unrelated web server preserved, bad CGI rolls back, retry succeeds')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('shell', 'jq', 'xray', 'legacy'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--tools', type=Path, action='append', default=[])
    parser.add_argument('--case', choices=['fresh','remove_auto','builtin_alias','legacy','rollback','conflict'])
    args = parser.parse_args()
    for test in (fresh, remove_auto, builtin_alias, legacy, rollback, conflict):
        if args.case and args.case != test.__name__:
            continue
        with tempfile.TemporaryDirectory(prefix='xkm-auto-') as name:
            s = Stand(Path(name), 'NC-1012' if test is legacy else 'KN-1011', args)
            if test is legacy:
                test(s, args.legacy.resolve())
            else:
                test(s)


if __name__ == '__main__':
    main()
