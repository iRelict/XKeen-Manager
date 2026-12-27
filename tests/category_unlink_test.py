"""Offline test for selective catalog removal. Run on Linux with jq and flock."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
    opt = Path(tmp)/'opt'
    mgr = opt/'etc/xkeen-manager'
    backend = mgr/'v140/backend'
    backend.mkdir(parents=True)
    (opt/'var/run').mkdir(parents=True)
    (opt/'bin').mkdir()
    jq = opt/'bin/jq'
    import shlex
    jq.write_text('#!/bin/sh\nexec '+shlex.quote(shutil.which('jq'))+' "$@"\n')
    jq.chmod(0o755)
    for src in (root/'opt/etc/xkeen-manager/v140/backend').glob('*.jq'):
        shutil.copy(src, backend)
    for name in ['etc/xkeen-manager/v140/backend/routing-catalog-edit.sh',
                 'etc/xkeen-manager/v140/backend/routing-assignment-state.sh',
                 'share/www/xkeen-manager/category-edit-v140.cgi']:
        target = opt/name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text((root/'opt'/name).read_text().replace('/opt/','/proc/self/cwd/opt/'))
        target.chmod(0o755)
    cgi = target
    db = mgr/'routing-profiles.json'
    cat = backend/'routing-catalog.json'
    live = opt/'etc/xray/configs/05_routing.json'
    live.parent.mkdir(parents=True)
    ref = 'ext:geoip_v2fly.dat:google'
    keep = 'ext:geoip_v2fly.dat:cloudfront'
    owners = [dict(id='a',name='тест'),dict(id='b',name='Second')]
    original = [dict(**owners[0],enabled=[ref,keep],assignments=dict(vpn=[ref,keep])),
                dict(**owners[1],enabled=[],assignments=dict(direct=[ref.upper()])),
                dict(id='c',name='Other',enabled=[keep])]
    db.write_text(json.dumps(dict(profiles=original)))
    cat.write_text(json.dumps([dict(ref=ref),dict(ref=keep)]))
    live.write_text(json.dumps(dict(routing=dict(rules=[]))))
    body = dict(action='remove-linked',ref=ref,confirmed=True,owners=owners)

    def call(expected, **changes):
        request = json.dumps({**body,**changes})
        env = dict(os.environ, REQUEST_METHOD='POST', HTTP_HOST='router', XKM_ALLOWED_HOST='router',
                   HTTP_X_XKEEN_MANAGER='1', REMOTE_USER='admin',CONTENT_LENGTH=str(len(request)))
        before = [f.read_bytes() for f in (db,cat,live)]
        out = subprocess.check_output(['sh',cgi],cwd=tmp,text=True,input=request,env=env)
        assert out.startswith('Status: '+str(expected)), out
        if expected != 200:
            assert before == [f.read_bytes() for f in (db,cat,live)]
        assert live.read_bytes()==before[-1]

    call(400,confirmed=False)
    call(409,action='remove')
    call(409,owners=owners[:1])
    live.write_text(json.dumps(dict(routing=dict(rules=[dict(ip=[ref],outboundTag='direct')]))))
    call(409)
    live.write_text(json.dumps(dict(routing=dict(rules=[]))))
    call(200)
    assert json.loads(cat.read_text()) == [dict(ref=keep)]
    original[0].update(enabled=[keep],assignments=dict(vpn=[keep]))
    original[1].update(assignments=dict(direct=[]))
    assert json.loads(db.read_text())==dict(profiles=original)
    print('PASS linked removal, stale confirmation, active routing and unaffected profiles')
