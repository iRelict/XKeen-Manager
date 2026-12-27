"""Run routing profile CGI regressions with Python 3, POSIX sh and jq.

python tests/routing_profile_update_test.py [--shell /path/to/sh] [--jq /path/to/jq]
On Windows use the Git for Windows sh.exe and a standalone jq.exe.
Only the flock exit status is simulated on Windows. The CGI and jq run as subprocesses.
"""
import argparse
from copy import deepcopy
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests/fixtures/routing-v140"
CGI = ROOT / "opt/share/www/xkeen-manager/routing-profiles-v140.cgi"
FILTERS = ROOT / "opt/etc/xkeen-manager/v140/backend"
CDN77 = "ext:zkeenip.dat:cdn77"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def shell_path(path):
    name = path.as_posix()
    return "/" + name[0].lower() + name[2:] if os.name == "nt" else name


def localize(source, runtime, commands):
    replacements = {
        source.splitlines()[2]: f"export PATH={shlex.quote(shell_path(commands))}:\"$PATH\"",
        "DIR=/opt/etc/xkeen-manager": f"DIR={shlex.quote(runtime.as_posix())}",
        "LIVE=/opt/etc/xray/configs/05_routing.json":
            f"LIVE={shlex.quote((runtime / '05_routing.json').as_posix())}",
        "exec 9>/opt/var/run/xkeen-manager.flock":
            f"exec 9>{shlex.quote((runtime / 'xkeen-manager.flock').as_posix())}",
    }
    for old, new in replacements.items():
        assert old in source, old
        source = source.replace(old, new, 1)
    assert "/opt/" not in source, "CGI must use only the isolated test tree"
    return source


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False) + "\n", encoding="utf-8")


