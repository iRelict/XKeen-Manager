"""Exercise VPN control/health CGI contention in a temporary local tree.

Run with Python 3, POSIX sh, jq, flock and coreutils.
Use --baseline and --repo to reproduce the original conflict in a v1.4.0 tree.
On Windows pass Git for Windows sh.exe and a directory with MSYS2 flock/coreutils.
The test uses real file locks and processes, with no VPN service or network traffic.
"""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
WEB = Path("opt/share/www/xkeen-manager")
HELPERS = Path("opt/etc/xkeen-manager")
CONFIGS = Path("opt/etc/xray/configs")
LOCK = Path("opt/var/run/xkeen-manager.flock")
PROBE_LOCK = Path("opt/var/run/xkeen-manager-probe.flock")
BACKUP = Path("opt/etc/xray/04_outbounds_fixture.bak")
RESULTS = HELPERS / "results.json"

SCRIPTS = {
    "bin/netstat": """if [ "$1" = -lntp ] && [ -f probe.pid ]; then
    for port in 18081 18089; do echo "tcp 0 0 127.0.0.1:$port 0.0.0.0:* LISTEN $(cat probe.pid)/xkm-probe"; done
fi""",
    "bin/usleep": "sleep 0.05",
    "bin/curl": """printf ready > curl-ready
i=0
while [ ! -f finish-probe ] && [ "$i" -lt 160 ]; do
    sleep 0.1
    i=$((i + 1))
done
[ -f finish-probe ] || exit 1
printf '%s\n' curl >> curl.log
printf '%s 0.120' "${XKM_TEST_HTTP_STATUS:-204}"
""",
    "bin/pidof": 'cat xray.pid 2>/dev/null',
    "opt/sbin/xray": """[ "$1 $2" = "run -test" ] && exit 0
echo $$ > probe.pid
exec sleep 30
""",
    "opt/sbin/xkeen": """exec 7>opt/var/run/xkeen-manager.flock
if flock -n 7; then
    echo 'Shared lock was not held during manual operation' >&2
    exit 1
fi
printf '%s\\n' "$1" >> manual.log
case "$1" in
    -restart) printf '223\\n' > xray.pid ;;
    -stop) rm -f xray.pid ;;
    *) exit 1 ;;
esac
""",
    "opt/etc/xkeen-manager/traffic.sh": '[ "$1" = --locked ]',
    "opt/share/www/xkeen-manager/profiles.cgi": """printf 'Status: 200 OK\\r\\nContent-Type: application/json\\r\\n\\r\\n'
printf '[{"name":"fixture"}]\\n'
""",
}


def shell_script(path, content):
    path.write_text("#!/bin/sh\n" + content + "\n", encoding="utf-8", newline="\n")
    path.chmod(0o755)


def localize(source):
    source = source.replace(source.splitlines()[2], 'export PATH="$PWD/bin:$PATH"', 1)
    source = source.replace("/opt/", "./opt/")
    return source.replace('ln -s ./opt/sbin/xray', 'ln -s "$PWD/opt/sbin/xray"')


