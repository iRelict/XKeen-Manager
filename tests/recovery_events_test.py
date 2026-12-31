"""Exercise incident continuity and the one-time dev9 migration with actual jq."""
import json
from pathlib import Path
import subprocess
import tempfile

FILTER = Path(__file__).resolve().parents[1] / 'opt/etc/xkeen-manager/recovery-log.jq'


def update(data, event, ts, key='boot/profile', mode='persistent', name='A'):
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / 'old'
        path.write_text(json.dumps(data))
        args = ['jq', '-cen', '--slurpfile', 'old', str(path), '--argjson', 'ts', str(ts)]
        for label, value in [('event', event), ('key', key), ('mode', mode), ('name', name)]:
            args += ['--arg', label, value]
        return json.loads(subprocess.check_output([*args, '-f', str(FILTER)]))


def test_history():
    rows = [dict(start=start, end=end, name='A', mode='persistent', failed=n, restarts=r, status=st)
            for start, end, n, r, st in [(0,1,1,0,'interrupted'),(3,10,3,0,'interrupted'),
                                        (10,18,3,0,'interrupted'),(18,30,9,2,'restored')]]
    legacy = dict(events=rows.copy(), totals={'A':dict(incidents=8,restored=3,restarts=4)}, pending=None)
    log = update(legacy,'init',31)
    assert log['totals']['A']==dict(incidents=6,restored=3,restarts=4)
    assert log['events']==[rows[0],dict(rows[-1], start=3, failed=15)]
    assert update(log,'init',32)==log
    legacy['pending']=dict(legacy['events'].pop(),key='boot/123',status='retrying')
    del legacy['pending']['end']
    resumed=update(legacy,'success',31)
    assert resumed['events'][-1]['failed']==15 and resumed['events'][-1]['status']=='restored'
    log=update(log,'failed',60)
    log=update(log,'unavailable',61)
    log=update(log,'restarted',63)
    log=update(log,'failed',120)
    done=update(log,'success',180)
    assert done['events'][-1]==dict(rows[-1],start=60,end=180,failed=2,restarts=1,restartAt=63),done
    for kwargs in [dict(ts=500),dict(ts=121,key='boot2/profile'),dict(ts=121,key='boot/new'),
                   dict(ts=121,mode='normal'),dict(ts=121,name='B')]:
        changed=update(log,'failed',**kwargs)
        assert changed['events'][-1]['status']=='interrupted' and changed['pending']['failed']==1
    waiting=update(log,'monitoring',121)
    assert waiting['pending']['status']=='exhausted'
    assert update(waiting,'success',135)['events'][-1]['status']=='restored'
    for event in ['interrupt','switched','exhausted']:
        assert update(log,event,130)['pending'] is None
    print('PASS contiguous only, v1 to v2 migration, idempotency, interruption, recovery and boundaries')


if __name__ == '__main__':
    test_history()
