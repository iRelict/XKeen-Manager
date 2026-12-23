"""Verify the Sources response against local catalogue and routing fixtures."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

from routing_foreign_categories_test import Fixture, ROOT, WEB


def verify(stand):
    source = (ROOT / WEB / 'sources-v140.cgi').read_text(encoding='utf-8')
    source = source.replace('PATH=/opt/bin:/opt/sbin:/bin:/sbin:/usr/bin:/usr/sbin',
                            'export PATH="$PWD/bin:$PATH"').replace('/opt/', './opt/')
    (stand.work / WEB / 'sources-v140.cgi').write_text(source, encoding='utf-8', newline='\n')
    environment = dict(stand.env, REQUEST_METHOD='GET', REMOTE_USER='admin',
                       HTTP_HOST="xkeen-test.lan:8091", XKM_ALLOWED_HOST="xkeen-test.lan:8091", HTTP_X_XKEEN_MANAGER='1')
    result = subprocess.run([str(stand.shell), str(WEB / 'sources-v140.cgi')],
                            cwd=stand.work, env=environment, capture_output=True, check=True, timeout=30)
    headers, _, body = result.stdout.replace(b'\r\n', b'\n').partition(b'\n\n')
    assert headers.startswith(b'Status: 200') or headers.startswith(b'Content-Type:'), headers
    installed = json.loads(body)['installed']
    categories = {entry['ref']: entry for db in installed for entry in db['categories']}
    base_refs = {ref for rule in stand.base['routing']['rules'] for key in ('ip', 'domain')
                 for ref in rule.get(key, []) if ref.startswith('ext:')}
    editable_refs = {entry['ref'] for entry in stand.catalog}
    assert base_refs and editable_refs and not (base_refs & editable_refs)
    assert all(not categories[ref]['removable'] for ref in base_refs)
    assert all(categories[ref]['removable'] for ref in editable_refs)
    for ref in ('ext:geoip_v2fly.dat:private', 'ext:geoip_v2fly.dat:ru'):
        assert categories[ref]['system'] and not categories[ref]['removable']


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('shell', 'jq', 'tools'):
        parser.add_argument('--' + key, required=True, type=Path)
    args = parser.parse_args()
    for model in ('KN-1011', 'NC-1012'):
        with tempfile.TemporaryDirectory(prefix='xkm-sources-layout-') as directory:
            verify(Fixture(Path(directory), model, (args.shell, args.jq, None, args.tools)))
        print('PASS', model, 'Sources catalogue and system protection', flush=True)
