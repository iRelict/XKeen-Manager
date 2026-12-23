"""Exercise the full local failover path with no network or Xray service."""

import argparse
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
    for path in (WEB / "failover.cgi", HELPERS / "failover.sh"):
        localized = localize((ROOT / path).read_text(encoding="utf-8"))
        shell_script(root / path, localized.split("\n", 1)[1])
    for profile, marker in ((BACKUP, "primary"), (RESERVE, "backup")):
        (root / profile).write_text(json.dumps({"outbounds": [{
            "tag": "vless-reality", "protocol": "vless", "settings": {"fixture": marker}
        }]}))
    shutil.copyfile(root / BACKUP, root / ACTIVE)
    shell_script(root / "bin/curl", r'''
for file in opt/tmp/xkeen-probe.*/test.json; do
    name=$(jq -er '.outbounds[0].settings.fixture' "$file") || exit 1
done
printf '%s\n' "$name" >> probes.log
if [ "$name" = backup ] && [ -f change-primary-during-probe ]; then
    printf '\n' >> opt/etc/xray/04_outbounds_fixture.bak
fi
case "$name" in
    primary|backup) status=$(cat "$name.http") || exit 1 ;;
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
    (root / "backup.http").write_text("200")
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", type=Path, default=Path(shutil.which("sh") or "sh"))
    parser.add_argument("--jq", type=Path, required=True)
    parser.add_argument("--tools", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="xkm-failover-") as temp:
        root = Path(temp)
        stand = stand_for(root, args)
        tick(stand, "primary_failed", 1)
        tick(stand, "primary_failed", 2)
        assert "backup" not in (root / "probes.log").read_text()
        (root / "primary.http").write_text("200")
        tick(stand, "primary_healthy", 0)
        (root / "primary.http").write_text("000")
        tick(stand, "primary_failed", 1)
        tick(stand, "primary_failed", 2)
        (root / "backup.http").write_text("000")
        tick(stand, "reserve_unavailable", 3)
        assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
        assert not (root / "manual.log").exists()
        assert not (root / "queued-events.jsonl").exists()
        print("PASS three consecutive failures required, health resets the streak, unavailable backup leaves primary", flush=True)

        (root / "backup.http").write_text("200")
        (root / "change-primary-during-probe").touch()
        tick(stand, "switch_skipped", 0)
        assert not (root / "manual.log").exists()
        (root / "change-primary-during-probe").unlink()
        shutil.copyfile(root / BACKUP, root / ACTIVE)
        tick(stand, "primary_failed", 1)
        tick(stand, "primary_failed", 2)
        outcome = tick(stand, "switched", 0)
        assert outcome["lastSwitch"]["reserve"] == "backup"
        assert (root / ACTIVE).read_bytes() == (root / RESERVE).read_bytes()
        assert (root / "manual.log").read_text().splitlines() == ["-restart"]
        assert json.loads((root / "queued-events.jsonl").read_text()) == outcome["lastSwitch"]
        print("PASS stale primary is rejected under the switch lock, healthy backup switches via control.cgi", flush=True)

        (root / "primary.http").write_text("200")
        probes_before = (root / "probes.log").read_bytes()
        assert tick(stand, "reserve_active")["lastSwitch"] == outcome["lastSwitch"]
        assert (root / "probes.log").read_bytes() == probes_before
        assert_status(stand.cgi("control.cgi", action="connect"), 200)
        tick(stand, "primary_healthy", 0)
        assert (root / ACTIVE).read_bytes() == (root / BACKUP).read_bytes()
        assert_status(stand.cgi("control.cgi", action="disconnect"), 200)
        tick(stand, "waiting_primary", 0)
        assert (root / "manual.log").read_text().splitlines() == ["-restart", "-restart", "-stop"]
        assert (root / "queued-events.jsonl").read_text().count('\n') == 1
        assert_status(stand.cgi("failover.cgi", enabled=False, primary="fixture", reserve="backup"), 200)
        before = (root / STATE).read_bytes()
        result = stand.sh('sh opt/etc/xkeen-manager/failover.sh')
        assert result.returncode == 0 and (root / STATE).read_bytes() == before
        print("PASS no automatic return, manual return and stop remain available, disabled job does nothing", flush=True)


if __name__ == "__main__":
    main()
