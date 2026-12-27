"""Verify the Sources response against local catalogue and routing fixtures."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

from routing_foreign_categories_test import BACKEND, Fixture, ROOT, WEB, write, write_assets


def verify(stand):
    ads = {f"ext:geosite_v2fly.dat:{code}" for code in (
        "category-ads", "category-ads-all", "category-ads-and-telemetry", "category-ads-ir")}
    other = {"ext:geosite_v2fly.dat:category-ads-extra", "ext:geosite_other.dat:category-ads-ir"}
    catalog = stand.catalog + [{"ref": ref, "kind": "domain", "name": ref.split(":")[-1], "description": ""}
                               for ref in sorted(ads | other)]
    write(stand.work / BACKEND / "routing-catalog.json", catalog)
    write_assets(stand.work, stand.base, catalog)
    # Exercise the same filters as the routing switch, including the list limit.
    result = subprocess.run([str(stand.jq), "-cn", "-L", str(stand.work / BACKEND),
                             "--argjson", "refs", json.dumps(sorted(ads)),
                             'include "routing-assignments"; [$refs | ad_candidates, ad_category_codes]'],
                            capture_output=True, check=True, timeout=15)
    candidates, codes = json.loads(result.stdout)
    assert candidates == sorted(ads) and sorted(codes) == sorted(ref.split(":")[-1] for ref in ads)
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
    optional = {"ext:geosite_v2fly.dat:category-ads", "ext:geosite_v2fly.dat:category-ads-ir"}
    for ref in ads - optional:
        assert categories[ref]["system"] and categories[ref]["adDefault"] and not categories[ref]["removable"], ref
    for ref in other | optional:
        assert not categories[ref]["system"], ref
        assert not categories[ref]["adDefault"] and categories[ref]["removable"], ref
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
