"""Exercise the full local failover path with no network or Xray service."""

import argparse
import hashlib
import time
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

from vpn_lock_contention_test import BACKUP, CONFIGS, HELPERS, ROOT, WEB
from vpn_lock_contention_test import Stand, localize, shell_script


ACTIVE = CONFIGS / "04_outbounds.json"
RESERVE = BACKUP.with_name("04_outbounds_backup.bak")
STATE = HELPERS / "failover-state.json"


def assert_status(response, status):
    assert response.stdout.startswith(f"Status: {status} ".encode()), response.stdout


def stand_for(root, args):
    stand = Stand(root, (args.shell, args.jq, args.tools, ROOT))
    shell_script(root/"bin/sleep", """
case "$1" in
  3|5) echo "$1" >> delays; exit 0 ;;
  2) set -- 0.1 ;;
esac
exec /bin/sleep "$@"
""")
    shutil.copyfile(ROOT / HELPERS / 'recovery-log.jq', root / HELPERS / 'recovery-log.jq')
    (root / "boot-id").write_text("fixture-boot")
    for path in (WEB / "control.cgi", WEB / "failover.cgi", WEB / "profiles.cgi", HELPERS / "failover.sh"):
        localized = localize((ROOT / path).read_text(encoding="utf-8"))
        localized = localized.replace("/proc/sys/kernel/random/boot_id", "boot-id")
        shell_script(root / path, localized.split("\n", 1)[1])
    (root / HELPERS / "meta.json").write_text(json.dumps({"profiles":{}, "order":[]}))
    for profile, marker in ((BACKUP, "primary"), (RESERVE, "backup")):
        (root / profile).write_text(json.dumps({"outbounds": [{
            "tag": "vless-reality", "protocol": "vless", "settings": {"fixture": marker}
        }]}))
    shutil.copyfile(root / BACKUP, root / ACTIVE)
    shell_script(root / "bin/ip", "echo default dev wan0")
    shell_script(root / "bin/curl", r'''
case "$*" in *--parallel*)
    if [ -f offline ]; then printf '000\n000\n000\n'; else printf '000\n000\n204\n'; fi
    exit 28;;
esac
for file in opt/tmp/xkeen-probe.*/test.json; do
    name=$(jq -er '.outbounds[0].settings.fixture' "$file") || exit 1
done
printf '%s\n' "$name" >> probes.log
if [ "$name" = primary ] && [ -f recover-next ]; then
    rm -f recover-next
    echo 204 > primary.http
    echo '000 8.0'
    exit 28
fi
if [ "$name" = backup ] && [ -f change-primary-during-probe ]; then
    printf '\n' >> opt/etc/xray/04_outbounds_fixture.bak
fi
if [ "$name" = primary ] && [ -f pause-last ]; then
    touch last-probe-started
    while [ ! -f continue-probe ]; do sleep 0.1; done
fi
case "$name" in
    primary|backup|fast|slow) status=$(cat "$name.http") || exit 1 ;;
    *) exit 1 ;;
esac
printf '%s 0.1' "$status"
''')
    shell_script(root / "opt/sbin/xkeen", r'''
exec 7>opt/var/run/xkeen-manager.flock
if flock -n 7; then exit 1; fi
printf '%s\n' "$1" >> manual.log
case "$1" in
    -restart) old=$(cat xray.pid); printf '%s\n' "$((old + 1))" > xray.pid ;;
    -stop) rm -f xray.pid ;;
    *) exit 1 ;;
esac
''')
    (root / "primary.http").write_text("000")
    (root / "backup.http").write_text("204")
    (root / HELPERS / "failover-notifications.json").write_text('{}\n')
    shell_script(root / HELPERS / "failover-notify.sh", r'''
case "$1" in
    enqueue) printf '%s\n' "$2" >> queued-events.jsonl ;;
    drain) exit 0 ;;
    *) exit 1 ;;
esac
''')
    assert_status(stand.cgi("failover.cgi", enabled=True, primary="fixture", reserve="fixture"), 400)
    assert_status(stand.cgi("failover.cgi", enabled=True, primary="fixture", reserve="missing"), 404)
    assert_status(stand.cgi("failover.cgi", enabled=True, primary="fixture", reserve="backup"), 200)
    return stand