class Stand:
    def __init__(self, work, tools):
        self.work = work
        self.shell, jq, extra_bin, repo = tools
        self.env = os.environ.copy()
        path_entries = [str(self.shell.parent)]
        if extra_bin:
            path_entries.insert(0, str(extra_bin))
        self.env["PATH"] = os.pathsep.join([*path_entries, self.env.get("PATH", "")])
        for directory in ("bin", str(WEB), str(HELPERS), str(CONFIGS), "opt/etc/xray/dat",
                          "opt/var/run", "opt/var/log", "opt/tmp", "opt/sbin"):
            (work / directory).mkdir(parents=True, exist_ok=True)
        for target in (WEB / "check.cgi", WEB / "control.cgi", HELPERS / "autocheck.sh"):
            script = work / target
            script.write_text(localize((repo / target).read_text(encoding="utf-8")),
                              encoding="utf-8", newline="\n")
            script.chmod(0o755)
            subprocess.run([str(self.shell), "-n", str(script)], env=self.env, check=True)
        helper = HELPERS / "v140/backend/xray-config-snapshot.sh"
        if (repo / helper).is_file():
            (work / helper).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(repo / helper, work / helper)
        live = HELPERS / "v140/backend/live.sh"
        (work / live).parent.mkdir(parents=True, exist_ok=True)
        if (repo / live).is_file():
            (work / live).write_text((repo / live).read_text().replace("/opt/", "./opt/").replace("/proc/", "./proc/"))
        (work / HELPERS / "autocheck.enabled").touch()
        for path, source in SCRIPTS.items():
            shell_script(work / path, source)
        jq_name = "jq-native.exe" if os.name == "nt" else "jq-native"
        shutil.copy2(jq, work / "bin" / jq_name)
        binary_flag = " -b" if os.name == "nt" else ""
        shell_script(work / "bin/jq", f'exec "${{0%/*}}/{jq_name}"{binary_flag} "$@"')
        profile = {"outbounds": [{"tag": "vless-reality", "protocol": "vless"}]}
        (work / BACKUP).write_text(json.dumps(profile), encoding="utf-8")
        shutil.copyfile(work / BACKUP, work / CONFIGS / "04_outbounds.json")
        (work / RESULTS).write_text('{"other":{"available":true}}\n', encoding="utf-8")
        (work / "xray.pid").write_text("123\n", encoding="utf-8")

    def cgi(self, command, **fields):
        data = json.dumps({"name": "fixture", **fields}).encode("utf-8")
        env = dict(self.env, REMOTE_USER="admin", REQUEST_METHOD="POST",
                   HTTP_X_XKEEN_MANAGER="1", HTTP_HOST="xkeen-test.lan:8091", XKM_ALLOWED_HOST="xkeen-test.lan:8091",
                   CONTENT_LENGTH=str(len(data)))
        return subprocess.run([str(self.shell), str(WEB / command)], cwd=self.work,
                              env=env, input=data, capture_output=True, timeout=8, check=True)

    def sh(self, command):
        return subprocess.run([str(self.shell), "-c", command], cwd=self.work,
                              env=self.env, capture_output=True, timeout=8)

    def lockable(self, path=LOCK):
        proc = self.sh(f"exec 7>{shlex.quote(path.as_posix())}; flock -n 7")
        assert proc.returncode in (0, 1), (proc.returncode, proc.stderr)
        assert not proc.stderr, proc.stderr
        return proc.returncode == 0

    def wait_ready(self, marker, process):
        deadline = time.monotonic() + 10
        while not (self.work / marker).exists():
            if process.poll() is not None:
                raise AssertionError((marker, process.communicate()))
            if time.monotonic() >= deadline:
                raise AssertionError(f"Timed out waiting for {marker}")
            time.sleep(0.03)

    @contextmanager
    def background(self):
        with subprocess.Popen([str(self.shell), str(HELPERS / "autocheck.sh")], cwd=self.work,
                              env=self.env, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE) as process:
            try:
                self.wait_ready("curl-ready", process)
                yield process
            finally:
                (self.work / "finish-probe").touch()
                try:
                    process.communicate(timeout=8)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.communicate()
                    raise

    def finish_check(self, process):
        (self.work / "finish-probe").touch()
        out, err = process.communicate(timeout=8)
        assert process.returncode == 0, (out, err)
        return out.decode("utf-8")

    @contextmanager
    def hold_main_lock(self):
        cmd = f"""exec 7>{shlex.quote(LOCK.as_posix())}
        flock -n 7 || exit 1
        printf ready > lock-held
        i=0
        while [ ! -f release-lock ] && [ "$i" -lt 100 ]; do
            sleep 0.1
            i=$((i + 1))
        done
        """
        with subprocess.Popen([str(self.shell), "-c", cmd], cwd=self.work, env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as holder:
            try:
                self.wait_ready("lock-held", holder)
                yield
            finally:
                (self.work / "release-lock").touch()
                out, err = holder.communicate(timeout=5)
                assert holder.returncode == 0, (out, err)


def response(proc, status):
    headers, payload = proc.stdout.split(b"\r\n\r\n", 1)
    assert headers.startswith(f"Status: {status} ".encode()), (proc.stdout, proc.stderr)
    return json.loads(payload)["message"]


def test_baseline(stand):
    stand.env["XKM_TEST_HTTP_STATUS"] = "000"
    started = time.monotonic()
    with stand.background() as probe:
        assert not stand.lockable(), "Original check should hold the shared lock during curl"
        rejected = response(stand.cgi("control.cgi", action="connect"), 409)
        assert "Другая операция" in rejected
        assert probe.poll() is None
        elapsed = time.monotonic() - started
        assert "fixture: OK" in stand.finish_check(probe)
    assert stand.lockable()
    print(f"PASS reproduced HTTP 409; shared lock held at {elapsed:.2f}s after autocheck start, "
          "released after the probe finished")


def test_parallel_switch(stand):
    stand.env["XKM_TEST_HTTP_STATUS"] = "000"
    with stand.background() as probe:
        assert stand.lockable(), "Network wait must leave the shared lock available"
        assert not stand.lockable(PROBE_LOCK), "The probe lock must cover the network wait"
        duplicate = response(stand.cgi("check.cgi",diagnostic="stability"), 409)
        assert "Проверка VPN уже выполняется" in duplicate
        response(stand.cgi("control.cgi", action="connect"), 200)
        assert (stand.work / "manual.log").read_text().splitlines() == ["-restart"]
        assert probe.poll() is None
        assert "fixture: OK" in stand.finish_check(probe)
    assert stand.lockable() and stand.lockable(PROBE_LOCK)
    assert len((stand.work / "curl.log").read_text().splitlines()) == 18
    assert "fixture" not in json.loads((stand.work / RESULTS).read_text()), "stale session"
    print("PASS manual switch completes during a failed probe; a second probe still gets 409")


def test_scheduled_priority(stand):
    with stand.background() as probe:
        assert stand.lockable(Path("opt/var/run/xkeen-manager-probe-fresh.flock"))
        assert stand.lockable(Path("opt/var/run/xkeen-manager-probe-live.flock"))
        assert not stand.lockable(Path("opt/var/run/xkeen-manager-probe-stability.flock"))
        shell_script(stand.work / "bin/curl", 'echo "204 0.250"')
        stand.env["XKM_PROBE_PRIORITY"] = "failover"
        response(stand.cgi("check.cgi"), 200)
        assert probe.poll() is None
        assert "fixture: OK" in stand.finish_check(probe)
    assert json.loads((stand.work/RESULTS).read_text())["fixture"]["latency"] == 250
    print("PASS failover probes do not wait for an hourly transfer test")


def manual_priority(stand, name):
    work = stand.work
    shutil.copyfile(work/BACKUP, work/'opt/etc/xray/04_outbounds_other.bak')
    shell_script(work/'bin/curl', r"""
while [ "$1" != -o ]; do shift; done
echo "${XKM_HOURLY:-manual}" >> calls
touch curl-ready
while [ ! -f finish-probe ]; do sleep 0.05; done
case "$*" in
 *gstatic*) echo '204 0.125';;
 *cloudflare*) dd if=/dev/zero of="$2" bs=1024 count=512 2>/dev/null; echo '200 0.300';;
 *github*) echo 'User-agent: *' > "$2"; echo '200 0.200';;
esac""")
    with stand.background() as probe:
        def request(n, run=''):
            return stand.cgi('check.cgi',name=name,diagnostic='stability',round=n,run=run)
        response(request(1),409)
        (work/'finish-probe').touch()
        lane=Path('opt/var/run/xkeen-manager-probe-stability.flock')
        deadline=time.monotonic()+5
        while not stand.lockable(lane):
            assert time.monotonic()<deadline
            time.sleep(0.05)
        time.sleep(1.5)
        assert probe.poll() is None and stand.lockable() and stand.lockable(PROBE_LOCK)
        token=''
        for n in (1,2,3):
            result=request(n,token)
            assert b'200 OK' in result.stdout, result.stdout
            token=json.loads(result.stdout.split(b'\r\n\r\n')[1])['run']
        output=stand.finish_check(probe)
    same=name=='fixture'
    assert ('проверено вручную' if same else 'fixture: OK') in output,output
    assert (work/'calls').read_text().splitlines()==['1']*3+['manual']*9+['1']*(0 if same else 6)
    cache=json.loads((work/'opt/var/run/xkm-stability.json').read_text())
    assert len(cache[name]['history'])==1 and cache[name]['last']['hourly'] is False
    assert cache[name]['last']['hits']==9
    assert cache['fixture']['last']['hourly'] is (not same)
    assert not (work/'manual.log').exists()
    print('PASS manual priority, no duplicate transfers, same profile:',same)


def test_same_profile_priority(stand):
    manual_priority(stand,'fixture')


def test_other_profile_priority(stand):
    manual_priority(stand,'other')


def test_scheduled_writer(stand):
    from concurrent.futures import ThreadPoolExecutor

    with stand.hold_main_lock(), ThreadPoolExecutor(max_workers=1) as tasks:
        response(stand.cgi("check.cgi"), 409)
        stand.env["XKM_PROBE_PRIORITY"] = "failover"
        (stand.work / "finish-probe").touch()
        scheduled = tasks.submit(stand.cgi, "check.cgi")
        time.sleep(0.5)
        assert not scheduled.done(), "Scheduled check dropped during traffic collection"
        (stand.work / "release-lock").touch()
        response(scheduled.result(timeout=7), 200)
    assert json.loads((stand.work / RESULTS).read_bytes())["fixture"]["available"]
    print("PASS scheduled check waits for the statistics writer, interactive probe still gets 409")


def test_wait_limit(stand):
    with stand.hold_main_lock():
        inode = (stand.work / LOCK).stat().st_ino
        start = time.monotonic()
        response(stand.cgi("control.cgi", action="disconnect"), 409)
        elapsed = time.monotonic() - start
        assert 1.8 <= elapsed < 5, elapsed
        assert not (stand.work / "manual.log").exists()
        assert (stand.work / LOCK).stat().st_ino == inode
    print(f"PASS manual switch waits up to the lock deadline ({elapsed:.2f}s), then returns 409")


def test_wait_success(stand):
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=1) as tasks, stand.hold_main_lock():
        request = tasks.submit(stand.cgi, "control.cgi", action="disconnect")
        time.sleep(0.4)
        assert not request.done(), "Manual control must wait briefly for the current writer"
        (stand.work / "release-lock").touch()
        response(request.result(timeout=5), 200)
    assert (stand.work / "manual.log").read_text().splitlines() == ["-stop"]
    last = json.loads((stand.work / HELPERS / "vpn-history.json").read_bytes())[-1]
    assert last["kind"]=="disconnect" and last["from"]=="fixture" and last["to"]==""
    print("PASS confirmed disconnection recorded after writer released the lock")


