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
    "bin/netstat": "exit 0",
    "bin/curl": """printf ready > curl-ready
i=0
while [ ! -f finish-probe ] && [ "$i" -lt 160 ]; do
    sleep 0.1
    i=$((i + 1))
done
[ -f finish-probe ] || exit 1
printf '%s\n' curl >> curl.log
printf '%s 0.120' "${XKM_TEST_HTTP_STATUS:-200}"
""",
    "bin/pidof": 'cat xray.pid 2>/dev/null',
    "opt/sbin/xray": """[ "$1 $2" = "run -test" ] && exit 0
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
        for path, source in SCRIPTS.items():
            shell_script(work / path, source)
        jq_name = "jq-native.exe" if os.name == "nt" else "jq-native"
        shutil.copy2(jq, work / "bin" / jq_name)
        binary_flag = " -b" if os.name == "nt" else ""
        shell_script(work / "bin/jq", f'exec "$PWD/bin/{jq_name}"{binary_flag} "$@"')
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
        duplicate = response(stand.cgi("check.cgi"), 409)
        assert "Проверка VPN уже выполняется" in duplicate
        response(stand.cgi("control.cgi", action="connect"), 200)
        assert (stand.work / "manual.log").read_text().splitlines() == ["-restart"]
        assert probe.poll() is None
        assert "fixture: OK" in stand.finish_check(probe)
    assert stand.lockable() and stand.lockable(PROBE_LOCK)
    assert (stand.work / "curl.log").read_text().splitlines() == ["curl", "curl"]
    assert json.loads((stand.work / RESULTS).read_text())["fixture"]["available"] is False
    print("PASS manual switch completes during a failed probe; a second probe still gets 409")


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
    print("PASS a manual operation succeeds when a writer releases the lock in time")


def test_result_during_write(stand):
    before = (stand.work / RESULTS).read_bytes()
    with stand.background() as probe, stand.hold_main_lock():
        assert "fixture: занято, пропуск" in stand.finish_check(probe)
        assert (stand.work / RESULTS).read_bytes() == before
    assert stand.lockable() and stand.lockable(PROBE_LOCK)
    print("PASS background result publication yields to an active writer")


def test_stale_result(stand):
    before = (stand.work / RESULTS).read_bytes()
    with stand.background() as probe:
        with stand.hold_main_lock():
            target = stand.work / BACKUP
            changed = target.with_suffix(".new")
            changed.write_bytes(target.read_bytes() + b"\n")
            changed.replace(target)
        assert "fixture: занято, пропуск" in stand.finish_check(probe)
        assert (stand.work / RESULTS).read_bytes() == before
    print("PASS a probe result for a changed profile is discarded")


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
        test_parallel_switch, test_wait_limit, test_wait_success, test_result_during_write,
        test_stale_result,
    ]
    for test in tests:
        with tempfile.TemporaryDirectory(prefix="xkeen-vpn-lock-") as work:
            test(Stand(Path(work), tools))


if __name__ == "__main__":
    main()
