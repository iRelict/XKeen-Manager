"""Build local release archives from a Git tag without copying worktree files."""

import argparse
import gzip
import hashlib
import shlex
import io
import re
from pathlib import Path, PurePosixPath
import subprocess
import tarfile


ROOT = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(('git', '-C', str(ROOT), *args))


def installer_command(tag, filename, digest):
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?', tag):
        raise ValueError('Unsafe release version')
    url = f'https://github.com/iRelict/XKeen-Manager/releases/download/{tag}/{filename}'
    # The published command pins the setup script; it pins the package in turn.
    # Keep one URL and one short temporary path: some router SSH consoles
    # truncate interactive lines around 510 bytes, dropping the closing quote.
    script = ('set -eu;umask 077;export PATH=/opt/bin:/opt/sbin:$PATH;'
              'f=$(mktemp /opt/tmp/xkm.XXXXXX);trap "rm -f \\"$f\\"" EXIT;'
              f'u={url};if command -v curl >/dev/null;then '
              'curl -q -fSL --max-time 120 --proto =https --proto-redir =https -o "$f" "$u";'
              'else wget -O "$f" "$u";fi;'
              f'echo "{digest}  $f"|sha256sum -c - && sh "$f"')
    return 'sh -c ' + shlex.quote(script) + '\n'


WEB = 'opt/share/www/xkeen-manager/'
ASSET = re.compile(rb'((?:src|href)=")([a-zA-Z0-9_.-]+\.(?:js|css))(?:\?v=[^"]*)?"')


def version_assets(buffers):
    """Fingerprint the actual packaged bytes, independent of the release tag."""
    def reference(match):
        name = WEB + match[2].decode('ascii')
        if name not in buffers:
            raise ValueError(f'Missing panel asset: {name}')
        digest = hashlib.sha256(buffers[name]).hexdigest()[:16].encode('ascii')
        return match[1] + match[2] + b'?v=' + digest + b'"'

    for page in ('index.html', 'index-v140.html', 'first-run.html'):
        if WEB + page in buffers:
            buffers[WEB + page] = ASSET.sub(reference, buffers[WEB + page])