def enable_autocheck(stand):
    (stand.work / HELPERS / "autocheck.enabled").touch()
    # Record the conflict delay without slowing down the real contention tests.
    shell_script(stand.work / "bin/sleep", """
if [ "$1" = 3 ]; then
    echo retry >> delays.log
    if [ -f disable-during-wait ]; then rm -f opt/etc/xkeen-manager/autocheck.enabled; fi
    exit 0
fi
[ "$1" = 1 ] && exit 0
PATH=${PATH#*:} exec sleep "$@"
""")


def test_autocheck_retry(stand):
    enable_autocheck(stand)
    shell_script(stand.work / WEB / "profiles.cgi", r"""
printf 'Status: 200 OK\r\nContent-Type: application/json\r\n\r\n'
printf '[{"name":"busy"},{"name":"ok"},{"name":"down"},{"name":"broken"},{"name":"busy2"}]\n'
""")
    shell_script(stand.work / WEB / "check.cgi", r"""
name=$(jq -er '.name') || exit 1
echo "$name" >> requests.log
case "$name" in
    busy) [ -f delays.log ] || { echo 'Status: 409 Conflict'; exit 0; } ;;
    busy2) echo 'Status: 409 Conflict'; exit 0 ;;
    broken) echo 'Status: 500 Internal Server Error'; exit 0 ;;
esac
printf 'Status: 200 OK\r\n\r\n{"scope":"stability","run":"abc","targets":[{},{},{}]}\n'
""")
    first = ["busy"] + ["ok"]*3 + ["down"]*3 + ["broken", "busy2"]
    for disabled in (False, True):
        for log in ("delays.log", "requests.log"):
            (stand.work / log).unlink(missing_ok=True)
        if disabled:
            (stand.work / "disable-during-wait").touch()
        result = stand.sh("sh opt/etc/xkeen-manager/autocheck.sh")
        assert result.returncode == 0, result.stderr
        assert (stand.work / "delays.log").read_text().splitlines() == ["retry"]
        expected = first if disabled else first + ["busy"]*3 + ["busy2"]
        assert (stand.work / "requests.log").read_text().splitlines() == expected
        if not disabled:
            assert "busy: OK" in result.stdout.decode().splitlines()
            assert "busy2: занято, пропуск" in result.stdout.decode()
    print("PASS one delayed retry for conflicts only, cancelled when autocheck is disabled")


