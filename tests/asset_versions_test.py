"""Offline release and router checks, including two builds of the same version."""
import hashlib
import io
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import build_release as release

WEB = Path(release.WEB)
HELPER = ROOT / 'opt/etc/xkeen-manager/asset-versions.sh'
PAGES = ('index.html', 'index-v140.html', 'first-run.html')


def check(folder, page):
    text = (folder / page).read_bytes()
    refs = re.findall(rb'(?:src|href)="([^"]+\.(?:js|css))([^"]*)"', text)
    assert refs
    for name, query in refs:
        digest = hashlib.sha256((folder / name.decode()).read_bytes()).hexdigest()[:16]
        assert query == ('?v=' + digest).encode(), (page, name, query)
    return dict(refs)


def build(tmp, change=None):
    # Exercise build() with a local, in-memory source archive, without making tags.
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode='w') as archive:
        for path in [ROOT/'install.sh', ROOT/'uninstall.sh', ROOT/'install.manifest',
                     ROOT/'HTTPS.md', ROOT/'Trust-XKeen.ps1',
                     *(ROOT/'docs/https').glob('*'), *(ROOT/'tools').glob('*.sh'),
                     ROOT/'defaults/sources.txt', *(ROOT/'opt').rglob('*')]:
            if not path.is_file():
                continue
            data = path.read_bytes()
            if path.name == change:
                data += b'\n/* hotfix */\n'
            info = tarfile.TarInfo(path.relative_to(ROOT).as_posix())
            info.size, info.mtime = len(data), 1800000000
            archive.addfile(info, io.BytesIO(data))
    with patch.object(release, 'git', side_effect=[b'f'*40, buf.getvalue(), b'zip']):
        release.build('v2.4.2', tmp)
    with tarfile.open(tmp/'xkeen-manager-v2.4.2.tar.gz') as archive:
        for item in archive:
            if item.name.startswith(release.WEB) and item.name.endswith(('.html','.js','.css')):
                (tmp/Path(item.name).name).write_bytes(archive.extractfile(item).read())
                assert item.mtime == 1800000000
    assert b'class="manager-version">v2.4.2<' in (tmp/'index.html').read_bytes()
    return {p:check(tmp,p) for p in PAGES}


def test(tmp):
    first = build(tmp)
    second = build(tmp, 'panel.js')
    for page in PAGES:
        changed = {k for k in first[page] if first[page][k]!=second[page][k]}
        assert changed == (set() if page=='first-run.html' else {b'panel.js'})
    def stage():
        subprocess.run(['sh', HELPER, tmp], check=True)
    snapshots = {p:(tmp/p).read_bytes() for p in PAGES}
    stage()
    assert all((tmp/p).read_bytes()==snapshots[p] for p in PAGES)
    # First-run install: real panel is hidden under panel-ready.html.
    shutil.copyfile(tmp/'index.html',tmp/'panel-ready.html')
    shutil.copyfile(tmp/'first-run.html',tmp/'index.html')
    with (tmp/'panel.css').open('ab') as out:
        out.write(b'\n/* local CSS */\n')
    with (tmp/'locale-ru.js').open('ab') as out:
        out.write(b'\n/* local locale */\n')
    stage()
    ready = check(tmp,'panel-ready.html')
    assert ready == check(tmp,'index-v140.html')
    assert check(tmp,'index.html')==check(tmp,'first-run.html')
    assert {k for k in ready if ready[k]!=second['index.html'][k]}=={b'panel.css',b'locale-ru.js'}
    pages = [tmp/p for p in (*PAGES,'panel-ready.html')]
    before = [p.read_bytes() for p in pages]
    (tmp/'first-run.js').write_bytes(b'changed')
    (tmp/'panel.js').unlink()
    proc = subprocess.run(['sh',HELPER,tmp],capture_output=True)
    assert proc.returncode and b'panel.js' in proc.stderr,proc.stderr
    assert before==[p.read_bytes() for p in pages]
    assert not list(tmp.glob('.xkm-assets.*'))
    print('PASS same-tag releases, local updates, first run, stable URLs, missing-file guard')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as work:
        test(Path(work))