def build(tag, output):
    revision = git('rev-parse', '--verify', f'refs/tags/{tag}^{{commit}}').decode().strip()
    prefix = f'xkeen-manager-{tag}'
    source = git('archive', '--format=tar', revision)
    buffers = {}
    timestamps = {}
    with tarfile.open(fileobj=io.BytesIO(source)) as tree:
        for member in tree:
            path = PurePosixPath(member.name)
            if path.is_absolute() or '..' in path.parts or (not member.isdir() and not member.isfile()):
                raise ValueError(f'Unsupported entry: {member.name}')
            if member.isfile():
                buffers[member.name] = tree.extractfile(member).read()
                timestamps[member.name] = int(member.mtime)

    # The panel must distinguish e.g. rc.10 from rc.2 and the stable release.
    page = 'opt/share/www/xkeen-manager/index.html'
    if 'opt/share/www/xkeen-manager/updates.js' in buffers:
        version = tag.encode('ascii')
        if not re.fullmatch(rb'v[0-9]+\.[0-9]+\.[0-9]+(?:-rc\.[0-9]+)?', version):
            raise ValueError('Expected vMAJOR.MINOR.PATCH or vMAJOR.MINOR.PATCH-rc.N')
        buffers[page], count = re.subn(
            rb'(<span class="manager-version">)[^<]+(</span>)',
            lambda m: m[1] + version + m[2], buffers[page])
        if count != 1:
            raise ValueError('Expected exactly one panel version')
        twin = 'opt/share/www/xkeen-manager/index-v140.html'
        if twin in buffers:
            buffers[twin] = re.sub(rb'(<span class="manager-version">)[^<]+(</span>)',
                                   lambda m: m[1] + version + m[2], buffers[twin])

    version_assets(buffers)

    # Older release tags predate the optional HTTPS wizard.
    if b'tools/https.sh' in buffers['install.sh']:
        for path in ('tools/https.sh', 'Trust-XKeen.ps1', 'HTTPS.md'):
            if path not in buffers:
                raise ValueError(f'Missing HTTPS setup file: {path}')
        for link in re.findall(r'!\[[^\]]*\]\((docs/https/[^)]+)\)', buffers['HTTPS.md'].decode('utf-8')):
            if link not in buffers:
                raise ValueError(f'Missing HTTPS screenshot: {link}')

    auto = b'tools/auto.sh' in buffers['install.sh']
    if auto:
        for path in ('tools/auto.sh', 'tools/prompts.sh', 'tools/first-vpn.sh', 'tools/uninstall-auto.sh', 'tools/xkm-web.sh', 'tools/bootstrap.sh'):
            if path not in buffers:
                raise ValueError(f'Missing setup file: {path}')

    if b'tools/default-dat.sh' in buffers['install.sh']:
        if 'tools/default-dat.sh' not in buffers or 'defaults/sources.txt' not in buffers:
            raise ValueError('Missing DAT installer or sources')
        if any(path.endswith('.dat') for path in buffers):
            raise ValueError('Release must not bundle third-party databases')
        rows = buffers['defaults/sources.txt'].decode('ascii').splitlines()
        required = {'geoip_refilter.dat', 'geoip_v2fly.dat', 'geoip_zkeenip.dat',
                    'geosite_refilter.dat', 'geosite_v2fly.dat', 'geosite_zkeen.dat'}
        if len(rows) != len(required) or {row.partition(' ')[0] for row in rows} != required or not all(
                re.fullmatch(r'[a-z0-9_-]+\.dat [a-f0-9]{64} https://github\.com/[\w.-]+/[\w.-]+/releases/download/[\w.-]+/[\w.-]+', row)
                for row in rows):
            raise ValueError('Invalid DAT manifest')

    modes = {}
    for row in buffers['install.manifest'].decode('ascii').splitlines():
        raw_mode, relative = row.split()
        path = f'opt/{relative}'
        if path in modes or raw_mode not in ('644', '755') or path not in buffers:
            raise ValueError(f'Invalid manifest entry: {row}')
        modes[path] = int(raw_mode, 8)
    if set(modes) != {name for name in buffers if name.startswith('opt/')}:
        raise ValueError('Program tree must match install.manifest')
    for name in ('install.sh', 'uninstall.sh'):
        modes[name] = 0o755

    output.mkdir(parents=True, exist_ok=True)
    install = output / f'{prefix}.tar.gz'
    with install.open('wb') as file, gzip.GzipFile(filename='', fileobj=file, mode='wb', mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode='w') as archive:
            for name, data in sorted(buffers.items()):
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                entry.mtime = timestamps[name]
                entry.mode = modes.get(name, 0o644)
                archive.addfile(entry, io.BytesIO(data))

    source_zip = output / f'{prefix}-source.zip'
    source_zip.write_bytes(git('archive', '--format=zip', f'--prefix={prefix}/', revision))
    assets = [install, source_zip]
    if auto:
        setup = output / f'{prefix}-setup.sh'
        text = buffers['tools/bootstrap.sh'].decode('utf-8')
        text = text.replace('@ARCHIVE@', install.name).replace('@SHA256@', hashlib.sha256(install.read_bytes()).hexdigest())
        text = text.replace('@URL@', f'https://github.com/iRelict/XKeen-Manager/releases/download/{tag}/{install.name}')
        digest = hashlib.sha256(text.encode('utf-8')).hexdigest()
        command = installer_command(tag, setup.name, digest)
        setup.write_bytes(text.encode('utf-8'))
        (output / f'{prefix}-command.txt').write_bytes(command.encode('utf-8'))
        assets.append(setup)
    for asset in assets:
        checksum = hashlib.sha256(asset.read_bytes()).hexdigest()
        asset.with_name(asset.name + '.sha256').write_text(f'{checksum}  {asset.name}\n', encoding='ascii', newline='\n')
    print(f'{tag} -> {revision}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    build(args.tag, args.output)