def test_profile_series(stand):
    work = stand.work
    before=(work/RESULTS).read_bytes()
    shell_script(work/'bin/curl',r"""
while [ "$1" != -o ]; do shift; done
echo "$*" >> calls
case "$*" in
 *gstatic*) echo '204 0.125';;
 *cloudflare*)
    if [ ! -f seen ]; then touch seen; echo "000 0.1"; exit 28; fi
    dd if=/dev/zero of="$2" bs=1024 count=512 2>/dev/null
    echo '200 0.300';;
 *github*)
    if [ -f disable ]; then rm -f opt/etc/xkeen-manager/autocheck.enabled; fi
    echo 'User-agent: *' > "$2"; echo '200 0.200';;
esac""")
    def scores():
        return json.loads((work/'opt/var/run/xkm-stability.json').read_text())['fixture']['history']
    result=stand.sh('sh opt/etc/xkeen-manager/autocheck.sh')
    assert b'fixture: OK' in result.stdout, (result.stderr,result.stdout)
    assert len(scores())==1 and scores()[0]['hits']==9
    assert scores()[0]['retries']==1 and scores()[0]['hourly'] and scores()[0]['latency']==125
    assert len((work/'calls').read_text().splitlines())==10
    (work/'disable').touch()
    assert stand.sh('sh opt/etc/xkeen-manager/autocheck.sh').returncode==0
    assert len(scores())==1 and len((work/'calls').read_text().splitlines())==13
    assert (work / RESULTS).read_bytes()==before
    print('PASS 9 targets, only one missed target retried, cancellation does not overwrite score')


def test_manual_series(stand):
    work = stand.work
    (work / "finish-probe").touch()
    (work / CONFIGS / "04_outbounds.json").write_text('{}')
    (work / HELPERS / "meta.json").write_text('{"profiles":{},"order":[]}')
    (work / WEB / "profiles.cgi").write_text(localize((ROOT / WEB / "profiles.cgi").read_text()))
    stand.env['XKM_TEST_HTTP_STATUS']='503'
    shell_script(work / "bin/sleep", 'if [ "$1" != 2 ]; then PATH=${PATH#*:} exec sleep "$@"; fi')
    def check(t=''):
        p = stand.cgi('check.cgi', series=True, retryToken=t)
        response_data=json.loads(p.stdout.split(b'\r\n\r\n',1)[1])
        assert p.stdout.startswith(b'Status: 200 OK'), (response_data,p.stderr)
        assert stand.lockable() and stand.lockable(PROBE_LOCK)
        return response_data
    def profile():
        listing=stand.cgi('profiles.cgi')
        return json.loads(listing.stdout.split(b'\r\n\r\n',1)[1])[0]
    interrupted = check()
    assert response(stand.cgi("check.cgi", series=True, retryToken=interrupted['retryToken'], cancel=True),200) == 'cancelled'
    assert profile()['retry'] is None and profile()['check'] is None
    first = check()
    assert first['retry']==1 and profile()['retry']==1 and profile()['check'] is None
    second = check(first['retryToken'])
    assert second['retry']==2 and profile()['retry']==2 and profile()['check'] is None
    assert check(first['retryToken'])['message']=='skipped'
    stand.env['XKM_TEST_HTTP_STATUS']='204'
    final = check(second['retryToken'])
    assert final['available'] and final['attempts']==3 and not profile()['retry']
    assert profile()['check']['attempts']==3
    assert len(profile()['check']['history'])==1
    stand.env['XKM_TEST_HTTP_STATUS']='503'
    old=check()['retryToken']
    assert profile()['check']['available']
    shutil.copyfile(work / BACKUP, work / CONFIGS / '04_outbounds.json')
    assert check(old)['message']=='skipped'
    (work / CONFIGS / "04_outbounds.json").write_text('{}')
    old=check()['retryToken']
    stand.env['XKM_TEST_HTTP_STATUS']='204'
    assert check()['available'] and check(old)['message']=='skipped'
    assert profile()['check']['attempts']==1
    assert [r['attempts'] for r in profile()['check']['history']]==[3,1]
    # Preserve pre-upgrade data without inventing a first-attempt success.
    saved=json.loads((work / RESULTS).read_text())
    saved['fixture']['history']=[{'at':i,'ms':88} for i in range(32)]
    (work / RESULTS).write_text(json.dumps(saved))
    assert check()['attempts']==1
    entries=profile()['check']['history']
    assert len(entries)==32 and entries[0]=={'at':1,'ms':88} and entries[-1]['attempts']==1
    print('PASS manual retry state, free locks, no transient red result, stale tokens and new session')


