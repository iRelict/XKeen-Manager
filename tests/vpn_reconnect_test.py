"""Run real CGI and cron paths with fake clock delays, Xray and HTTPS."""
from pathlib import Path
import tempfile, json, shutil, subprocess
from vpn_lock_contention_test import Stand, ROOT, HELPERS, WEB, CONFIGS, BACKUP, shell_script, response

def exercise(root):
    stand = Stand(root, (Path(shutil.which('sh')), Path(shutil.which('jq')), None, ROOT))
    backend = HELPERS/'v140/backend'
    for path in [HELPERS/'failover.sh', HELPERS/'reconnect.sh', WEB/'profiles.cgi',
                 WEB/'metadata.cgi', WEB/'control.cgi', WEB/'recovery-log.cgi', backend/'live.sh']:
        src = (ROOT/path).read_text().replace('/opt/', './opt/').replace('/proc/', './proc/')
        src = '\n'.join('export PATH="$PWD/bin:$PATH"' if line.startswith('export PATH=') else line
                        for line in src.splitlines())
        shell_script(root/path, src)
    shutil.copyfile(ROOT/HELPERS/'recovery-log.jq',root/HELPERS/'recovery-log.jq')
    shutil.copyfile(ROOT/backend/'live.jq',root/backend/'live.jq')
    assert stand.sh(f"""jq -n -L {backend} 'include "live"; {{routing:{{rules:[]}}}} | live_add' > {CONFIGS}/05_routing.json""").returncode==0
    boot=root/'proc/sys/kernel/random/boot_id'
    boot.parent.mkdir(parents=True)
    boot.write_text('boot1\n')
    for pid in range(123,135):
        proc = root/'proc'/str(pid)
        proc.mkdir()
        (proc/'comm').write_text('xray')
        (proc/'stat').write_text(str(pid)+' '+'0 '*20+'100\n')
    shell_script(root/'bin/netstat', """if [ -f starting ]; then rm -f starting; exit 0; fi
if [ "$1" = -lntp ] && [ -f probe.pid ] && kill -0 "$(cat probe.pid)" 2>/dev/null; then echo "tcp 0 0 127.0.0.1:18081 0.0.0.0:* LISTEN $(cat probe.pid)/xkm-probe"; fi
for port in 18087 18088; do
echo "tcp 0 0 127.0.0.1:$port 0.0.0.0:* LISTEN $(cat xray.pid)/xray"
done""")
    shell_script(root/'bin/sleep', """if [ "$1" = 2 ]; then /bin/sleep 0.1; fi
if [ -f disconnect ]; then rm -f xray.pid; fi
if [ -f cancel ]; then echo '{"profiles":{}}' > opt/etc/xkeen-manager/meta.json; fi
exit 0""")
    shell_script(root/'opt/sbin/xray', """[ "$1 $2" = "run -test" ] && exit 0
if [ "$1" = run ]; then echo $$ > probe.pid; exec /bin/sleep 30; fi
[ "$1" = api ] || exit 1
[ ! -f missing ] || exit 1
printf '{"stat":[{"name":"outbound>>>vless-reality>>>traffic>>>downlink","value":%s}]}' "$(cat down)" """)
    shell_script(root/'opt/sbin/xkeen', """test "$1" = -restart || exit 1
echo restart >> actions
touch starting
echo $(($(cat xray.pid)+1)) > xray.pid""")
    shell_script(root/'bin/ip', """[ "$*" = "-4 route show default" ] || exit 1
[ ! -f no-route ] || exit 0
echo 'default dev dead0 linkdown'
echo 'default via 192.0.2.1 dev wan0'""")
    shell_script(root/'bin/curl', r"""case "$*" in
*--parallel*)
    echo check >> direct
    case "$*" in
        *"--parallel-max 3"*"--noproxy * --interface if!wan0"*"--max-time 3"*"https://1.1.1.1/"*) ;;
        *) exit 2 ;;
    esac
    if [ -f offline ]; then printf '000\n000\n000\n'
    else printf '000\n418\n000\n'; fi
    exit 28;;
*--socks5-hostname*)
    echo backup >> probes
    if [ -f resumed ]; then echo 456 > down; fi
    if [ -f backup-up ]; then printf '204 0.125'; exit 0; fi
    printf '000 8.00'; exit 28;;
esac
echo hit >> probes
if [ -f receive ]; then echo $(($(cat down)+1)) > down; fi
if [ "$(wc -l < probes)" -ge "$(cat succeed)" ]; then printf '204 0.125';else printf '000 8.00';exit 28;fi""")
    (root/'down').write_text('123')
    state=root/'opt/var/run/xkm-reconnect.json'
    meta=root/HELPERS/'meta.json'
    meta.write_text('{"profiles":{},"order":[]}')
    # Profile summaries must work without sending complete VPN configs to the UI.
    (root/HELPERS/'results.json').write_text('{}')
    sample = root/'opt/etc/xray/04_outbounds_sample.bak'
    def summary(data):
        sample.write_text(data if isinstance(data,str) else json.dumps({'outbounds':[
            {'protocol':'freedom','tag':'direct'},dict(data,tag='vless-reality')]}))
        proc = stand.cgi('profiles.cgi')
        assert not proc.stderr and b'private-value' not in proc.stdout,proc.stderr
        rows = json.loads(proc.stdout.split(b'\r\n\r\n')[1])
        assert len(rows)==2
        return next(r['tags'] for r in rows if r['name']=='sample')
    for network in ('tcp','raw'):
        assert summary(dict(protocol='vless',streamSettings=dict(network=network,security='reality'))) == {
            'protocol':'VLESS','transport':'TCP','security':'REALITY'}
    assert summary(dict(protocol='vless',streamSettings=dict(network='ws',security='tls'))) == {
        'protocol':'VLESS','transport':'WS','security':'TLS'}
    assert summary(dict(protocol='vless',streamSettings=dict(network='private-value')))['transport'] is None
    stream = dict(network='hysteria',security='tls',hysteriaSettings=dict(auth='private-value'))
    hy2 = dict(protocol='hysteria',settings=dict(version=2,address='private-value'),streamSettings=stream)
    assert summary(hy2)=={'protocol':'Hysteria 2','transport':'QUIC','security':'TLS','salamander':False}
    stream['finalmask']={'udp':[{'type':'salamander','settings':{'password':'private-value'}}]}
    assert summary(hy2)['salamander'] is True
    assert summary('malformed private-value') is None
    assert summary(dict(protocol='private-value')) is None
    sample.unlink()
    print('PASS profile tags, damaged file and private fields',flush=True)
    def configure(mode,status=200):
        response(stand.cgi("metadata.cgi",action='set',field='reconnect',value=mode),status)
    def tick():
        proc=subprocess.run(['sh',HELPERS/'failover.sh'],env=stand.env,cwd=root,capture_output=True,timeout=45)
        assert not proc.returncode and not proc.stderr,(proc.stderr,proc.stdout)
    def reset(mode,at=999):
        for f in [state,root/'actions',root/'probes',root/'receive',root/'disconnect',root/'cancel',root/'missing']:
            f.unlink(missing_ok=True)
        (root/'xray.pid').write_text('123')
        (root/'succeed').write_text(str(at))
        configure(mode)
    def status():
        return json.loads(state.read_text())['status']
    def history():
        out=stand.sh('REMOTE_USER=admin HTTP_X_XKEEN_MANAGER=1 XKM_ALLOWED_HOST=localhost HTTP_HOST=localhost REQUEST_METHOD=GET sh opt/share/www/xkeen-manager/recovery-log.cgi')
        assert b'200 OK' in out.stdout, out
        data=json.loads(out.stdout.split(b'\r\n\r\n')[1])
        assert all('key' not in e and 'hash' not in e for e in data['events'])
        return data
    assert b'403 Forbidden' in stand.sh('sh opt/share/www/xkeen-manager/recovery-log.cgi').stdout
    assert history()['events']==[]
    reset('off')
    configure('invalid',400)
    tick()
    assert not (root/'probes').exists()
    reset('normal',3)
    tick()
    assert status()=='restored' and not (root/'actions').exists()
    entry=history()['events'][0]
    assert entry['status']=='restored' and entry['failed']==1 and entry['restarts']==0,entry
    tick()
    assert history()['totals']['fixture']==dict(incidents=1,restored=1,restarts=0)
    reset('normal')
    tick()
    assert status()=='exhausted' and len((root/'probes').read_text().splitlines())==10
    tick()
    assert status()=='exhausted' and (root/'actions').read_text()=='restart\n'
    assert history()['events'][0]['status']=='exhausted'
    assert history()['totals']['fixture']==dict(incidents=2,restored=1,restarts=1)
    print('PASS normal limit, invalid mode, early recovery and off',flush=True)
    config=json.loads((root/BACKUP).read_bytes())
    config['outbounds'][0]['protocol']='hysteria'
    for f in [BACKUP,CONFIGS/'04_outbounds.json']:
        (root/f).write_text(json.dumps(config))
    reset('persistent',13)
    tick()
    assert status()=='retry'
    tick()
    assert status()=='restored' and (root/'actions').read_text()=='restart\nrestart\n'
    data=history()
    entry=data['events'][0]
    assert entry['start']<=entry['end'] and entry['status']=='restored' and entry['failed']==6 and entry['restarts']==2,entry
    assert data['totals']['fixture']==dict(incidents=3,restored=2,restarts=3)
    print('PASS persistent recovery across scheduled ticks',flush=True)
    for reason in ['receive','cancel','disconnect','missing']:
        reset('persistent')
        (root/reason).touch()
        tick()
        assert not (root/'actions').exists(),reason
    print('PASS incoming data, mode change, manual stop and missing counters veto restarts',flush=True)
    # Exercise both real workers and the CGI switch transaction in one tick.
    pair=dict(enabled=True,revision='one',primary='fixture',reserve='other',autoReturn=True)
    (root/HELPERS/'failover.json').write_text(json.dumps(pair))
    other=root/'opt/etc/xray/04_outbounds_other.bak'
    other.write_text('{"outbounds":[{"tag":"vless-reality","protocol":"vless"}]}')
    def saved():
        return json.loads((root/HELPERS/'failover-state.json').read_text())
    def active():
        return (root/CONFIGS/'04_outbounds.json').read_bytes()
    # A provider outage pauses only this decision and does not burn
    # limited restarts. A fresh backup probe is still allowed next tick.
    reset('normal')
    assert not (root/'direct').exists()
    (root/'offline').touch()
    for _ in range(2):
        tick()
        assert saved()['code']=='internet_unavailable',saved()
        assert not (root/'actions').exists() and active()==(root/BACKUP).read_bytes()
        assert json.loads(state.read_text())['attempt']==0
    assert len((root/'direct').read_text().splitlines())==2
    event=history()['events'][0]
    assert event['internetDownAt'] and event['reserveFailures']==2 and event['restarts']==0,event
    (root/'offline').unlink()
    tick()
    assert (root/'actions').read_text()=='restart\n' and status()=='exhausted',saved()
    assert history()['events'][0]['reserveFailure']=='reserve_unavailable',history()['events'][0]
    assert history()['events'][0]['internetDownAt']==event['internetDownAt']
    (root/'direct').unlink()
    reset('persistent')
    (root/'no-route').touch()
    tick()
    assert saved()['code']=='internet_unavailable' and not (root/'direct').exists()
    assert not (root/'actions').exists()
    (root/'no-route').unlink()
    (root/'succeed').write_text('1')
    tick()
    assert saved()['code']=='primary_healthy' and history()['events'][0]['status']=='restored'
    assert not (root/'actions').exists() and not (root/'direct').exists()
    print('PASS WAN outage, no route, budget preserved, one HTTPS response and recovery',flush=True)
    # An unavailable backup can take longer than the restart guard permits.
    # Advance only the shell clock after the first backup request.
    shell_script(root/'bin/date', """if [ "$1" = +%s ] && [ -f slow ] && grep -q backup probes 2>/dev/null; then
    echo $(( $(/bin/date +%s) + 35 ))
else exec /bin/date "$@"; fi""")
    reset('persistent',9)
    (root/'slow').touch()
    tick()
    assert status()=='restored' and not (root/'actions').exists()
    assert (root/'probes').read_text().splitlines()==['hit']*6+['backup']*2+['hit']
    (root/'slow').unlink()
    reset('persistent',5)
    tick()
    assert status()=='restored' and not (root/'actions').exists()
    assert (root/'probes').read_text().splitlines()==['hit']*5
    reset('normal')
    tick()
    assert status()=='exhausted' and (root/'actions').read_text()=='restart\n'
    assert (root/'probes').read_text().splitlines()==['hit']*6+['backup']*2+['hit']*4
    assert active()==(root/BACKUP).read_bytes()
    print('PASS primary recovery before threshold, unreachable reserve precedes fallback restart',flush=True)
    reset('persistent')
    # A busy testing port does not prove that the backup is down.
    netstat=root/'bin/netstat'
    routine=netstat.read_text()
    shell_script(netstat, 'if [ "$1" = -lnt ]; then echo "127.0.0.1:18081 busy"; fi\n'+routine)
    tick()
    assert saved()['code']=='reserve_probe_error' and not (root/'actions').exists()
    netstat.write_text(routine)
    reset('persistent')
    (root/'direct').unlink()
    (root/'offline').touch()
    (root/'backup-up').touch()
    (root/'resumed').touch()
    tick()
    assert saved()['code']=='switch_skipped',saved()
    assert not (root/'actions').exists() and active()==(root/BACKUP).read_bytes()
    (root/'resumed').unlink()
    reset('persistent')
    tick()
    assert saved()['code']=='switched',saved()
    assert not (root/'direct').exists()
    assert active()==other.read_bytes()
    assert (root/'probes').read_text().splitlines()==['hit']*6+['backup']
    assert (root/'actions').read_text()=='restart\n'
    entry=history()['events'][0]
    assert entry['status']=='switched' and entry['restarts']==0,entry
    assert saved()['lastSwitch']['direction']=='backup' and saved()['nextProbe']>0
    print('PASS incoming data vetoes switch; healthy reserve takes priority, only switch restarts Xray',flush=True)
    # Reconnect enabled on an automatically selected preferred backup.
    pair.update(strategy='preferred', autoReturn=False)
    (root/HELPERS/'failover.json').write_text(json.dumps(pair))
    meta.write_text(json.dumps({'profiles':{'other':{'reconnect':'persistent'}},'order':[]}))
    sample.write_text(other.read_text()+' ')
    (root/'down').write_text('123')  # resumed simulates an increase to 456
    (root/'starting').unlink(missing_ok=True)
    (root/'resumed').touch()
    tick()
    assert saved()['code']=='switch_skipped' and active()==other.read_bytes(),saved()
    (root/'resumed').unlink()
    tick()
    # Payload observed between ticks resets the streak. Three fresh
    # misses must accumulate before another switch is permitted.
    assert status()=='protected' and active()==other.read_bytes()
    for _ in range(3):
        tick()
        if saved()['activeReserve']=='sample': break
    assert saved()['activeReserve']=='sample' and active()==sample.read_bytes(),saved()
    assert (root/'actions').read_text().splitlines()==['restart','restart']
    print('PASS confirmed backup failure, payload veto and replacement before restart',flush=True)
    pair.update(autoReturn=True)
    (root/HELPERS/'failover.json').write_text(json.dumps(pair))
    meta.write_text(json.dumps({'profiles':{'sample':{'reconnect':'persistent'}},'order':[]}))
    (root/'starting').unlink(missing_ok=True)
    tick()
    assert saved()['code']=='returned' and active()==(root/BACKUP).read_bytes(),saved()
    print('PASS managed temporary backup yields to recovered primary',flush=True)

with tempfile.TemporaryDirectory() as d:
    exercise(Path(d))