def tick(stand, code, failures=None):
    result = subprocess.run([stand.shell, stand.work / HELPERS / "failover.sh"], cwd=stand.work,
                            env=stand.env, capture_output=True, timeout=30)
    assert result.returncode == 0, (result.stdout, result.stderr)
    state = json.loads((stand.work / STATE).read_bytes())
    assert state["code"] == code, (state, result.stdout, result.stderr)
    if failures is not None:
        assert state["failures"] == failures, state
    return state


def switch_ticket(stand,name):
    result = stand.cgi("control.cgi", name=name, action="connect", allowUndo=True)
    assert_status(result,200)
    return json.loads(result.stdout.split(b"\r\n\r\n")[1])["undo"]


def test_cancel(stand):
    root = stand.work
    pid = root / "xray.pid"
    # An early signal needs no config lock and must not stop unrelated requests.
    req = "ab"*16
    with stand.hold_main_lock():
        assert_status(stand.cgi("control.cgi", name="backup",action="cancelPending",requestId=req),200)
    stopped=stand.cgi("control.cgi",name="backup",action="connect",allowUndo=True,requestId=req)
    assert json.loads(stopped.stdout.split(b"\r\n\r\n")[1])["cancelled"]
    assert not (root/"manual.log").exists()
    token = switch_ticket(stand,"backup")
    assert_status(stand.cgi("control.cgi", name="backup", action="cancel", undo="invalid"),409)
    primary = (root/BACKUP).read_bytes()
    (root/BACKUP).write_bytes(primary+b" ")
    assert_status(stand.cgi("control.cgi",name="backup",action="cancel",undo=token),409)
    (root/BACKUP).write_bytes(primary)
    assert (root/ACTIVE).read_bytes() == (root/RESERVE).read_bytes()
    assert_status(stand.cgi("control.cgi", name="backup", action="cancel", undo=token),200)
    assert (root/ACTIVE).read_bytes() == (root/BACKUP).read_bytes()
    assert_status(stand.cgi("control.cgi", name="backup", action="cancel", undo=token),409)
    token = switch_ticket(stand,"backup")
    assert_status(stand.cgi("control.cgi", name="backup", action="reconnect"),200)
    assert_status(stand.cgi("control.cgi", name="backup", action="cancel", undo=token),409)
    assert_status(stand.cgi("control.cgi", name="backup", action="disconnect"),200)
    token = switch_ticket(stand,"fixture")
    assert_status(stand.cgi("control.cgi", action="cancel", undo=token),200)
    assert not pid.exists()
    print("PASS undo restores previous profile or off, rejects stale and invalid sessions",flush=True)


def advance_to_return(stand, state):
    # Drive each check at its scheduled time, even across a wall-clock minute boundary.
    clock = stand.work / "clock"
    date = stand.work / "bin/date"
    shell_script(date, """
if [ "$1" = +%s ]; then cat clock; else exec /bin/date "$@"; fi
""")
    try:
        for n in range(1, 7):
            clock.write_text(str(state["nextProbe"]))
            state = tick(stand, "recovering" if n < 6 else "returned")
            assert state["successes"] == n % 6, state
        return state
    finally:
        date.unlink()