def test_interval(stand):
    work = stand.work
    api = work / WEB / "autocheck.cgi"
    api.write_text(localize((ROOT / WEB / "autocheck.cgi").read_text()))
    cron = work / "opt/var/spool/cron/crontabs/root"
    cron.parent.mkdir(parents=True)
    cron.write_text("* * * * * ./opt/etc/xkeen-manager/autocheck.sh --tick >/dev/null 2>&1 # xkm-auto\n")
    def request(body="", status=200):
        env = dict(stand.env, REMOTE_USER="admin", HTTP_X_XKEEN_MANAGER="1", HTTP_HOST="test",
                   XKM_ALLOWED_HOST="test", REQUEST_METHOD="POST" if body else "GET", CONTENT_LENGTH=str(len(body)))
        result = subprocess.run([stand.shell, api], input=body, text=True, capture_output=True,
                                cwd=work, env=env, check=True)
        assert result.stdout.startswith(f"Status: {status} "), (result.stdout,result.stderr)
        return json.loads(result.stdout.split("\n\n")[1])
    assert request()==dict(enabled=True,interval=60,managed=True)
    shell_script(work/"bin/date",'case "$1" in +%M) cat minute;; +%s) cat now;; *) exit 1;; esac')
    shell_script(work/WEB/"check.cgi", 'printf \'Status: 200 OK\\r\\n\\r\\n{"scope":"stability","run":"abc","targets":[{},{},{}]}\\n\'')
    def tick(minute, expected, elapsed=0):
        (work/'minute').write_text(f"{minute:02d}\n")
        (work/'now').write_text(f"{1800000000+elapsed*60}\n")
        p=stand.sh("sh opt/etc/xkeen-manager/autocheck.sh --tick")
        assert p.returncode==0 and (b"fixture: OK" in p.stdout)==expected, (p.stdout,p.stderr)
    tick(0,True)
    tick(5,False)
    assert request('{"interval":5}')['interval']==5
    for bad in ['0x','-1','{}','{"interval":4}','{"interval":5.5}','{"interval":"5"}','{"interval":1441}','{"interval":7,"enabled":false}']:
        request(bad,400)
    assert request()['interval']==5
    tick(8,False)
    tick(10,True)
    p=stand.sh("exec 7>opt/var/run/xkeen-manager-autocheck.flock; flock 7; sh opt/etc/xkeen-manager/autocheck.sh --tick")
    assert p.returncode==0 and not p.stdout
    request('0')
    tick(15,False)
    assert request('1')['interval']==5
    assert request('{"interval":17}')['interval']==17
    tick(0,False,16)
    tick(1,True,17)
    assert request('{"interval":1440}')['interval']==1440
    tick(0,False,60)
    tick(0,True,17+1440)
    cron.write_text('12 * * * * ./opt/etc/xkeen-manager/autocheck.sh\n')
    request('{"interval":5}',409)
    assert request()==dict(enabled=True,interval=1440,managed=False)
    print("PASS minute schedule, validation, toggle, independent external cron")


def test_autocheck_slots(stand):
    enable_autocheck(stand)
    (stand.work / HELPERS / "failover.json").write_text('{"enabled":true,"primary":"office"}')
    shell_script(stand.work / WEB / "profiles.cgi", r"""
printf 'Status: 200 OK\r\nContent-Type: application/json\r\n\r\n'
jq -cn '[{name:"office",check:{checked_at:(now-20)}},{name:"backup"},{name:"extra"}]'
""")
    shell_script(stand.work / "bin/date", 'cat clock')
    shell_script(stand.work / "bin/sleep", r"""
echo "$1" >> waits.log
echo "$(( $(cat clock) + $1 ))" > clock
""")
    shell_script(stand.work / WEB / "check.cgi", r"""
name=$(jq -er '.name') || exit 1
echo "$name $(cat clock)" >> slots.log
echo "$(( $(cat clock) + 26 ))" > clock
printf 'Status: 200 OK\r\n\r\n{"scope":"stability","run":"abc","targets":[{},{},{}]}\n'
""")
    (stand.work / "clock").write_text("1800000000")
    result = stand.sh("sh opt/etc/xkeen-manager/autocheck.sh")
    assert result.returncode == 0, result.stderr
    assert (stand.work / "slots.log").read_text().splitlines() == [f"{name} {1800000000+26*i}" for i,name in enumerate(["office"]*3+["backup"]*3+["extra"]*3)]
    assert not (stand.work / "waits.log").exists()
    print("PASS hourly probes run back to back including a freshly monitored primary")


