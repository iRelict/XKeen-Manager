"""Run in a fresh Linux network namespace. Requires jq, Xray and iptables."""
import json
import os
import sys
import socket
import hashlib
import time
from pathlib import Path
import shutil
import subprocess as sp
import tempfile


def check_routes(active, mode):
    # Two local inbounds reach the same test listener through different tags.
    import time
    with socket.socket() as dest:
        dest.bind(('127.0.0.1',0))
        dest.listen(4)
        dest.settimeout(0.5)
        config=json.loads(active.read_text())
        tags=['direct','vless-reality']
        config['inbounds']=[dict(tag='in'+tag,listen='127.0.0.1',port=18300+i,
            protocol='dokodemo-door',settings=dict(address='127.0.0.1',port=dest.getsockname()[1],network='tcp'))
            for i,tag in enumerate(tags)]
        config['routing']={'rules':[dict(type='field',inboundTag=['in'+tag],outboundTag=tag) for tag in tags]}
        Path('flow.json').write_text(json.dumps(config))
        with sp.Popen(['xray','run','-c','flow.json'],stdout=sp.DEVNULL) as proc:
            try:
                for i,tag in enumerate(tags):
                    for attempt in range(60):
                        assert proc.poll() is None
                        try:
                            client=socket.create_connection(('127.0.0.1',18300+i),timeout=1)
                            break
                        except ConnectionRefusedError:
                            time.sleep(.05)
                    else:
                        raise AssertionError('Xray startup timeout')
                    with client:
                        client.sendall(b'test')
                        try:
                            peer,_=dest.accept()
                        except socket.timeout:
                            assert not (mode=='selective' and tag=='direct')
                        else:
                            with peer:
                                peer.settimeout(1)
                                assert peer.recv(4)==b'test'
                                assert mode=='selective' and tag=='direct'
                print('PASS Xray payload routing',mode,flush=True)
            finally:
                proc.terminate()


