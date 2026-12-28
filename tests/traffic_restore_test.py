"""Run the traffic CGI against disposable collector data (Linux, jq, flock)."""
import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
script = (root/'opt/share/www/xkeen-manager/traffic.cgi').read_text()
today = datetime.date.today()
day = str(today)
old = str(today - datetime.timedelta(days=2))
def pair(n):
    return dict(up=n, down=2*n)

with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
    db = Path(tmp)/'traffic.json'
    script = re.sub('^export PATH=.*$', '', script, flags=re.M)
    script = script.replace('/opt/etc/xkeen-manager/traffic.json','./traffic.json')
    script = script.replace('/opt/var/run/xkeen-manager.flock','./lock')
    assert 'test("' not in script
    def post(data, status=200):
        body = json.dumps(data).encode()
        env = dict(os.environ, REQUEST_METHOD='POST', REMOTE_USER='admin',
                   HTTP_X_XKEEN_MANAGER='1', XKM_ALLOWED_HOST='router',
                   HTTP_HOST='router', CONTENT_LENGTH=str(len(body)), QUERY_STRING='restore')
        reply = subprocess.check_output(['sh','-c',script],cwd=tmp,env=env,input=body)
        assert reply.startswith(('Status: '+str(status)).encode()),reply
    p = dict(total=pair(12), days={old:pair(10),day:pair(2)}, hours={'00':pair(2)})
    backup = dict(date=day,profiles={'demo':p},session={'id':'foreign'})
    post(backup)
    assert json.loads(db.read_text())==dict(hourDate=day,profiles={'demo':p})
    current = dict(session={'id':'local'},hourDate=day,profiles={
        'demo':dict(total=pair(4),days={day:pair(4)},hours={'00':pair(4)}),
        'other':{'total':pair(7)}})
    db.write_text(json.dumps(current))
    post(backup)
    current['profiles']['demo']['days'][old]=pair(10)
    current['profiles']['demo']['total']=pair(14)
    assert json.loads(db.read_text())==current
    saved=db.read_bytes()
    post(backup)
    post(dict(backup,date=old,profiles={'demo':dict(p,hours={'02':pair(1)})}))
    for bad in [dict(p,total=pair(-1)),dict(p,days={'2026-02-31':pair(1)}),
                dict(p,hours={'27':pair(2)}),dict(p,hours={'00':pair(9)}),dict(p,total=pair(1))]:
        post(dict(backup,profiles={'demo':bad}),400)
    assert db.read_bytes()==saved
    print('PASS traffic recovery, idempotence, newer samples, session, invalid inputs')