def verify_profile_cgi(shell, jq, work):
    runtime = work / "runtime"
    backend = runtime / "v140/backend"
    commands = work / "bin"
    backend.mkdir(parents=True)
    commands.mkdir()
    jq_binary = commands / ("jq-native.exe" if os.name == "nt" else "jq-native")
    shutil.copy2(jq, jq_binary)
    jq_wrapper = commands / "jq"
    binary_option = " -b" if os.name == "nt" else ""
    jq_wrapper.write_text(f'#!/bin/sh\nexec {shlex.quote(shell_path(jq_binary))}{binary_option} "$@"\n',
                          encoding="utf-8", newline="\n")
    jq_wrapper.chmod(0o755)
    if os.name == "nt":
        flock = commands / "flock"
        flock.write_text('#!/bin/sh\n[ "${XKM_TEST_BUSY:-0}" = 0 ]\n',
                         encoding="utf-8", newline="\n")
        flock.chmod(0o755)

    for name in ("routing-custom-read.jq", "routing-custom-validate.jq", "routing-options-read.jq",
                 "routing-assignments.jq", "routing-assignment-state.sh", "routing-asn.jq"):
        shutil.copyfile(FILTERS / name, backend / name)
    script = work / "routing-profiles.cgi"
    script.write_text(localize(CGI.read_text(encoding="utf-8"), runtime, commands),
                      encoding="utf-8", newline="\n")
    env = dict(os.environ)
    env["PATH"] = os.pathsep.join((str(shell.parent), env.get("PATH", "")))
    subprocess.run([str(shell), "-n", str(script)], env=env, check=True)

    def req(payload=None, status=200, **extra_env):
        if payload is None:
            method, data = "GET", b""
        else:
            method, data = "POST", json.dumps(payload, ensure_ascii=False).encode("utf-8")
        cgi_env = dict(env, REQUEST_METHOD=method, CONTENT_LENGTH=str(len(data)),
                       REMOTE_USER="admin", HTTP_HOST="xkeen-test.lan:8091", XKM_ALLOWED_HOST="xkeen-test.lan:8091",
                       HTTP_X_XKEEN_MANAGER="1")
        cgi_env.update(extra_env)
        result = subprocess.run([str(shell), str(script)], env=cgi_env, input=data,
                                capture_output=True, timeout=15)
        assert result.returncode == 0, (result.stdout, result.stderr)
        headers, body = result.stdout.split(b"\r\n\r\n", 1)
        assert headers.startswith(f"Status: {status} ".encode()), (
            status, result.stdout.decode("utf-8"), result.stderr.decode("utf-8", errors="replace")
        )
        return json.loads(body)

    fixture = FIXTURES / "NC-1012"
    for name in ("routing-original.json", "05_routing.json"):
        shutil.copyfile(fixture / name, runtime / name)
    shutil.copyfile(fixture / "routing-catalog.json", backend / "routing-catalog.json")
    db = runtime / "routing-profiles.json"
    initial = read(fixture / "routing-profiles.json")["profiles"][0]
    initial["description"] = "Тестовое описание"
    other = {**deepcopy(initial), "id": "untouched", "name": "Другой профиль"}
    write_json(db, {"profiles": [initial, other], "fixture": True})
    live = runtime / "05_routing.json"
    live_before = live.read_bytes()
    draft = deepcopy(read(fixture / "apply-request.json"))
    draft["enabled"].remove(CDN77)
    draft["custom"]["directDomains"] = ["DRAFT.example", "draft.example"]
    update = {"action": "update", "id": initial["id"], **draft}

    assert req(update)["message"] == "Профиль обновлён"
    saved = req()
    assert saved["fixture"] is True and saved["profiles"][1] == other
    expected = deepcopy(initial | draft)
    expected["custom"]["directDomains"] = ["draft.example"]
    assert saved["profiles"][0] == expected
    assert live.read_bytes() == live_before
    print("PASS overwrite preserves ID, name, metadata, other profiles and live routing")

    unchanged = db.read_bytes()
    for change in (
        {"id": ""},
        {"id": 13},
        {"enabled": [*draft["enabled"], draft["enabled"][0]]},
        {"enabled": ["ext:geosite_fixture.dat:missing"]},
        {"options": {"mode": "bad", "asnEnabled": False}},
        {"options": {"mode": "selective", "asnEnabled": True}},
        {"custom": {**draft["custom"], "directDomains": ["not a domain"]}},
    ):
        req(update | change, status=400)
        assert db.read_bytes() == unchanged
    req(update | {"id": "absent"}, status=404)
    req(update, status=403, HTTP_X_XKEEN_MANAGER="0")
    assert db.read_bytes() == unchanged
    print("PASS invalid snapshots and missing profiles leave the database unchanged")

    if os.name == "nt":
        req(update, status=409, XKM_TEST_BUSY="1")
    else:
        import fcntl
        with (runtime / "xkeen-manager.flock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            req(update, status=409)
    assert db.read_bytes() == unchanged
    print("PASS busy lock response leaves the database unchanged")

    long_domains = [f"site-{i:03d}." + "a" * 50 + ".example" for i in range(120)]
    large_custom = {**draft["custom"], "vpnDomains": long_domains}
    large_update = update | {
        "options": {"mode": "foreign", "asnEnabled": False},
        "custom": large_custom,
    }
    assert len(json.dumps(large_update)) > 4096
    req(large_update)
    foreign = req()["profiles"][0]
    assert foreign["enabled"] == [] and foreign["custom"]["vpnDomains"] == long_domains
    req(large_update)
    assert req()["profiles"][0] == foreign
    print("PASS payloads over 4 KiB, foreign normalization and idempotent retry")

    req({"action": "save", "name": "Новый профиль"})
    profiles = req()["profiles"]
    assert len(profiles) == 3 and profiles[:2] == [foreign, other]
    assert profiles[2]["name"] == "Новый профиль" and profiles[2]["enabled"] == initial["enabled"]
    assert profiles[2]["options"] == {**initial["options"], "asn": {"enabled": False, "entries": []}}
    assert profiles[2]["custom"] == initial["custom"]
    assert live.read_bytes() == live_before
    imported = dict(draft, action="import", name="Restored")
    req(imported)
    assert req()["profiles"][-1]["name"]=="Restored"
    req(imported,409)
    assert live.read_bytes()==live_before
    print("PASS import and duplicate rejection")
    print("PASS creating a separate profile still saves the live snapshot")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    args = parser.parse_args()
    shell, jq = (shutil.which(path) for path in (args.shell, args.jq))
    if not shell or not jq:
        parser.error("Provide a POSIX shell and jq in PATH or via --shell and --jq.")
    with tempfile.TemporaryDirectory(prefix="xkeen-profile-cgi-") as directory:
        verify_profile_cgi(Path(shell), Path(jq), Path(directory))


if __name__ == "__main__":
    main()