def main():
    ns = os.readlink('/proc/self/ns/net')
    if len(sys.argv)==1:
        sp.run(['unshare','-Urn',sys.executable,'-B',__file__,ns],check=True)
        return
    if sys.argv[1] == ns or {name for _,name in socket.if_nameindex()} != {'lo'}:
        raise SystemExit('Refusing to modify the host firewall.')
    sp.run(['ip','link','set','lo','up'],check=True)
    root = Path.cwd()
    web = Path('opt/share/www/xkeen-manager')
    base = Path('opt/etc/xkeen-manager')
    active = Path('opt/etc/xray/configs/04_outbounds.json')
    with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
        os.chdir(tmp)
        for directory in (web, base/'v140/backend', active.parent, 'opt/etc/ndm/netfilter.d',
                          'opt/etc/init.d', 'opt/var/run', 'opt/var/log', 'opt/tmp', 'opt/bin', 'opt/sbin'):
            Path(directory).mkdir(parents=True, exist_ok=True)

        def script(path, contents):
            path = Path(path)
            path.write_text(contents, encoding='utf8')
            path.chmod(0o755)
        for f in (web/'control.cgi', base/'v140/backend/live.sh', web/'guard.cgi', base/'guard.sh', base/'v140/backend/xray-config-snapshot.sh'):
            script(f, (root/f).read_text(encoding='utf8').replace('/opt/', './opt/'))
        for tool in ('xray','jq','iptables','ip6tables','iptables-restore','ip6tables-restore'):
            target = Path('opt/sbin')/tool
            binary = shutil.which(tool)
            assert binary, tool
            script(target, '#!/bin/sh\nexec "'+binary+'" "$@"\n')
        script('opt/bin/pidof','#!/bin/sh\ncat pid\n')
        script('opt/sbin/xkeen','#!/bin/sh\necho "$1" >> calls\ncase "$1" in -stop) rm -f pid;; -restart) echo $$ > pid;; esac\n')
        Path('pid').write_text('12345')
        script('opt/etc/ndm/netfilter.d/proxy.sh',"""mode_proxy='Hybrid'
policy_mark='0xffffaab'
policy_mark_full='0xffffaac'
user_policies=''
""")
        cfg = {'outbounds':[{'tag':'direct','protocol':'freedom'},
               {'tag':'vless-reality','protocol':'vless','settings':{'vnext':[
                   {'address':'127.0.0.1','port':443,'users':[{'id':'01234567-1234-1234-1234-123456789abc','encryption':'none'}]}]}}]}
        active.write_text(json.dumps(cfg))
        profile = Path('opt/etc/xray/04_outbounds_Test.bak')
        profile.write_bytes(active.read_bytes())

        def call(file='guard', code=200, **args):
            payload = json.dumps(args)
            env = dict(os.environ, REMOTE_USER='admin', REQUEST_METHOD='POST' if args else 'GET',
                       HTTP_HOST='local',XKM_ALLOWED_HOST='local',HTTP_X_XKEEN_MANAGER='1',
                       CONTENT_LENGTH=str(len(payload)))
            out = sp.check_output([web/(file+'.cgi')], input=payload, env=env, text=True, timeout=30)
            assert out.startswith('Status: '+str(code)), (out,Path('opt/var/log/xkeen-manager-control.log').read_text() if Path('opt/var/log/xkeen-manager-control.log').exists() else '')
            return json.loads(out.split('\n\n')[1])

        assert call()['mode']=='off'
        call(mode='restore',code=400)
        restore = Path('opt/sbin/ip6tables-restore')
        original = restore.read_text()
        script(restore,'#!/bin/sh\nexit 1\n')
        call(mode='strict', code=503)
        assert call()['mode']=='off'
        script(restore, original)
        for mode in ('selective','strict'):
            assert call(mode=mode)['ready']
            if mode=='strict':
                assert call()['tripped']
                for result in (True,False,True):
                    (base/'results.json').write_text(json.dumps({'Test':{
                        'fingerprint':hashlib.md5(active.read_bytes()).hexdigest(),
                        'checked_at':int(time.time()),'available':result}}))
                    sp.check_call([base/'guard.sh','restore'])
                    state=call()
                    assert state['ready'] and state['tripped'] != result
                    for fw in ('iptables','ip6tables'):
                        rules=sp.check_output([fw,'-t','mangle','-S','PREROUTING'],text=True)
                        assert ('-j XKM_OFFLINE' in rules) != result
                        if not result:
                            chain=sp.check_output([fw,'-t','mangle','-S','XKM_OFFLINE'],text=True)
                            assert 'addrtype' not in chain
                            if fw=='iptables':
                                assert '-d 127.0.0.1/32 -j RETURN' in chain
                                assert '-d 192.168.0.0/16 -j RETURN' in chain
            for tool in ('iptables','ip6tables'):
                sp.check_call([tool,'-D','FORWARD','-j','XKM_GUARD'])
                assert not call()['ready']
                sp.check_call(['opt/etc/ndm/netfilter.d/xkm-guard.sh'])
                assert call()['ready']
            call('control',action='disconnect',name='Test')
            assert call()['paused']
            exits=json.loads(active.read_text())['outbounds']
            assert exits[1]=={'protocol':'blackhole','tag':'vless-reality','settings':{}}
            assert exits[0]['protocol']==('freedom' if mode=='selective' else 'blackhole')
            check_routes(active,mode)
            assert '-stop' not in Path('calls').read_text()
            paused=active.read_bytes()
            ticket=call('control',action='connect',name='Test',allowUndo=True)['undo']
            call('control',action='cancel',name='Test',undo=ticket)
            assert call()['paused'] and active.read_bytes()==paused
            assert '-stop' not in Path('calls').read_text()
            call('control',action='connect',name='Test')
            assert active.read_bytes()==profile.read_bytes()
            assert not call()['paused']
        script('opt/sbin/ip6tables','#!/bin/sh\nexit 1\n')
        assert not call()['ready']
        call('control',action='disconnect',name='Test',code=409)
        assert active.read_bytes()==profile.read_bytes()
        script('opt/sbin/ip6tables','#!/bin/sh\nexec "'+shutil.which('ip6tables')+'" "$@"\n')
        assert call(mode='off')['mode']=='off'
        call('control',action='disconnect',name='Test')
        assert Path('calls').read_text().endswith('-stop\n')
        os.chdir(root)
    print('PASS guard, IPv4/IPv6 repair, selective/strict disconnect, reconnect, failure and off')


if __name__ == '__main__':
    main()