def test_result_during_write(stand):
    enable_autocheck(stand)
    before = (stand.work / RESULTS).read_bytes()
    with stand.background() as probe, stand.hold_main_lock():
        (stand.work / "finish-probe").touch()
        time.sleep(0.35)
        assert probe.poll() is None and (stand.work / RESULTS).read_bytes() == before
        (stand.work / "release-lock").touch()
        assert "fixture: OK" in stand.finish_check(probe)
        assert (stand.work/RESULTS).read_bytes()==before and (stand.work/"opt/var/run/xkm-stability.json").is_file()
    assert stand.lockable() and stand.lockable(PROBE_LOCK)
    print("PASS background result publication yields to an active writer")


def test_stale_result(stand):
    enable_autocheck(stand)
    before = (stand.work / RESULTS).read_bytes()
    with stand.background() as probe:
        with stand.hold_main_lock():
            target = stand.work / BACKUP
            changed = target.with_suffix(".new")
            changed.write_bytes(target.read_bytes() + b"\n")
            changed.replace(target)
        log = stand.finish_check(probe)
        assert "fixture: занято, повтор" in log and "fixture: OK" in log
        saved = json.loads((stand.work / RESULTS).read_bytes())
        assert saved["other"] == json.loads(before)["other"]
        digest = stand.sh(f"md5sum {BACKUP.as_posix()}").stdout.split()[0].decode()
        assert json.loads((stand.work/"opt/var/run/xkm-stability.json").read_text())["fixture"]["last"]["hash"] == digest
        assert len((stand.work / "curl.log").read_text().splitlines()) == 20
    print("PASS a changed profile gets a fresh probe before publishing")


def prepare_live(stand):
    work = stand.work
    backend = work / HELPERS / 'v140/backend'
    backend.mkdir(exist_ok=True, parents=True)
    src = ROOT / HELPERS / 'v140/backend'
    shutil.copyfile(src/'live.jq',backend/'live.jq')
    helper = (src/'live.sh').read_text().replace('/opt/', './opt/').replace('/proc/', './proc/')
    (backend/'live.sh').write_text(helper)
    proc = work / 'proc/123'
    proc.mkdir(parents=True)
    (proc/'comm').write_text('xray\n')
    (proc/'stat').write_text('123 ' + '0 '*20 + '100\n')
    route = CONFIGS/'05_routing.json'
    result = stand.sh(f"""jq -n -L {HELPERS}/v140/backend 'include "live"; {{routing:{{rules:[]}}}} | live_add' > {route}""")
    assert result.returncode == 0, result.stderr
    shell_script(work/'bin/netstat', """echo 'tcp 0 0 127.0.0.1:18087 0.0.0.0:* LISTEN 123/xray'
echo 'tcp 0 0 127.0.0.1:18088 0.0.0.0:* LISTEN 123/xray'""")
    return proc


def test_live_overlap(stand):
    work=stand.work
    prepare_live(stand)
    backup=BACKUP.with_name('04_outbounds_slow.bak')
    (work / backup).write_bytes((work/BACKUP).read_bytes()+b'\n')
    (work / HELPERS / 'failover.sh').write_text(localize((ROOT/HELPERS/'failover.sh').read_text()))
    config={'enabled':True,'revision':'test','primary':'fixture','strategy':'fixed','reserve':'slow'}
    (work / HELPERS / 'failover.json').write_text(json.dumps(config))
    (work / 'proc/456').mkdir()
    (work / 'proc/456/comm').write_text('xkm-probe\n')
    shell_script(work / WEB / 'profiles.cgi',r"""
printf 'Content-Type: application/json\r\nCache-Control: no-store\r\n\r\n[{"name":"slow"}]\n'
""")
    shell_script(work/'bin/usleep', 'echo "$1" >> polls.log; sleep 0.05')
    shell_script(work/'bin/netstat', r"""
if [ "$1" = -lntp ] && [ -f probe.pid ]; then
    # A different process on the same port must not pass the readiness check.
    owner=76543
    if [ "$(wc -l < polls.log)" -ge 2 ]; then owner=$(cat probe.pid); fi
    echo "tcp 0 0 127.0.0.1:18089 0.0.0.0:* LISTEN $owner/xkm-probe"
fi
echo 'tcp 0 0 127.0.0.1:18087 0.0.0.0:* LISTEN 123/xray'
echo 'tcp 0 0 127.0.0.1:18088 0.0.0.0:* LISTEN 123/xray'
""")
    shell_script(work/'bin/curl',r"""
case "$*" in *127.0.0.1:18087*) echo '204 0.234'; exit 0 ;; esac
""" + SCRIPTS['bin/curl'])
    with stand.background() as probe:
        assert not stand.lockable(PROBE_LOCK) and stand.lockable()
        response(stand.cgi('check.cgi',name='slow',diagnostic='stability'),409)
        assert (work / "polls.log").read_text().splitlines()==["200000","200000"]
        for pids in ('456 123','123 456'):
            (work/'xray.pid').write_text(pids+'\n')
            job=stand.sh('sh opt/etc/xkeen-manager/failover.sh')
            assert job.returncode==0 and probe.poll() is None, (job.stdout,job.stderr)
            assert json.loads((work / HELPERS / 'failover-state.json').read_text())['code']=='primary_healthy'
        (work/'xray.pid').write_text('123 999\n')
        assert stand.sh('sh opt/etc/xkeen-manager/failover.sh').returncode==0
        assert len(json.loads((work/RESULTS).read_text())['fixture']['history'])==2
        (work/'xray.pid').write_text('123\n')
        assert 'slow: OK' in stand.finish_check(probe)
    results=json.loads((work/RESULTS).read_text())
    assert results['fixture']['scope']=='live' and results['fixture']['latency']==234
    assert 'slow' not in results and (work/'opt/var/run/xkm-stability.json').is_file()
    assert not (work/'manual.log').exists()
    print('PASS minute job while hourly probe is blocked, both PID orders, unknown PID veto, independent results')


