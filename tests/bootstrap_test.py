"""Offline test of the actual one-line release command, including both hash gates."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
import build_release as release


def main(shell):
    with tempfile.TemporaryDirectory(prefix='xkm-one-') as name:
        work = Path(name)
        # Present only the local candidate to the packaging logic. No refs are changed.
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive, mode='w') as bundle:
            files = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0')
            for path in set(files + ['opt/etc/xkeen-manager/asset-versions.sh', 'tools/auto.sh', 'tools/xkm-web.sh', 'tools/bootstrap.sh']):
                if path and (ROOT/path).is_file():
                    bundle.add(ROOT/path, arcname=path)
        release.git = lambda *a: (b'f'*40 if a[0]=='rev-parse' else archive.getvalue())
        tag = 'v1.7.0'
        prefix = 'xkeen-manager-' + tag
        release.build(tag, work)
        setup = work / (prefix + '-setup.sh')
        package = work / (prefix + '.tar.gz')
        command = (work / (prefix + '-command.txt')).read_text('utf8').strip()
        assert len(command.encode('ascii')) <= 480, 'SSH console truncation risk'
        assert command.count('https://github.com/') == 1
        assert command.startswith('sh -c ') and '\n' not in command and tag in command
        for f, source in ((setup, command), (package, setup.read_text('utf8'))):
            assert hashlib.sha256(f.read_bytes()).hexdigest() in source
        with tarfile.open(package) as tree:
            page = tree.extractfile('opt/share/www/xkeen-manager/index.html').read()
            assert b'<span class="manager-version">v1.7.0</span>' in page
            for file in ('install.sh','tools/https.sh','tools/auto.sh','tools/xkm-web.sh'):
                assert tree.extractfile(file).read() == (ROOT/file).read_bytes()
        # Substitute only the test prefix and the external commands; no network.
        command = command.replace('/opt/tmp/', './').replace('/opt/bin:/opt/sbin:', '')
        env = dict(os.environ, PATH=os.pathsep.join([str(work),str(shell.parent),os.environ['PATH']]))
        def mock(tool, body):
            path = work / tool
            path.write_text('#!/bin/sh\nset -eu\n'+body+'\n', encoding='utf8', newline='\n')
            path.chmod(0o755)
        mock('mktemp', """case "$1" in
    ./xkm.??????) exec /usr/bin/mktemp "$MIRROR/xkm.XXXXXX";;
    -d) test "$2" = /opt/tmp/xkm-package.XXXXXX
        exec /usr/bin/mktemp -d "$MIRROR/xkm-package.XXXXXX";;
    *) exit 99;;
esac""")
        mock('curl', r'''while [ "$1" != -o ]; do shift; done
case "$3" in
    https://github.com/iRelict/XKeen-Manager/releases/download/v1.7.0/*)
        cp "$MIRROR/${3##*/}" "$2";;
    *) exit 9;;
esac''')
        mock('sha256sum', r'''test "$1" = -c
read -r expected file
python -c 'import hashlib,sys;sys.exit(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest()!=sys.argv[2])' "$file" "$expected"''')
        mock('tar', '''test "$1" = -xzf
test "$3" = -C
python -c 'import tarfile,sys;tarfile.open(sys.argv[1]).extractall(sys.argv[2],filter="data")' "$2" "$4"''')
        env['MIRROR'] = work.as_posix()
        # This test must never call the real installer or write outside work.
        mock('sh', r'''if [ "$1" = package/install.sh ]; then
    test "$2" = auto
    test -s package/tools/auto.sh
    read -r answer
    printf '%s' "$answer" > "$MIRROR/ran"
else
    exec "$SHELL_TEST" "$@"
fi''')
        env['SHELL_TEST'] = shell.as_posix()
        for bad in [setup,package,None]:
            if bad:
                orig = bad.read_bytes()
                bad.write_bytes(orig+b'corrupted')
            proc = subprocess.run([shell, '-c',command], cwd=work,env=env,input=b'from-terminal\n',
                                  capture_output=True,timeout=45)
            assert not list(work.glob('xkm.??????')) and not list(work.glob('xkm-package.*'))
            if bad:
                assert proc.returncode and not (work/'ran').exists()
                bad.write_bytes(orig)
            else:
                assert proc.returncode==0,(proc.stdout,proc.stderr)
                assert (work/'ran').read_bytes()==b'from-terminal'
        print('PASS one-line command, intact stdin, two digest failures and cleanup')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--shell', type=Path, default=shutil.which("sh"))
    main(parser.parse_args().shell.resolve())
