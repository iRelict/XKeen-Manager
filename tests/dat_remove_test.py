"""Offline DAT removal regression tests with synthetic sources and real flock."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from routing_foreign_categories_test import ASSETS, BACKEND, CONF, LIVE, MANAGER, ROOT, STATE, WEB, Fixture, read, write


CGI = "dat-remove-v140.cgi"
V140 = BACKEND.parent
XKEEN = Path("opt/etc/xkeen/xkeen.json")
CRON = Path("opt/var/spool/cron/crontabs/root")


def install_removal(fixture):
    for path in (V140 / "dat-remove.sh", WEB / CGI):
        text = (ROOT / path).read_text(encoding="utf-8").replace("/opt/", "./opt/")
        lines = text.splitlines(keepends=True)
        if lines[2].startswith("export PATH="):
            del lines[2]
        lines.insert(1, 'export PATH="$PWD/bin:$PATH"\n')
        target = fixture.work / path
        target.write_text("".join(lines), encoding="utf-8", newline="\n")
        target.chmod(0o755)
    for path in (XKEEN.parent, CRON.parent, V140 / "source-metadata"):
        (fixture.work / path).mkdir(parents=True, exist_ok=True)


def verify(fixture):
    work = fixture.work
    install_removal(fixture)
    name = "geosite_additional.dat"
    source = work / ASSETS / name
    data = b"synthetic DAT bytes"
    source.write_bytes(data)
    ref = f"ext:{name}:fixture"
    # Check that every rejected CGI request leaves the target untouched.
    def reject(message, status=409, file=name):
        result = fixture.request(CGI, {"file": file}, status)
        assert message in result["message"], result
        assert source.read_bytes() == data

    def dependency(path, document, message):
        target = work / path
        previous = target.read_bytes() if target.exists() else None
        write(target, document)
        reject(message)
        if previous is None:
            target.unlink()
        else:
            target.write_bytes(previous)

    dependency(CONF / "07_dns.json", {"dns": {"hosts": {f"ext-site:{name}:fixture": "127.0.0.1"}}},
               "действующей конфигурации")
    dependency(LIVE, {"routing": {"rules": [{"ip": [f"!ext-ip:{name}:fixture"]}]}},
               "действующей конфигурации")
    dependency(MANAGER / "routing-profiles.json", {"profiles": [{"assignments": {"ads": [ref]}}]},
               "сохранённых профилях")
    dependency(Path("opt/etc/xray/04_outbounds_fixture.bak"), {"settings": {"domain": [ref]}},
               "VPN-профиле")
    dependency(BACKEND / "routing-original.json", {"routing": {"rules": [{"domain": [ref]}]}},
               "базовых правилах")
    dependency(BACKEND / "routing-catalog.json", [{"ref": ref}], "зарегистрированные категории")

    # Match the routing snapshot, excluding assignments belonging to old configurations.
    snapshot = json.dumps(read(work / LIVE), ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
    key = sha256(snapshot.encode()).hexdigest()
    assignments = {"vpn": [ref], "direct": [], "block": []}
    dependency(STATE, {key: assignments}, "сохранённых назначениях")

    dependency(XKEEN, {"xkeen": {"xray": {"geodata": [{"file": name, "url": "https://example.invalid/a.dat"}]}}},
               "обновлениях XKeen")
    (work / CRON).write_text(f"0 1 * * * curl -o ./{ASSETS.as_posix()}/{name} https://example.invalid/a.dat\n",
                             encoding="utf-8", newline="\n")
    reject("расписании")
    (work / CRON).unlink()
    reject("зарезервировано", file="geosite_v2fly.dat")
    reject("зарезервировано", file="geosite_xkm_v2fly-geosite.dat")
    reject("зарезервировано", file="zkeenip.dat")
    reject("стандартная база", file="geoip.dat")
    reject("Некорректное имя", status=400, file="../geosite_additional.dat")

    alias = (ASSETS / "alias.dat").as_posix()
    chain = (ASSETS / "chain.dat").as_posix()
    env = dict(fixture.env)
    if os.name == "nt":
        env["MSYS"] = "winsymlinks:sys"
    result = subprocess.run(
        [str(fixture.shell), "-c", 'ln -s "$1" "$2" && ln -s "$3" "$4" && test -L "$4"',
         "sh", name, alias, "alias.dat", chain],
        cwd=work, env=env, capture_output=True, timeout=15,
    )
    assert result.returncode == 0, (result.stdout, result.stderr)
    reject("псевдоним")
    reject("псевдоним", file="chain.dat")
    (work / chain).unlink()
    (work / alias).unlink()

    bad = work / CONF / "08_other.json"
    bad.write_text('{"unfinished":', encoding="utf-8")
    reject("Не удалось безопасно", status=500)
    # Filenames mentioned only in comments and longer DAT names are not references.
    bad.write_text(f'{{"domain":["ext:other-{name}:fixture"]}} // {name}\n', encoding="utf-8")
    write(work / STATE, {"old-key": assignments})
    command = [str(fixture.shell), str(V140 / "dat-remove.sh")]
    checked = subprocess.run([*command, "check", name], cwd=work, env=fixture.env,
                             capture_output=True, timeout=15)
    assert checked.returncode == 0 and source.read_bytes() == data, checked.stderr
    lock_cases = (
        ("opt/var/run/xkeen-manager.flock", b"Another operation is running"),
        ((V140 / "dat-import.lock").as_posix(), b"Another import is running"),
        ((V140 / "category-cache" / (name + ".lock")).as_posix(), b"Source is being read"),
    )
    (work / V140 / "category-cache").mkdir(exist_ok=True)
    for lock, message in lock_cases:
        busy = subprocess.run(
            [str(fixture.shell), "-c", 'exec 7>"$1"; flock -n 7 || exit 99; shift; "$@"',
             "sh", lock, *command, "remove", name],
            cwd=work, env=fixture.env, capture_output=True, timeout=15,
        )
        assert busy.returncode == 4 and message in busy.stderr and source.read_bytes() == data, busy.stderr
    fixture.request(CGI, {"file": name})
    assert not source.exists() and bad.exists()

    managed = "geosite_xkm_fixture.dat"
    target = work / ASSETS / managed
    target.write_bytes(data)
    metadata = work / V140 / "source-metadata" / (managed + ".json")
    write(metadata, {"file": managed, "sha256": "0" * 64, "source": "repository"})
    answer = fixture.request(CGI, {"file": managed}, 409)
    assert "изменён вне менеджера" in answer["message"] and target.exists()
    write(metadata, {"file": managed, "sha256": sha256(data).hexdigest(), "source": "repository"})
    backup = work / V140 / "source-backups" / managed / "version.fixture" / "database.dat"
    backup.parent.mkdir(parents=True)
    backup.write_bytes(data)
    fixture.request(CGI, {"file": managed})
    assert not target.exists() and not metadata.exists() and backup.read_bytes() == data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--tools", type=Path)
    args = parser.parse_args()
    sh, jq = [shutil.which(name) for name in (args.shell, args.jq)]
    if not sh or not jq:
        parser.error("Provide working sh and jq executables.")
    for model in ("KN-1011", "NC-1012"):
        with tempfile.TemporaryDirectory(prefix="xkeen-dat-remove-") as directory:
            verify(Fixture(Path(directory), model, (Path(sh), Path(jq), None, args.tools)))
        print(f"PASS {model}: dependencies, aliases, updates, optional DAT and preserved backups", flush=True)


if __name__ == "__main__":
    main()
