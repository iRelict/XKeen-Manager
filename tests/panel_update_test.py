"""Offline panel update and rollback test on Linux, using the installer fixture."""
import argparse
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
import time

from manager_install_test import Stand, write_assets, read, AD_REFS, LOYAL_REF, ROOT, WEB, script, snapshot


def exercise(work, args):
    stand = Stand(work, 'KN-1011', args)
    refs = AD_REFS | {LOYAL_REF}
    for line in (ROOT / 'defaults/sources.txt').read_text().splitlines():
        refs.add('ext:'+line.split()[0]+':test')
    write_assets(work, read(stand.template), stand.catalog + [{'ref': r} for r in sorted(refs)])
    stand.xkeen = snapshot(stand.xkeen)
    script(stand.opt / 'bin/curl', 'exit 1')
    stand.run('install', stand.template)
    def installed(version):
        for page in ('index.html', 'index-v140.html'):
            target = work / WEB / page
            target.write_bytes(re.sub(b'class="manager-version">[^<]+', b'class="manager-version">'+version.encode(), target.read_bytes()))
    installed('v1.7.1')
    opt = stand.opt
    for folder in ('tmp', 'var/run', 'var/log'):
        (opt / folder).mkdir(parents=True, exist_ok=True)
    alias = f'/proc/{os.getpid()}/cwd/opt/'
    scripts = [WEB / 'update.cgi', Path('opt/etc/xkeen-manager/release.sh'), WEB / 'profiles.cgi']
    for path in scripts:
        file = work / path
        file.write_bytes(file.read_bytes().replace(b'/opt/', alias.encode()))
    script(opt / 'bin/curl', """
while [ "$1" != -o ]; do shift; done
echo "$3" >> "$FAKE/calls"
case "$3" in
    https://api.github.com/repos/iRelict/XKeen-Manager/releases/latest) cp "$FAKE/meta" "$2" ;;
    https://github.com/iRelict/XKeen-Manager/releases/download/v1.7.2/xkeen-manager-v1.7.2.tar.gz) cp "$FAKE/package" "$2" ;;
    *) exit 1 ;;
esac
""")
    tag = 'v1.7.2'

    def package(broken=False, short_wait=False):
        with tarfile.open('package', 'w:gz', format=tarfile.USTAR_FORMAT) as tar:
            paths = [Path('install.sh'), Path('install.manifest')]
            paths.extend(p for p in (ROOT / 'opt').rglob('*') if p.is_file())
            for path in paths:
                file = ROOT / path
                rel = file.relative_to(ROOT)
                data = (work / rel if rel in scripts else file).read_bytes()
                if short_wait and rel.name == 'install.sh':
                    assert b'lock_wait=120' in data
                    data = data.replace(b'lock_wait=120', b'lock_wait=2')
                if rel.name in ('index.html', 'index-v140.html'):
                    data = re.sub(b'class="manager-version">[^<]+', b'class="manager-version">v1.7.2', data)
                if broken and rel == WEB / 'profiles.cgi':
                    data = b'#!/bin/sh\nexit 1\n'
                info = tarfile.TarInfo(rel.as_posix())
                info.size = len(data)
                info.mode = 0o755
                tar.addfile(info, io.BytesIO(data))
        digest = hashlib.sha256(Path('package').read_bytes()).hexdigest()
        Path('meta').write_text(json.dumps(dict(draft=False, prerelease=False, tag_name=tag,
            assets=[dict(name='xkeen-manager-'+tag+'.tar.gz', state='uploaded', digest='sha256:'+digest)])))
        return dict(tag=tag, digest=digest, confirmed=True)

    def call(query='', body=None, code=200, https='on'):
        data = json.dumps(body) if body else ''
        env = dict(stand.env, HTTPS=https, REQUEST_METHOD='POST' if data else 'GET',
                   QUERY_STRING=query, CONTENT_LENGTH=str(len(data)), FAKE=str(work))
        out = subprocess.check_output(['sh', work / scripts[0]], env=env, input=data, text=True, timeout=30)
        assert out.startswith(f'Status: {code} '), out
        return json.loads(out.split('\n\n')[1])

    def wait(job, expected):
        for _ in range(800):
            time.sleep(.25)
            state = opt / 'var/run/xkm-update.json'
            if not state.exists():
                continue
            result = json.loads(state.read_text())
            if result['job'] == job and (result['stage'] == expected or
                    result['stage'] not in ('checking','downloading','waiting','installing')):
                break
        assert call('status') == dict(job=job, stage=expected, tag=tag), (opt/'var/log/xkm-update.log').read_text()
        print(expected, flush=True)

    def run(body, expected):
        wait(call(body=body, code=202)['job'], expected)

    # Local opt-in state and a private consumer live outside the manifest.
    outbox = opt / "var/xkeen-manager-switches"
    outbox.mkdir(mode=0o700)
    consumer = opt / "etc/local-consumer"
    consumer.mkdir()
    (outbox / "sequence").write_text("1800000000\n")
    (outbox / "1800000000.event").write_text('[1800000000,1800000000,"backup","a","b"]\n')
    (consumer / "reader.sh").write_text("#!/bin/sh\nexit 0\n")
    local_files = snapshot([*outbox.iterdir(), *consumer.iterdir()])
    body = package()
    assert call('daily') == call('daily') == call('manual')
    assert len(Path('calls').read_text().splitlines()) == 2
    call(body=body, code=403, https='off')
    call(body=dict(body, confirmed=False), code=400)
    before = snapshot([work / WEB / 'index.html', work / WEB / 'profiles.cgi'])
    Path('package').write_bytes(b'corrupt')
    run(body, 'integrity')
    run(package(True), 'rolledback')
    assert before == snapshot(before)
    assert local_files == snapshot(local_files)
    manager = opt / 'var/run/xkeen-manager.flock'
    failover = opt / 'var/run/xkeen-manager-failover.flock'
    with manager.open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        stand.run('update', error='Another manager operation is running')
        run(package(short_wait=True), 'busy')
        assert before == snapshot(before)
        assert not list((opt / 'tmp').glob('xkm-install.*'))

    # Failover needs the manager lock to finish. A waiting installer must
    # release it and continue the same job without a second package download.
    body = package()
    downloads = Path('calls').read_text().count('/download/')
    with failover.open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        job = call(body=body, code=202)['job']
        wait(job, 'waiting')
        call(body=body, code=409)
        assert before == snapshot(before)
        with manager.open('a') as other:
            fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
    wait(job, 'done')
    assert Path('calls').read_text().count('/download/') == downloads + 1
    assert tag in (work / WEB / 'index.html').read_text()
    for local in (tag, 'v1.7.3-dev1', 'v1.7.2-beta', 'v1.07.2-rc.1'):
        installed(local)
        count = Path('calls').read_text().count('/download/')
        run(package(), 'failed')
        assert Path('calls').read_text().count('/download/') == count
    for local in (tag+'-dev11', tag+'-rc.1'):
        installed(local)
        run(package(), 'done')
        assert f'class="manager-version">{tag}</span>' in (work / WEB / 'index.html').read_text()
    assert snapshot(stand.xkeen) == stand.xkeen
    assert local_files == snapshot(local_files)
    assert "/opt/var/xkeen-manager-switches" in (opt / "etc/xkeen-manager/failover.sh").read_text()
    assert len(list((opt / 'var/backups').glob('xkm-panel.*/manifest'))) == 4


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--jq', type=Path, required=True)
    parser.add_argument('--xray', type=Path, required=True)
    parser.set_defaults(shell=Path('/bin/sh'), tools=[])
    args = parser.parse_args()
    args.jq, args.xray = args.jq.resolve(), args.xray.resolve()
    with tempfile.TemporaryDirectory(dir=ROOT.parent) as tmp:
        os.chdir(tmp)
        try:
            exercise(Path(tmp), args)
        finally:
            os.chdir(ROOT)