def test_stability(stand):
    work = stand.work
    prepare_live(stand)
    before = (work / RESULTS).read_bytes()
    shell_script(work/'bin/netstat', SCRIPTS['bin/netstat'].replace('18081','18089'))
    shell_script(work/'bin/curl', r"""
case "$*" in *"--socks5-hostname 127.0.0.1:18089"*) ;; *) exit 7;; esac
while [ "$1" != -o ]; do shift; done
case "$*" in
    *www.gstatic.com*) echo "204 0.125";;
    *speed.cloudflare.com*)
        if [ -f refused ]; then echo "$(cat refused) 0.500"; exit 0; fi
        n=512
        [ ! -f truncated ] || n=1
        dd if=/dev/zero of="$2" bs=1024 count=$n 2>/dev/null
        echo "200 0.500";;
    *github.com*)
        if [ -f truncated ]; then echo "000 8.000"; exit 28; fi
        if [ -f pause-final ]; then
            echo ready >> final-request
            while [ ! -f finish-probe ]; do sleep 0.02; done
        fi
        echo "User-agent: *" >"$2"
        echo "200 0.200";;
    *) exit 1;;
esac""")
    for partial in (False, True):
        if partial:
            (work/'truncated').touch()
        out = stand.cgi("check.cgi",diagnostic="stability")
        data = json.loads(out.stdout.split(b"\r\n\r\n")[1])
        assert data["scope"] == "stability" and data["revision"]
        targets = data["targets"]
        assert [x["host"] for x in targets] == ["www.gstatic.com","speed.cloudflare.com","github.com"]
        assert targets[1]["bytes"] == (1024 if partial else 524288)
        assert [x["ok"] for x in targets] == [True,not partial,not partial], data
        if partial:
            assert [x["reason"] for x in targets] == ["","body","timeout"]
        assert (work / RESULTS).read_bytes() == before and not (work/'manual.log').exists()
        assert stand.lockable() and stand.lockable(PROBE_LOCK)
        assert not list((work/'opt/tmp').glob('xkeen-probe.*'))
    path = work / WEB / "profiles.cgi"
    shell_script(path,localize((ROOT / WEB / "profiles.cgi").read_text()))
    (work / HELPERS / 'meta.json').write_text('{}')
    def score():
        raw = stand.sh('sh ' + (WEB / "profiles.cgi").as_posix())
        assert not raw.stderr, raw.stderr
        return json.loads(raw.stdout.split(b"\r\n\r\n")[1])[0]["stability"]
    def run(round, token=""):
        probe = stand.cgi("check.cgi",diagnostic="stability",round=round,run=token)
        assert b"200 OK" in probe.stdout,probe.stdout
        return json.loads(probe.stdout.split(b"\r\n\r\n")[1])["run"]
    assert score() is None
    token = run(1)
    response(stand.cgi("check.cgi",diagnostic="stability",round=3,run=token),409)
    run(2,token)
    assert score() is None
    run(3,token)
    assert score()["hits"] == 3 and score()["retries"] == 6
    (work/'truncated').unlink()
    token = run(1)
    run(2,token)
    assert score()["hits"] == 3
    # Hold the configuration lock only after the last transfer has begun.
    # A busy writer must not discard the round or repeat any HTTP request.
    from concurrent.futures import ThreadPoolExecutor
    (work/'pause-final').touch()
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(run,3,token)
        deadline = time.monotonic()+5
        while not (work/'final-request').exists():
            assert time.monotonic()<deadline and not future.done()
            time.sleep(0.02)
        with stand.hold_main_lock():
            (work/'finish-probe').touch()
            time.sleep(0.4)
        assert future.result()==token
    assert (work/'final-request').read_text().splitlines()==['ready']
    (work/'pause-final').unlink()
    assert score()["hits"] == 9
    assert [s["hits"] for s in score()["history"]] == [3, 9]
    assert score()["history"][-1]["rounds"] == [3, 3, 3]
    assert score()["issues"] == []
    for code, rounds in (("403", [2,2,2]), ("429", [2,3,2])):
        token = ""
        for i, passed in enumerate(rounds,1):
            if passed==2:
                (work/"refused").write_text(code)
            else:
                (work/"refused").unlink()
            token = run(i,token)
        result = score()
        assert result["rounds"] == rounds and result["hits"] == sum(rounds)
        assert result["retries"] == 0
        assert result["issues"] == result["history"][-1]["issues"] == [
            dict(host="speed.cloudflare.com",reason="http",http=code)]
    assert (work / RESULTS).read_bytes() == before
    with (work / BACKUP).open("a") as out:
        out.write("\n")
    assert score() is None
    print("PASS isolated stability checks, completed rounds, revision changes and unchanged history")


