"""Verify CGI candidate validation with the real local Xray executable."""
import argparse
from pathlib import Path
import shlex
import shutil
import tempfile

from routing_foreign_categories_test import ASSETS, BACKEND, CONF, LIVE, ROOT, WEB, Fixture, read, script, write, write_assets


CATALOG = BACKEND / "routing-catalog.json"
ACTIVE = CONF / "04_outbounds.json"
VPN = Path("opt/etc/xray/04_outbounds_fixture.bak")
HELPER = BACKEND / "xray-config-snapshot.sh"
FILE = "geosite_added_fixture.dat"
REF = f"ext:{FILE}:trial"
CATEGORY = {"file": FILE, "category": "trial", "name": "Local test category", "description": ""}
FORMATS = {
    "jsonc": '// Fixture\n{"outbounds":[{"tag":"fragment","protocol":"invalid-local-test"}]}\n',
    "yaml": "outbounds:\n  - tag: fragment\n    protocol: invalid-local-test\n",
    "yml": "outbounds:\n  - tag: fragment\n    protocol: invalid-local-test\n",
    "toml": '[[outbounds]]\ntag = "fragment"\nprotocol = "invalid-local-test"\n',
}


def install_commands(fixture):
    work = fixture.work
    for target in (WEB / "control.cgi", WEB / "configs.cgi", WEB / "category-v140.cgi",
                   BACKEND / "routing-catalog-add.sh"):
        source = (ROOT / target).read_text(encoding="utf-8")
        export = next(line for line in source.splitlines() if line.startswith("export PATH="))
        source = source.replace(export, 'export PATH="$PWD/bin:$PATH"', 1)
        destination = work / target
        destination.write_text(source.replace("/opt/", "./opt/"), encoding="utf-8", newline="\n")
        destination.chmod(0o755)
    if (ROOT / HELPER).exists():
        shutil.copyfile(ROOT / HELPER, work / HELPER)
    shutil.copyfile(ROOT / BACKEND / "live.sh", work / BACKEND / "live.sh")

    xray = f'''[ "$1 $2" = 'run -test' ] || exit 1
{shlex.quote(fixture.xray.as_posix())} "$@" > xray-test.log 2>&1 || {{
    cat xray-test.log
    exit 1
}}
cat xray-test.log
if [ -f change-fragment ]; then
    printf '%s\\n' 'log: {{ loglevel: error }}' > ./opt/etc/xray/configs/11_late.yaml
fi
'''
    script(work / "bin/xray", xray)
    script(work / "opt/sbin/xray", xray)
    script(work / "bin/timeout", '[ "$1" = 60 ] || exit 1\nshift\nexec "$@"')
    script(work / "opt/sbin/xkeen",
           '[ "$1" = -restart ] || exit 1\nprintf "%s\\n" "$1" >> service.log\nprintf "102\\n" > test-pid')


def outbounds(port):
    return {"outbounds": [
        {"tag": "direct", "protocol": "freedom"},
        {"tag": "vless-reality", "protocol": "vless", "settings": {"vnext": [
            {"address": "127.0.0.1", "port": port, "users": [
                {"id": "00000000-0000-4000-8000-000000000001", "encryption": "none"}
            ]}
        ]}},
    ]}


def verify(fixture, operation):
    work = fixture.work
    install_commands(fixture)
    write(work / ACTIVE, outbounds(4041))
    write(work / VPN, outbounds(4042))
    (work / "test-pid").write_text("101\n", encoding="utf-8")
    write_assets(work, fixture.base, fixture.catalog + [{"ref": REF}])
    target = {
        "connect": ("control.cgi", {"action": "connect", "name": "fixture"}, ACTIVE),
        "create": ("configs.cgi", {"action": "create", "name": "new", "config": outbounds(4043)},
                   VPN.with_name("04_outbounds_new.bak")),
        "update": ("configs.cgi", {"action": "update", "name": "fixture", "config": outbounds(4043)}, VPN),
        "register": ("category-v140.cgi", CATEGORY, CATALOG),
    }
    endpoint, payload, expected_write = target[operation]
    paths = (ACTIVE, VPN, LIVE, CATALOG, VPN.with_name("04_outbounds_new.bak"))

    def read_state():
        return {path: (work / path).read_bytes() if (work / path).exists() else None for path in paths}

    before = read_state()
    for extension, content in FORMATS.items():
        name = f".10_fixture.{extension}" if extension == "yaml" else f"10_fixture.{extension}"
        extra = work / CONF / name
        extra.write_text(content, encoding="utf-8", newline="\n")
        fixture.request(endpoint, payload, status=422 if operation == "register" else 400)
        log = (work / "xray-test.log").read_text(encoding="utf-8")
        assert name in log and "invalid-local-test" in log, log
        assert read_state() == before and not (work / "service.log").exists()
        assert not list((work / "opt/tmp").iterdir())
        extra.unlink()

    for name, value in {
        "10_valid.jsonc": '// Fixture\n{"log":{"loglevel":"warning"}}\n',
        "12_valid.yaml": "log:\n  loglevel: warning\n",
        "13_valid.toml": '[log]\nloglevel = "warning"\n',
    }.items():
        (work / CONF / name).write_text(value, encoding="utf-8", newline="\n")

    (work / "change-fragment").touch()
    fixture.request(endpoint, payload, status=409)
    assert read_state() == before and not (work / "service.log").exists()
    assert not list((work / "opt/tmp").iterdir())
    (work / "change-fragment").unlink()
    (work / CONF / "11_late.yaml").unlink()

    if operation == "register":
        fixture.request(endpoint, {**payload, "category": "not-in-dat"}, status=422)
        assert read_state() == before

    fixture.request(endpoint, payload)
    after = read_state()
    assert {path for path in paths if after[path] != before[path]} == {expected_write}
    assert not list((work / "opt/tmp").iterdir())
    for name in ("10_valid.jsonc", "12_valid.yaml", "13_valid.toml"):
        assert name in (work / "xray-test.log").read_text(encoding="utf-8")
    if operation == "connect":
        assert after[ACTIVE] == before[VPN]
        assert (work / "service.log").read_text().splitlines() == ["-restart"]
    else:
        assert not (work / "service.log").exists()
    if operation == "register":
        assert read(work / CATALOG)[-1]["ref"] == REF
    print(f"PASS {operation}: all fragments, rejected candidate, stale snapshot, isolated write and cleanup", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--tools", type=Path)
    parser.add_argument("--xray", required=True, type=Path)
    operations = ("connect", "create", "update", "register")
    parser.add_argument("--operation", choices=operations)
    args = parser.parse_args()
    sh, jq = [shutil.which(cmd) for cmd in (args.shell, args.jq)]
    if not sh or not jq or not args.xray.is_file():
        parser.error("Provide working sh, jq and Xray executables.")
    for model in ("KN-1011", "NC-1012"):
        print(model, flush=True)
        for operation in (args.operation,) if args.operation else operations:
            with tempfile.TemporaryDirectory(prefix="xkeen-xray-fragments-") as folder:
                fixture = Fixture(Path(folder), model, (Path(sh), Path(jq), args.xray.resolve(), args.tools))
                verify(fixture, operation)


if __name__ == "__main__":
    main()