def test_auto_return(stand):
    root = stand.work
    pair = dict(enabled=True, primary="fixture", reserve="backup")
    config = root / HELPERS / "failover.json"
    assert not json.loads(config.read_bytes())["autoReturn"]
    assert_status(stand.cgi("failover.cgi", **pair, autoReturn="true"), 400)
    assert_status(stand.cgi("failover.cgi", **pair, autoReturn=True), 200)
    shell_script(root / "bin/date", """
if [ "$1" = +%s ]; then cat clock; else PATH=${PATH#*:} exec date "$@"; fi
""")
    # Keep real CGI, locks and switch transaction, but advance the minute job locally.
    shell_script(root / "bin/sleep", """
# Allow the fake Xray process to publish its PID before netstat reads it.
case "$1" in 3|5) exit 0 ;; 2) set -- 0.2 ;; esac
PATH=${PATH#*:} exec sleep "$@"
""")

    shell_script(root / "bin/timeout", """
if [ "$2" = flock ] && [ "$3" = 9 ]; then touch wait-for-writer; fi
PATH=${PATH#*:} exec timeout "$@"
""")

    def minute(n, code, count=0):
        (root / "clock").write_text(str(1800000000 + n * 60))
        state = tick(stand, code)
        assert state["successes"] == count, state
        return state

    def fail_over(n):
        (root / "primary.http").write_text("000")
        switched = minute(n+2, "switched")
        assert switched["nextProbe"] == 1800000000 + (n+4)*60
        (root / "primary.http").write_text("204")

    outbox = root / "opt/var/xkeen-manager-switches"
    outbox.mkdir(mode=0o700)
    # The fixture filesystem need not support Unix permissions or root.
    shell_script(root / "bin/stat", 'echo ". 0 0 41c0 0 0"')
    fail_over(0)
    ticket = switch_ticket(stand,"fixture")
    assert_status(stand.cgi("control.cgi", action="cancel", undo=ticket),200)
    assert (root/ACTIVE).read_bytes() == (root/RESERVE).read_bytes()
    before_pid = (root / "xray.pid").read_text()
    assert_status(stand.cgi("control.cgi", name="fixture", action="reconnect"), 409)
    assert (root / "xray.pid").read_text() == before_pid
    assert_status(stand.cgi("control.cgi", name="backup", action="reconnect"), 200)
    assert (root / "xray.pid").read_text() != before_pid
    assert (root / ACTIVE).read_bytes() == (root / RESERVE).read_bytes()
    print("PASS stale reconnect rejected, manual reconnect keeps automatic reserve", flush=True)
    before = (root / "probes.log").read_bytes()
    minute(3, "switched")
    assert (root / "probes.log").read_bytes() == before + b"backup\n"
    minute(4, "recovering", 1)
    # The statistics job briefly runs a second Xray process. In either PID
    # order an ambiguous tick must leave the session and its due slot intact.
    pid_file = root / "xray.pid"
    real_pid = pid_file.read_text().strip()
    snapshot = (root / STATE).read_bytes()
    for pids in (f"{real_pid} 999", f"999 {real_pid}"):
        pid_file.write_text(pids)
        minute(5, "recovering", 1)
        assert (root / STATE).read_bytes() == snapshot
    pid_file.write_text(real_pid)
    minute(5, "recovering", 1)
    assert (root / "probes.log").read_bytes() == before + b"backup\nbackup\nprimary\nbackup\n"
    (root / "primary.http").write_text("000")
    minute(6, "recovery_failed")
    (root / "primary.http").write_text("204")
    with stand.hold_main_lock():
        (root / "clock").write_text(str(1800000000 + 8*60))
        with subprocess.Popen([stand.shell, HELPERS / "failover.sh"], cwd=root, env=stand.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as job:
            try:
                stand.wait_ready("wait-for-writer", job)
            finally:
                (root / "release-lock").touch()
            out, err = job.communicate(timeout=20)
            assert job.returncode == 0, (out, err)
        assert json.loads((root / STATE).read_bytes())["successes"] == 1
    minute(12, "recovering", 1)  # missed slot breaks the streak
    for i in range(2, 6):
        minute(10 + 2*i, "recovering", i)
        assert (root / ACTIVE).read_bytes() == (root / RESERVE).read_bytes()
    outcome = minute(22, "returned")
    assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
    assert (root / "manual.log").read_text().splitlines() == ["-restart"] * 5
    events = [json.loads(line) for line in (root / "queued-events.jsonl").read_text().splitlines()]
    assert [event["direction"] for event in events] == ["backup", "return"]
    assert events[-1] == outcome["lastSwitch"]
    log=json.loads((root / HELPERS / "recovery-log.json").read_bytes())
    incident=log['events'][-1]
    assert incident['backupAt']==events[0]['at'] and incident['returnedAt']==events[1]['at'],incident
    assert incident['follow']=='returned' and incident['streak']==6 and incident['misses']==1,incident
    assert incident['firstReply'] < incident['stableFrom'] < incident['returnedAt'],incident
    assert incident['probes']==incident['answers']+incident['misses']+incident['errors']
    assert 'watch' not in log
    records = [json.loads(p.read_bytes()) for p in sorted(outbox.glob("*.event"))]
    assert [row[1:] for row in records] == [
        [e["at"], e["direction"], e["primary"], e["reserve"]] for e in events]
    assert records[0][0] < records[1][0]
    print("PASS two-minute recovery, failed and missed slots reset, sixth success returns and notifies", flush=True)

    fail_over(23)
    minute(27, "recovering", 1)
    (root / "boot-id").write_text("different-boot")
    minute(28, "reserve_session_changed")
    (root / "boot-id").write_text("fixture-boot")
    assert_status(stand.cgi("control.cgi", name="backup", action="connect"), 200)
    before = (root / "probes.log").read_bytes()
    minute(29, "reserve_active")
    assert (root / "probes.log").read_bytes() == before
    assert (root / ACTIVE).read_bytes() == (root / RESERVE).read_bytes()
    print("PASS selecting the backup manually cancels pending automatic return", flush=True)

    assert_status(stand.cgi("control.cgi", action="connect"), 200)
    fail_over(30)
    for i in range(1, 6):
        minute(32 + 2 * i, "recovering", i)
    (root / "pause-last").touch()
    (root / "clock").write_text(str(1800000000 + 44 * 60))
    with subprocess.Popen([stand.shell, HELPERS / "failover.sh"], cwd=root, env=stand.env,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE) as job:
        try:
            stand.wait_ready("last-probe-started", job)
            assert_status(stand.cgi("control.cgi", name="backup", action="connect"), 200)
        finally:
            (root / "continue-probe").touch()
        out, err = job.communicate(timeout=20)
        assert job.returncode == 0, (out, err)
    assert json.loads((root / STATE).read_bytes())["code"] == "switch_skipped"
    assert (root / ACTIVE).read_bytes() == (root / RESERVE).read_bytes()
    assert len((root / "queued-events.jsonl").read_text().splitlines()) == 4
    minute(46, "reserve_active")
    print("PASS manual choice during the sixth probe wins under the switch lock", flush=True)


def test_preferred(stand):
    root = stand.work
    common = dict(enabled=True, primary="fixture", autoReturn=True, strategy="preferred")
    assert_status(stand.cgi("failover.cgi", **common, reserve=""), 400)
    assert_status(stand.cgi("failover.cgi", **common, reserve="fixture"), 400)
    assert_status(stand.cgi("failover.cgi", **common, reserve="backup"), 200)
    (root / HELPERS / 'meta.json').write_text('{"profiles":{},"order":[]}')
    checks = {}
    for name, latency in (("fast", 10), ("slow", 80)):
        path = root / BACKUP.with_name(f"04_outbounds_{name}.bak")
        path.write_text((root / BACKUP).read_text().replace("primary", name))
        (root / f"{name}.http").write_text("204")
        checks[name] = dict(fingerprint=hashlib.md5(path.read_bytes()).hexdigest(),
                            available=True, latency=latency, checked_at=int(time.time()) - 10)
    (root / HELPERS / "results.json").write_text(json.dumps(checks))
    log = root / "probes.log"
    assert tick(stand, "switched")["activeReserve"] == "backup"
    assert set(log.read_text().splitlines()) == {"primary", "backup"}
    assert_status(stand.cgi("control.cgi", name="fixture", action="connect"), 200)
    (root / "backup.http").write_text("000")
    log.write_text("")
    switched = tick(stand, "switched")
    assert switched["activeReserve"] == switched["lastSwitch"]["reserve"] == "fast"
    assert list(dict.fromkeys(log.read_text().splitlines())) == ["primary", "backup", "fast"]
    assert json.loads((root / HELPERS / "failover.json").read_bytes())["reserve"] == "backup"
    (root / "primary.http").write_text("204")
    advance_to_return(stand, switched)
    assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
    for name in ("primary", "fast", "slow"):
        (root / f"{name}.http").write_text("000")
    tick(stand, "no_candidate", 3)
    (root / "offline").touch()
    tick(stand, "internet_unavailable", 3)
    print("PASS preferred backup, fallback by latency, actual return, all down and WAN guard")


def test_chain(stand, strategy="preferred", auto=True):
    root = stand.work
    pair = dict(enabled=True, primary="fixture", reserve="backup", strategy=strategy, autoReturn=auto)
    assert_status(stand.cgi("failover.cgi", **pair), 200)
    (root / HELPERS / 'meta.json').write_text('{"profiles":{},"order":[]}')
    log = root / "probes.log"
    # First outage: only the configured reserve is available.
    assert tick(stand, "switched")["activeReserve"] == "backup"
    checks = json.loads((root / HELPERS / "results.json").read_bytes())
    for name, latency in (("fast", 10), ("slow", 80)):
        path = root / BACKUP.with_name(f"04_outbounds_{name}.bak")
        path.write_text((root / BACKUP).read_text().replace("primary", name))
        (root / f"{name}.http").write_text("204")
        checks[name] = dict(fingerprint=hashlib.md5(path.read_bytes()).hexdigest(),
                            available=True, latency=latency, checked_at=int(time.time()) - 10)
    (root / HELPERS / "results.json").write_text(json.dumps(checks))
    (root / "backup.http").write_text("000")
    log.write_text("")
    current = tick(stand, "switched")
    assert current["activeReserve"] == "fast", current
    assert current["lastSwitch"]["primary"] == "backup"
    assert list(dict.fromkeys(log.read_text().splitlines())) == (["backup", "primary", "fast"] if auto else ["backup", "fast"])
    assert json.loads((root / HELPERS / "failover.json").read_bytes())["primary"] == "fixture"
    # A second failed backup must also be replaceable.
    (root / "fast.http").write_text("000")
    # Simulate the dashboard stats query between the preferred probe and the
    # next candidate. Its transient second PID must not stop the search.
    if strategy == "preferred":
        log.write_text("")
        shell_script(root / "bin/pidof", '''
if [ -e /proc/$$/fd/9 ] && [ "$(tail -1 probes.log)" = backup ] && [ ! -e collision ]; then
    touch collision
    printf "999 "
fi
cat xray.pid
''')
    current = tick(stand, "switched")
    assert current["activeReserve"] == "slow", current
    if strategy == "preferred":
        assert (root / "collision").exists()
        assert "slow" in log.read_text().splitlines()
    if auto:
        (root / "primary.http").write_text("204")
        advance_to_return(stand, current)
        assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
        events = json.loads((root / HELPERS / "recovery-log.json").read_bytes())["events"]
        assert [e["name"] for e in events] == ["fixture","backup","fast"], events
        assert events[0]["follow"] == "returned", events
    else:
        tick(stand, "reserve_active")
    assert_status(stand.cgi("control.cgi", name="backup", action="connect"), 200)
    log.write_text("")
    tick(stand, "reserve_active" if strategy=="preferred" else "waiting_primary")
    assert log.read_text()==""
    api = root / WEB / "recovery-log.cgi"
    api.write_text(localize((ROOT / WEB / api.name).read_text().replace("#!/bin/sh", "#!/bin/sh\n")))
    (root / HELPERS / "failover.json").write_text(json.dumps(dict(pair, primary="slow")))
    result = stand.sh("REMOTE_USER=admin HTTP_X_XKEEN_MANAGER=1 XKM_ALLOWED_HOST=localhost HTTP_HOST=localhost REQUEST_METHOD=GET sh " + str(WEB / api.name))
    assert_status(result, 200)
    report = json.loads(result.stdout.split(b"\r\n\r\n")[1])
    moves = report["transitions"]
    assert [m["from"] for m in moves] == ["fixture","backup","fast","slow"] + (["fixture"] if auto else []), moves
    assert [m["to"] for m in moves] == ["backup","fast","slow"] + (["fixture"] if auto else []) + ["backup"]
    assert [m["kind"] for m in moves] == ["backup"]*3 + (["return"] if auto else []) + ["connect"]
    assert moves[0]["role"] == ("reserve" if strategy=="preferred" else "temporary")
    assert moves[2]["role"] == "temporary" and report["pair"]["primary"] == "slow"
    if auto:
        assert moves[3]["role"] == "primary" and moves[3]["fromRole"] == "temporary"
    print("PASS successive outages, recovery, manual selection and historical roles",strategy,auto,flush=True)


def test_rescue(stand, strategy):
    root = stand.work
    assert_status(stand.cgi("failover.cgi", enabled=True, primary="fixture", reserve="backup",
                            strategy=strategy, autoReturn=True), 200)
    tick(stand, "switched")
    (root / "backup.http").write_text("000")
    source = "backup"
    if strategy != "fixed":
        for name in ("fast", "slow"):
            path = root / BACKUP.with_name(f"04_outbounds_{name}.bak")
            path.write_text((root / BACKUP).read_text().replace("primary", name))
            (root / f"{name}.http").write_text("204")
        # A candidate can answer a probe and still fail the full config check.
        xray = root / "opt/sbin/xray"
        shell_script(xray, '''
if [ "$1 $2" = "run -test" ] && grep -q fast "$4/04_outbounds.json" 2>/dev/null; then
    touch rejected
    exit 1
fi
''' + xray.read_text())
        state = tick(stand, "switched")
        assert (root / "rejected").exists() and state["activeReserve"] == "slow", state
        source = "slow"
        (root / "slow.http").write_text("000")
    (root / "primary.http").write_text("204")
    log = root / "probes.log"
    log.write_text("")
    state = tick(stand, "returned")
    assert list(dict.fromkeys(log.read_text().splitlines())) == [source, "primary"]
    assert state["lastSwitch"]["reserve"] == source and not state["activeReserve"]
    assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
    history = json.loads((root / HELPERS / "recovery-log.json").read_bytes())
    assert history["events"][0]["follow"] == "returned" and history["events"][0]["streak"] == 1
    assert history["events"][-1]["backup"] == "fixture" and not history["pending"]
    print("PASS emergency return before next recovery slot and rejected candidate", strategy, flush=True)


def test_all_backups_down(stand):
    root = stand.work
    assert_status(stand.cgi("failover.cgi", enabled=True, primary="fixture", reserve="backup",
                            strategy="preferred", autoReturn=True), 200)
    tick(stand, "switched")
    (root / "backup.http").write_text("000")
    tick(stand, "no_candidate")
    (root / "primary.http").write_text("204")
    tick(stand, "returned")
    assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
    print("PASS all down, fresh primary check on next tick", flush=True)


def test_fastest(stand):
    root = stand.work
    common = dict(enabled=True, primary="fixture", autoReturn=True)
    assert_status(stand.cgi("failover.cgi", **common, strategy="unknown"), 400)
    assert_status(stand.cgi("failover.cgi", **common, strategy="fastest", reserve="backup"), 200)
    assert json.loads((root / HELPERS / "failover.json").read_bytes())["reserve"] == ""
    (root / HELPERS / 'meta.json').write_text('{"profiles":{},"order":[]}')
    checks = {}
    for name, latency in (("fast", 12), ("backup", 43), ("slow", 1)):
        path = root / BACKUP.with_name(f"04_outbounds_{name}.bak")
        path.write_text((root / BACKUP).read_text().replace("primary", name))
        (root / f"{name}.http").write_text("000" if name == "fast" else "204")
        checks[name] = dict(fingerprint=hashlib.md5(path.read_bytes()).hexdigest(),
                            available=True, latency=latency, checked_at=int(time.time()) - (6000 if name=="slow" else 60))
    # The latest full test outranks an older contradictory short latency.
    stamp = int(time.time()) - 10
    scores = {"fast":{"last":dict(hash=checks["fast"]["fingerprint"],hits=6,rounds=[2,2,2],at=stamp,latency=12)}}
    checks["fast"]["latency"] = 1500
    (root/"opt/var/run/xkm-stability.json").write_text(json.dumps(scores))
    (root / HELPERS / "results.json").write_text(json.dumps(checks))
    switched = tick(stand, "switched")
    assert switched["activeReserve"] == switched["lastSwitch"]["reserve"] == "backup"
    assert (root / ACTIVE).read_bytes() == (root / RESERVE).read_bytes()
    assert list(dict.fromkeys((root / "probes.log").read_text().splitlines())) == ["primary","fast","backup"]
    (root / "primary.http").write_text("204")
    switched = advance_to_return(stand, switched)
    assert switched["activeReserve"] == ""
    assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
    for name in ("primary", "backup", "slow"):
        (root / f"{name}.http").write_text("000")
    tick(stand, "no_candidate", 3)
    (root / "offline").touch()
    tick(stand, "internet_unavailable", 3)
    (root / "offline").unlink()
    assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
    assert_status(stand.cgi("control.cgi", name="slow", action="connect"), 200)
    tick(stand, "waiting_primary")
    print("PASS fastest, mandatory probe, next candidate, stale latency, return, all down and manual override")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", type=Path, default=Path(shutil.which("sh") or "sh"))
    parser.add_argument("--jq", type=Path, required=True)
    parser.add_argument("--tools", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="xkm-undo-") as temp:
        test_cancel(stand_for(Path(temp), args))
    with tempfile.TemporaryDirectory(prefix="xkm-preferred-") as temp:
        test_preferred(stand_for(Path(temp), args))
    for strategy, auto in (("preferred",True), ("preferred",False), ("fastest",True)):
        with tempfile.TemporaryDirectory(prefix="xkm-chain-") as temp:
            test_chain(stand_for(Path(temp), args), strategy, auto)
    with tempfile.TemporaryDirectory(prefix="xkm-all-down-") as temp:
        test_all_backups_down(stand_for(Path(temp), args))
    for strategy in ("fixed", "preferred", "fastest"):
        with tempfile.TemporaryDirectory(prefix="xkm-rescue-") as temp:
            test_rescue(stand_for(Path(temp), args), strategy)
    with tempfile.TemporaryDirectory(prefix="xkm-fast-") as temp:
        test_fastest(stand_for(Path(temp), args))
    with tempfile.TemporaryDirectory(prefix="xkm-failover-") as temp:
        root = Path(temp)
        stand = stand_for(root, args)
        (root/"recover-next").touch()
        tick(stand, "primary_healthy", 0)
        assert (root/"delays").read_text().splitlines()==["3"]
        assert "backup" not in (root/"probes.log").read_text()
        pid_file = root / "xray.pid"
        original_pid = pid_file.read_bytes()
        first_failure = (root / STATE).read_bytes()
        pid_file.write_text("999 " + original_pid.decode())
        tick(stand, "primary_healthy", 0)
        assert (root / STATE).read_bytes() == first_failure
        pid_file.write_bytes(original_pid)
        (root / "primary.http").write_text("000")
        (root / "probes.log").write_text("")
        (root / "backup.http").write_text("000")
        tick(stand, "reserve_unavailable", 3)
        assert (root/"delays").read_text().splitlines()==["3","3","5"]
        assert (root/"probes.log").read_text().splitlines()==["primary"]*6+["backup"]*2
        assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
        assert not (root / "manual.log").exists()
        assert not (root / "queued-events.jsonl").exists()
        print("PASS three consecutive failures required, health resets the streak, unavailable backup leaves primary", flush=True)

        (root / "backup.http").write_text("204")
        (root / "change-primary-during-probe").touch()
        tick(stand, "switch_skipped", 0)
        assert not (root / "manual.log").exists()
        (root / "change-primary-during-probe").unlink()
        shutil.copyfile(root / BACKUP, root / ACTIVE)
        outcome = tick(stand, "switched", 0)
        assert outcome["lastSwitch"]["reserve"] == "backup"
        assert not (root / "opt/var/xkeen-manager-switches").exists()
        assert (root / ACTIVE).read_bytes() == (root / RESERVE).read_bytes()
        assert (root / "manual.log").read_text().splitlines() == ["-restart"]
        assert json.loads((root / "queued-events.jsonl").read_text()) == outcome["lastSwitch"]
        print("PASS stale primary is rejected under the switch lock, healthy backup switches via control.cgi", flush=True)

        (root / "primary.http").write_text("204")
        probes_before = (root / "probes.log").read_bytes()
        assert tick(stand, "reserve_active")["lastSwitch"] == outcome["lastSwitch"]
        assert (root / "probes.log").read_bytes() == probes_before
        assert_status(stand.cgi("control.cgi", action="connect"), 200)
        tick(stand, "primary_healthy", 0)
        assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
        assert_status(stand.cgi("control.cgi", action="disconnect"), 200)
        assert_status(stand.cgi("control.cgi", action="reconnect"), 409)
        tick(stand, "waiting_primary", 0)
        assert (root / "manual.log").read_text().splitlines() == ["-restart", "-restart", "-stop"]
        assert (root / "queued-events.jsonl").read_text().count('\n') == 1
        assert_status(stand.cgi("failover.cgi", enabled=False, primary="fixture", reserve="backup"), 200)
        before = (root / STATE).read_bytes()
        result = stand.sh('sh opt/etc/xkeen-manager/failover.sh')
        assert result.returncode == 0 and (root / STATE).read_bytes() == before
        print("PASS no automatic return, manual return and stop remain available, disabled job does nothing", flush=True)

    with tempfile.TemporaryDirectory(prefix="xkm-return-") as temp:
        test_auto_return(stand_for(Path(temp), args))


if __name__ == "__main__":
    main()