def test_live(stand):
    work = stand.work
    proc = prepare_live(stand)
    shell_script(work/'bin/curl', """case "$*" in
 *127.0.0.1:18087*www.gstatic.com/generate_204) printf '204 0.126' ;;
 *127.0.0.1:18088*api.ipify.org) printf '000 8.000'; exit 28 ;;
 *) exit 99 ;;
esac""")
    before = (work/RESULTS).read_bytes()
    response(stand.cgi("check.cgi",diagnostic="invalid"),400)
    out = stand.cgi("check.cgi",diagnostic="live")
    data = json.loads(out.stdout.split(b"\r\n\r\n")[1])
    assert data["scope"] == "live" and [t["ok"] for t in data["targets"]] == [True,False], data
    assert data["targets"][1]["reason"] == "timeout"
    assert (work/RESULTS).read_bytes() == before
    response(stand.cgi("check.cgi"),200)
    item = json.loads((work/RESULTS).read_bytes())["fixture"]
    assert item["scope"] == 'live' and item["available"] and item["latency"] == 126
    assert item["history"][-1]["single"] and item["history"][-1]["attempts"]==1
    # A delayed listener is retryable only before HTTPS, and old results must
    # not appear on a new Xray session with the very same profile name.
    (work / HELPERS / 'meta.json').write_text('{"profiles":{},"order":[]}')
    (work / WEB / 'profiles.cgi').write_text(localize((ROOT / WEB / 'profiles.cgi').read_text()))
    def current_check():
        listing = stand.cgi("profiles.cgi")
        assert not listing.stderr, listing.stderr
        return json.loads(listing.stdout.split(b"\r\n\r\n")[1])[0]["check"]
    assert current_check()["session"] == "123:100"
    assert item["live_since"] == item["checked_at"]
    def backdate():
        saved = json.loads((work/RESULTS).read_bytes())
        since = saved["fixture"]["checked_at"] - 3600
        saved["fixture"]["live_since"] = since
        (work/RESULTS).write_text(json.dumps(saved))
        return since
    since = backdate()
    response(stand.cgi("check.cgi"),200)
    assert current_check()["live_since"] == since
    good = (work/'bin/curl').read_bytes()
    shell_script(work/'bin/curl', "printf '000 8.000'; exit 28")
    response(stand.cgi("check.cgi"),200)
    assert current_check()["live_since"] is None
    (work/'bin/curl').write_bytes(good)
    response(stand.cgi("check.cgi"),200)
    restored = current_check()
    assert restored["live_since"] == restored["checked_at"] > since
    since = backdate()
    (proc/'stat').write_text('123 ' + '0 '*20 + '101\n')
    assert current_check() is None
    ports = work/'bin/netstat'
    ready = ports.read_bytes()
    shell_script(ports,"echo 'tcp 0 0 127.0.0.1:18087 0.0.0.0:* LISTEN 123/xray'")
    before = (work/RESULTS).read_bytes()
    missing = stand.cgi('check.cgi',afterConnect=True)
    response(missing,409)
    assert b'live_not_ready' in missing.stdout
    assert (work/RESULTS).read_bytes() == before and current_check() is None
    ports.write_bytes(ready)
    response(stand.cgi('check.cgi',afterConnect=True),200)
    assert current_check()["session"] == "123:101"
    assert current_check()["live_since"] > since
    print("PASS VPN timer across checks, failure, recovery and session restart",flush=True)
    print("PASS delayed live ports and stale session filtering",flush=True)
    before = (work/RESULTS).read_bytes()
    shell_script(work/'bin/curl', """echo '123 stale' > proc/123/stat; echo '204 0.123'""")
    response(stand.cgi("check.cgi"),409)
    shell_script(work/'bin/netstat','exit 0')
    response(stand.cgi("check.cgi"),409)
    assert (work/RESULTS).read_bytes() == before
    print("PASS live probes, partial timeout, read-only diagnostics and restart/listener conflicts")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--msys-tools", type=Path)
    parser.add_argument("--repo", type=Path, default=ROOT)
    parser.add_argument("--baseline", action="store_true")
    args = parser.parse_args()
    binaries = [shutil.which(tool) for tool in (args.shell, args.jq)]
    if not all(binaries):
        parser.error("Provide POSIX sh and jq in PATH or via --shell and --jq.")
    tools = (*map(Path, binaries), args.msys_tools, args.repo)
    tests = [test_baseline] if args.baseline else [
        test_same_profile_priority, test_other_profile_priority, test_parallel_switch, test_scheduled_priority, test_scheduled_writer, test_wait_limit, test_wait_success,
        test_autocheck_retry, test_profile_series, test_manual_series, test_interval, test_autocheck_slots, test_result_during_write,
        test_live_overlap, test_live, test_stability, test_stale_result,
    ]
    for test in tests:
        with tempfile.TemporaryDirectory(prefix="xkeen-vpn-lock-") as work:
            test(Stand(Path(work), tools))


if __name__ == "__main__":
    main()
