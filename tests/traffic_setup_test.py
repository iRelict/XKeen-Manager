"""Exercise the stats wizard in a private local directory. Xray test/dump
use the real binary. Service operations, counters and the router are fixtures.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess as sp
from shlex import quote
import shutil
import tempfile

repo=Path(__file__).resolve().parents[1]
home=repo/"opt/etc/xkeen-manager"
back=home/"v140/backend"

def read(name):
    return (repo/name).read_text(encoding="utf-8")

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell",type=Path,default=Path(shutil.which("sh") or "sh"))
    parser.add_argument("--tools",type=Path)
    parser.add_argument("--xray",type=Path,required=True)
    options=parser.parse_args()
    sh=options.shell.resolve()
    xray=options.xray.resolve()
    if options.tools:
        os.environ["PATH"]=str(options.tools.resolve())+os.pathsep+os.environ["PATH"]
    with tempfile.TemporaryDirectory() as work:
        tmp=Path(work)
        opt=tmp/'opt'
        configs=opt/'etc/xray/configs'
        manager=opt/'etc/xkeen-manager'
        for sub in ('bin','sbin','var/log','var/run','tmp','etc/xkeen-manager/v140/backend','etc/xray/configs','etc/xray/dat'):
            (opt/sub).mkdir(parents=True,exist_ok=True)
        shutil.copyfile(back/'xray-config-snapshot.sh', manager/'v140/backend/xray-config-snapshot.sh')
        shutil.copyfile(back/'stats-setup.sh', manager/'v140/backend/stats-setup.sh')
        shutil.copyfile(home/'v140/jsonc-strip.awk', manager/'v140/jsonc-strip.awk')
        def stub(name,source):
            target=opt/name
            target.write_bytes(('#!/bin/sh\n'+source+'\n').encode())
            target.chmod(0o755)
        stub("bin/timeout",'shift; exec "$@"')
        stub("bin/flock",':')
        stub("bin/netstat",'if [ -e port-busy ]; then echo "tcp 0 0 0.0.0.0:10085 0.0.0.0:* LISTEN"; fi')
        stub("bin/pidof",'cat pid')

        if os.name == 'nt':
            stub('bin/chmod',':')
            stub('bin/ln', '''exec python -c "import os,sys;os.link(sys.argv[1],sys.argv[2])" "$1" "$2"''')
        stub("bin/sleep",':')
        stub("sbin/xkeen",'echo "$1" >> calls; echo 222 > pid')
        stub("etc/xkeen-manager/traffic.sh",'echo "traffic snapshot"')
        cfg=dict(policy=dict(levels={"0":{"handshake":9,"connIdle":75}}))
        (configs/'06_policy.json').write_text(json.dumps(cfg))
        (configs/'04_outbounds.json').write_text(json.dumps(dict(outbounds=[dict(protocol="freedom",tag="vless-reality")])))
        (configs/'05_routing.json').write_text('{"routing":{"rules":[{"type":"field","network":"tcp,udp","outboundTag":"vless-reality"}]}}')
        cfg_before={f:f.read_bytes() for f in configs.glob('*')}
        stub("sbin/xray",'''case "$1" in
        run) exec '''+quote(xray.as_posix())+''' "$@";;
        api) if [ "$(cat pid)" != 222 ] || [ -f offline ];then echo 'failed to dial 127.0.0.1:10085' >&2; exit 1;fi
        echo '{"stat":[{"name":"outbound>>>vless-reality>>>traffic>>>uplink"},{"name":"outbound>>>vless-reality>>>traffic>>>downlink"}]}' ;;
        *) exit 88;;
        esac''')
        code=read('tools/auto.sh').split('configure_local_stats() (')[1]
        (tmp/'test.sh').write_bytes(('set -eu\nprefix="$PWD/opt"\nPATH="$prefix/bin:$PATH"\nfirst_state=etc/xkeen-manager/first-run.pending\nconfigure_local_stats() ('+code+'\nconfigure_local_stats\n').encode())
        path=configs/'98_xkm-stats.json'
        def check(success):
            proc=sp.run([sh,"test.sh"],stdin=sp.DEVNULL,cwd=tmp,capture_output=True,timeout=22)
            msg=(proc.stdout+proc.stderr).decode('utf8','replace')

            assert 'Enter' not in msg and '?' not in msg
            assert (proc.returncode==0)==success,msg[-310:]
            assert all(f.read_bytes()==b for f,b in cfg_before.items())
            return msg
        # First connection (including browser): reuse its pending restart.
        snapshot = tmp/'bootstrap'
        shutil.copytree(configs, snapshot)
        first = tmp/'first.sh'
        first.write_text('''. "$PWD/opt/etc/xkeen-manager/v140/backend/xray-config-snapshot.sh"
. "$PWD/opt/etc/xkeen-manager/v140/backend/stats-setup.sh"
PATH="$PWD/opt/bin:$PATH"
xkm_first_stats "$PWD/bootstrap" "$PWD/prepared" "$PWD/opt/etc/xkeen-manager/v140" "$PWD/opt/sbin/xray" "$PWD/opt/etc/xray/dat"
''',encoding='utf-8')
        sp.run([sh,first],cwd=tmp,stdin=sp.DEVNULL,check=True,timeout=22)
        candidate=tmp/'prepared/fragment'
        assert json.loads(candidate.read_bytes())['api']['listen']=='127.0.0.1:10085'
        assert not path.exists() and not (tmp/'calls').exists()
        (tmp/'pid').write_text('111')
        (tmp/'port-busy').touch()
        check(False)
        (tmp/'port-busy').unlink()
        assert not path.exists()
        (tmp/'offline').touch()
        check(False)
        assert not path.exists() and (tmp/'calls').read_text().count('-restart')==2
        (tmp/'pid').write_text('111')
        (tmp/'offline').unlink()
        (configs/'07_existing.json').write_text('{"api":{"tag":"custom"}}')
        check(False)
        assert not path.exists()
        (configs/'07_existing.json').unlink()
        assert '98_xkm-stats.json' in check(True)
        assert json.loads(path.read_bytes())['policy']['levels']==cfg['policy']['levels']
        assert json.loads(path.read_bytes())['api']['listen']=='127.0.0.1:10085'
        assert 'Статистика уже включена.' in check(True)
        assert (tmp/'calls').read_text().count('-restart')==3
        assert (opt/'var/log/xkeen-manager-traffic.log').read_text().strip()=='traffic snapshot'
        print('PASS stats: automatic setup, occupied port, fallback to previous start, verified counters, repeat')

if __name__=="__main__":
    main()
