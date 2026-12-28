"""Local only. All network and service commands are replaced before executing CGI."""
import os, json, tempfile, subprocess, datetime, shlex
from pathlib import Path
web=Path(__file__).resolve().parents[1]/'opt/share/www/xkeen-manager'
with tempfile.TemporaryDirectory() as d:
    env=dict(os.environ,REMOTE_USER='admin',XKM_ALLOWED_HOST='fixture.test',HTTP_HOST='fixture.test',HTTP_X_XKEEN_MANAGER='1',REQUEST_METHOD='GET')
    def send(script,query='',status=200,**opts):
        body=script.replace('export PATH=', '# PATH=')
        a=subprocess.run(['sh','-c',body],env={**env,'QUERY_STRING':query,**opts},capture_output=True,timeout=6)
        assert a.stdout.startswith(('Status: '+str(status)).encode()),(a.stderr,a.stdout[:160])
        return json.loads(a.stdout.split(b'\r\n\r\n')[1])
    today=datetime.date.today()
    f=Path(d)/'data.json'
    f.write_text(json.dumps({'profiles':{'a':{'days':{str(today):{'up':10,'down':20},str(today-datetime.timedelta(days=7)):{'up':1,'down':3}}},'b':{'days':{str(today):{'up':4,'down':6}}}}}))
    script=(web/'traffic.cgi').read_text().replace('/opt/etc/xkeen-manager/traffic.json',shlex.quote(str(f)))
    full=send(script,'history')
    assert full['days'][str(today)]=={'up':14,'down':26} and full['profiles']['a']['week']['up']==10
    assert send(script)['days'] is None
    script=(web/'monitor.cgi').read_text().replace('/opt/etc/xray/configs/04_outbounds.json',shlex.quote(str(Path(d)/'active.json')))
    (Path(d)/'active.json').write_text('{"outbounds":[{"tag":"vless-reality","protocol":"vless"}]}')
    stub="""ip(){ echo 'default via 192.0.2.1 dev eth0'; }
pidof(){ echo $$; }
curl(){ echo 192.0.2.3; }
timeout(){ echo '{"stat":[{"name":"outbound>>>vless-reality>>>traffic>>>uplink","value":33},{"name":"outbound>>>vless-reality>>>traffic>>>downlink","value":44}]}'; }
"""
    script=stub+script
    send(script,status=403,HTTP_HOST='wrong')
    send(script,status=403,REMOTE_USER='')
    send(script,status=403,HTTP_X_XKEEN_MANAGER='')
    assert send(script,'wan',REQUEST_METHOD='POST')['ip']=='192.0.2.3'
    data=send(script)
    assert data['wan']=='eth0' and data['protocol']=='vless' and data['age']>=0 and data['counters']=={'up':33,'down':44},data
    print('PASS traffic history, totals, week, monitor authentication, counters, interface and IP')
