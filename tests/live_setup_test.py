"""Exercise the panel live probe wizard with real Xray validation and fake service control."""
import json
from pathlib import Path
import shlex
import shutil
import tempfile

from routing_foreign_categories_test import Fixture, BACKEND, WEB, ROOT, LIVE, STATE, read, write, script


def exercise(work, model):
    shell, jq, xray = (Path(shutil.which(cmd)) for cmd in ('sh', 'jq', 'xray'))
    f = Fixture(work, model, (shell, jq, xray, None))
    for path in (WEB/'live.cgi', BACKEND/'live.sh'):
        source = (ROOT/path).read_text()
        source = '\n'.join('export PATH="$PWD/bin:$PATH"' if line.startswith('export PATH=') else line
                           for line in source.splitlines()) + '\n'
        (work/path).write_text(source.replace('/opt/', './opt/').replace('/proc/', './proc/'))
    script(work/'bin/xray', 'exec '+shlex.quote(str(xray))+' "$@"')
    script(work/'bin/netstat', 'cat sockets')
    script(work/'opt/sbin/xkeen', 'echo restart >> restarts\necho $(($(cat test-pid)+1)) > test-pid')
    sockets = work/'sockets'
    sockets.write_text('')
    apply = dict(action='apply', confirmed=True)
    check = dict(action='validate')
    def request(body=None, status=200):
        return f.request('live.cgi', body, status)['state']

    assert request() == 'missing'
    assert request(dict(action='apply'), 400) == 'invalid'
    assert request(dict(apply, port=1234), 400) == 'invalid'
    route = work/LIVE
    original = route.read_bytes()
    assert request(check) == 'validated'
    assert original == route.read_bytes()
    sockets.write_text('tcp 0 0 0.0.0.0:18087 0.0.0.0:* LISTEN 9/other\n')
    assert request(apply, 409) == 'conflict'
    sockets.write_text('')
    write(route, dict(read(route), external=True))
    assert request(apply, 409) == 'invalid_config'
    route.write_bytes(original)
    (work/'test-pid').write_text('100')
    assert request(apply, 500) == 'rolledback'
    assert original == route.read_bytes() and not (work/STATE).exists()
    assert (work/'restarts').read_text().splitlines() == ['restart']*2

    (work/'test-pid').unlink()
    assert request(apply) == 'prepared'
    assert request(apply) == 'prepared'
    assert not (work/'test-pid').exists()
    health = read(route)
    assert [i['port'] for i in health.pop('inbounds')] == [18087,18088]
    assert health['routing']['rules'].pop(0)['outboundTag'] == 'vless-reality'
    assert health == json.loads(original)
    (work/'test-pid').write_text('103')
    assert request(check, 409) == 'inactive'
    proc = work/'proc/103'
    proc.mkdir(parents=True)
    (proc/'comm').write_text('xray')
    (proc/'stat').write_text('103 ' + '0 '*21)
    sockets.write_text(''.join(f'tcp 0 0 127.0.0.1:{port} 0.0.0.0:* LISTEN 103/xray\n' for port in (18087,18088)))
    assert request() == request(apply) == 'ready'
    assert len((work/'restarts').read_text().splitlines()) == 2

    # Successful first enable while running. The restarted PID must own both listeners.
    route.write_bytes(original)
    (work/'test-pid').write_text('102')
    sockets.rename(work/'ready-sockets')
    sockets.write_text('')
    script(work/'opt/sbin/xkeen', 'echo 103 > test-pid\ncp ready-sockets sockets')
    assert request(check) == 'validated'
    assert request(apply) == 'ready'
    assert request() == 'ready'


if __name__ == '__main__':
    for model in ('NC-1012', 'KN-1011'):
        with tempfile.TemporaryDirectory() as tmp:
            exercise(Path(tmp), model)
            print(model, 'live checks OK')
