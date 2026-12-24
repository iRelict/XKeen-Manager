"""Build local release archives from a Git tag without copying worktree files."""

import argparse
import gzip
import hashlib
import io
import re
from pathlib import Path, PurePosixPath
import subprocess
import tarfile


ROOT = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(('git', '-C', str(ROOT), *args))


def build(tag, output):
    revision = git('rev-parse', '--verify', f'refs/tags/{tag}^{{commit}}').decode().strip()
    prefix = f'xkeen-manager-{tag}'
    source = git('archive', '--format=tar', revision)
    buffers = {}
    with tarfile.open(fileobj=io.BytesIO(source)) as tree:
        for member in tree:
            path = PurePosixPath(member.name)
            if path.is_absolute() or '..' in path.parts or (not member.isdir() and not member.isfile()):
                raise ValueError(f'Unsupported entry: {member.name}')
            if member.isfile():
                buffers[member.name] = tree.extractfile(member).read()

    # Older release tags predate the optional HTTPS wizard.
    if b'tools/https.sh' in buffers['install.sh']:
        for path in ('tools/https.sh', 'Trust-XKeen.ps1', 'HTTPS.md'):
            if path not in buffers:
                raise ValueError(f'Missing HTTPS setup file: {path}')
        for link in re.findall(r'!\[[^\]]*\]\((docs/https/[^)]+)\)', buffers['HTTPS.md'].decode('utf-8')):
            if link not in buffers:
                raise ValueError(f'Missing HTTPS screenshot: {link}')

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
                entry.mode = modes.get(name, 0o644)
                archive.addfile(entry, io.BytesIO(data))

    source_zip = output / f'{prefix}-source.zip'
    source_zip.write_bytes(git('archive', '--format=zip', f'--prefix={prefix}/', revision))
    for asset in (install, source_zip):
        checksum = hashlib.sha256(asset.read_bytes()).hexdigest()
        asset.with_name(asset.name + '.sha256').write_text(f'{checksum}  {asset.name}\n', encoding='ascii', newline='\n')
    print(f'{tag} -> {revision}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    build(args.tag, args.output)
