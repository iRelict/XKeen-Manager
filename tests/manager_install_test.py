"""Exercise install.sh with real local jq, flock and Xray. No service is started."""
import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile

from routing_foreign_categories_test import ASSETS, BACKEND, CONF, FIXTURES, LIVE, MANAGER, ROOT, TAIL, WEB
from routing_foreign_categories_test import read, script, write, write_assets


def snapshot(paths):
    return {path: path.read_bytes() for path in paths}


class Stand:
    def __init__(self, work, model, args):
        self.work = work
        self.opt = work / "opt"
        self.shell = args.shell
        self.fixture = FIXTURES / model
        for directory in (ASSETS, CONF, Path("opt/bin"), Path("opt/sbin")):
            (work / directory).mkdir(parents=True, exist_ok=True)
        path = [str(args.shell.parent), *map(str, args.tools), os.environ["PATH"]]
        self.env = dict(os.environ, XKM_OPT_DIR=self.opt.as_posix(), PATH=os.pathsep.join(path),
                        REMOTE_USER="admin", REQUEST_METHOD="GET", HTTP_X_XKEEN_MANAGER="1",
                        HTTP_HOST="xkeen-test.lan:8091", XKM_ALLOWED_HOST="xkeen-test.lan:8091")
        jq = "jq-native.exe" if os.name == "nt" else "jq-native"
        binary_flag = " -b" if os.name == "nt" else ""
        shutil.copyfile(args.jq, self.opt / "bin" / jq)
        (self.opt / "bin" / jq).chmod(0o755)
        script(self.opt / "bin/jq", f'exec {shlex.quote((self.opt / "bin" / jq).as_posix())}{binary_flag} "$@"')
        script(self.opt / "sbin/xkeen", 'touch xkeen-was-called\nexit 1')
        script(self.opt / "sbin/xray", '[ "$1 $2" = "run -test" ] || exit 1\n'
               f'exec {shlex.quote(args.xray.as_posix())} "$@"')
        script(self.opt / "bin/pidof", 'exit 1')
        self.template = self.fixture / "routing-original.json"
        self.catalog = read(self.fixture / "routing-catalog.json")
        write_assets(work, read(self.template), self.catalog)
        shutil.copyfile(self.fixture / "05_routing.json", work / LIVE)
        outbound = {"outbounds": [{"tag": tag, "protocol": "freedom"} for tag in ("direct", "vless-reality")]}
        write(work / CONF / "04_outbounds.json", outbound)
        write(work / "opt/etc/xray/04_outbounds_local.bak", outbound)
        (work / CONF / "10_fixture.jsonc").write_text('// local\n{"log":{"loglevel":"warning"}}\n', encoding="utf-8")
        self.xkeen = snapshot(path for path in (work / "opt/etc/xray").rglob("*") if path.is_file())

    def run(self, *args, error=None):
        proc = subprocess.run([self.shell, ROOT / "install.sh", *map(str, args)], cwd=self.work,
                              env=self.env, encoding="utf-8", capture_output=True, timeout=150)
        if error is None:
            assert proc.returncode == 0, (proc.stdout, proc.stderr)
        else:
            assert proc.returncode == 1 and error in proc.stderr, (proc.stdout, proc.stderr)
        assert not (self.work / "xkeen-was-called").exists()
        assert snapshot(self.xkeen) == self.xkeen
        assert not list((self.opt / "tmp").iterdir())

    def cgi(self, name, status="200 OK", **environment):
        source = (self.work / WEB / name).read_text(encoding="utf-8").replace("/opt/", "./opt/")
        lines = source.splitlines()
        for i, line in enumerate(lines):
            if line.startswith(("PATH=", "export PATH=")):
                lines[i] = 'export PATH="$PWD/opt/bin:$PATH"'
        proc = subprocess.run([self.shell], input="\n".join(lines),
                              cwd=self.work, env=self.env | environment, capture_output=True, encoding="utf-8", timeout=30)
        assert proc.returncode == 0 and not proc.stderr, (proc.stdout, proc.stderr)
        headers, body = proc.stdout.split("\n\n", 1)
        assert f"Status: {status}" in headers or (name == "profiles.cgi" and status == "200 OK"), (headers, body)
        return json.loads(body)

    def assert_package(self):
        for line in (ROOT / "install.manifest").read_text().splitlines():
            mode, path = line.split()
            installed = self.opt / path
            assert installed.read_bytes() == (ROOT / "opt" / path).read_bytes(), path
            if os.name != "nt":
                assert installed.stat().st_mode & 0o777 == int(mode, 8), path


def clean_install(stand):
    live = stand.work / LIVE
    managed = read(stand.template)
    managed["routing"]["rules"][0]["ruleTag"] = "xkm-vpn-domains"
    write(live, managed)
    stand.xkeen[live] = live.read_bytes()
    stand.run("install", error="Cannot use current routing as a clean template")
    assert not (stand.work / WEB / "index.html").exists()

    shutil.copyfile(stand.template, live)
    stand.xkeen[live] = live.read_bytes()
    invalid = stand.work / CONF / "20_invalid.toml"
    invalid.write_text("[[outbounds]]\nprotocol = 'invalid-local-test'\n", encoding="utf-8")
    stand.run("install", stand.template, error="Xray validation failed")
    assert not (stand.work / WEB / "index.html").exists()
    assert not (stand.work / TAIL).exists()
    invalid.unlink()
    stand.run("install")
    stand.assert_package()
    assert read(stand.work / BACKEND / "routing-original.json") == read(live)
    assert stand.cgi("routing-v140.cgi")["available"]
    for name in ("routing-v140.cgi", "category-list-v140.cgi", "traffic.cgi"):
        stand.cgi(name, "403 Forbidden", HTTP_HOST="unconfigured.example")
        stand.cgi(name, "403 Forbidden", HTTP_HOST="", XKM_ALLOWED_HOST="")
        stand.cgi(name, "403 Forbidden", REMOTE_USER="")
    assert stand.cgi("routing-profiles-v140.cgi") == {"profiles": []}
    assert stand.cgi("profiles.cgi")[0]["name"] == "local"
    assert stand.cgi("autocheck.cgi") == {"enabled": False}
    stand.run("install", stand.template, error="Existing manager detected")


def update(stand, legacy):
    work = stand.work
    shutil.copytree(legacy / "opt/etc/xkeen-manager", work / MANAGER)
    shutil.copytree(legacy / WEB, work / WEB)
    shutil.copyfile(stand.template, work / MANAGER / "routing-original.json")
    shutil.copyfile(stand.template, work / BACKEND / "routing-original.json")
    write(work / BACKEND / "routing-catalog.json", stand.catalog)
    shutil.copyfile(stand.fixture / "routing-profiles.json", work / MANAGER / "routing-profiles.json")
    write(work / MANAGER / "meta.json", {"profiles": {"local": {"title": "Original title"}}, "order": ["local"]})
    write(work / MANAGER / "results.json", {"local": {"check": "pending"}})
    write(work / MANAGER / "traffic.json", {"profiles": {"local": {}}})
    write(work / BACKEND / "routing-assignments.json", {"test-marker": True})
    (work / MANAGER / "autocheck.enabled").touch()
    state_paths = ["meta.json", "results.json", "traffic.json", "autocheck.enabled",
                   "routing-profiles.json", "routing-original.json", "v140/backend/routing-catalog.json",
                   "v140/backend/routing-original.json", "v140/backend/routing-assignments.json"]
    state = snapshot(work / MANAGER / path for path in state_paths)
    sender = work / MANAGER / "failover-notify.sh"
    notify = work / MANAGER / "failover-notifications.json"
    sender.write_text("curl -q --proto '=smtp,smtps' --interface 'if!cdc_br0' --ssl-reqd --silent\n", encoding="utf-8")
    original_settings = {"smtp":{"enabled":True,"password":"fixture"}, "telegram":{"enabled":False}}
    write(notify, original_settings)
    old_files = snapshot(path for root in (work / MANAGER, work / WEB) for path in root.rglob("*") if path.is_file())

    # Fail one actual publication after earlier files have been replaced, then let rollback proceed.
    real_mv = shutil.which("mv", path=stand.env["PATH"])
    assert real_mv
    mv = stand.opt / "bin/mv"
    script(mv, 'case "$3" in\n'
           '    */xkeen-manager/index.html)\n'
           '        if [ ! -e simulated-failure ]; then touch simulated-failure; exit 1; fi ;;\n'
           'esac\n'
           f'exec {shlex.quote(Path(real_mv).as_posix())} "$@"')
    stand.run("update", error="Failed to publish")
    assert snapshot(path for root in (work / MANAGER, work / WEB) for path in root.rglob("*") if path.is_file()) == old_files
    assert not (work / TAIL).exists()
    mv.unlink()

    stand.run("update")
    stand.assert_package()
    assert read(notify) == {**original_settings, "smtp": {**original_settings["smtp"], "interface":"cdc_br0"}}
    chosen = {"smtp": {**original_settings["smtp"], "interface":"wan.2"}}
    write(notify, chosen)
    before = notify.read_bytes()
    stand.run("update")
    assert notify.read_bytes() == before
    assert snapshot(state) == state
    assert stand.cgi("routing-v140.cgi")["catalog"] == stand.catalog
    assert stand.cgi("routing-profiles-v140.cgi") == read(stand.fixture / "routing-profiles.json")
    assert stand.cgi("profiles.cgi")[0]["title"] == "Original title"
    assert stand.cgi("autocheck.cgi") == {"enabled": True}


def default_ad_categories(stand):
    refs = {f"ext:geosite_v2fly.dat:{code}" for code in ("category-ads", "category-ads-all")}
    write_assets(stand.work, read(stand.template), stand.catalog + [{"ref": ref} for ref in sorted(refs)])
    stand.xkeen = snapshot(stand.xkeen)
    stand.run("install", stand.template)
    catalog = stand.work / BACKEND / "routing-catalog.json"
    assert {entry["ref"] for entry in read(catalog)} == refs
    # New databases can expose both optional categories on upgrade.
    refs.update({"ext:geosite_v2fly.dat:category-ads-and-telemetry", "ext:geosite_v2fly.dat:category-ads-ir"})
    write_assets(stand.work, read(stand.template), stand.catalog + [{"ref": ref} for ref in sorted(refs)])
    stand.xkeen = snapshot(stand.xkeen)
    stand.run("update")
    assert sorted(entry["ref"] for entry in read(catalog)) == sorted(refs)
    installed = catalog.read_bytes()
    stand.run("update")
    assert catalog.read_bytes() == installed

    removal = stand.work / BACKEND / "routing-catalog-edit.sh"
    localized = removal.read_text(encoding="utf-8").replace("/opt/", "./opt/")
    removal.write_text(localized, encoding="utf-8", newline="\n")
    env = dict(stand.env, PATH=os.pathsep.join((str(stand.opt / "bin"), stand.env["PATH"])))
    for action in ("check-remove", "remove"):
        for ref in sorted(refs):
            proc = subprocess.run([stand.shell, removal, action, ref], cwd=stand.work,
                                  env=env, encoding="utf-8", capture_output=True, timeout=30)
            assert proc.returncode == 2 and "is protected" in proc.stderr, (proc.stdout, proc.stderr)
    assert catalog.read_bytes() == installed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", type=Path, default=Path(shutil.which("sh") or "sh"))
    parser.add_argument("--jq", type=Path, default=Path(shutil.which("jq") or "jq"))
    parser.add_argument("--xray", type=Path, required=True)
    parser.add_argument("--legacy", type=Path, required=True, help="Unpacked v1.4.0 source tree")
    parser.add_argument("--tools", type=Path, action="append", default=[])
    models = ("KN-1011", "NC-1012")
    parser.add_argument("--model", choices=models)
    cases = (clean_install, update, default_ad_categories)
    parser.add_argument("--case", choices=[case.__name__ for case in cases])
    args = parser.parse_args()
    for model in (args.model,) if args.model else models:
        for case in cases:
            if args.case and args.case != case.__name__:
                continue
            with tempfile.TemporaryDirectory(prefix="xkm-installer-") as work:
                stand = Stand(Path(work), model, args)
                if case is update:
                    case(stand, args.legacy)
                else:
                    case(stand)
                print(f"PASS {model} {case.__name__}", flush=True)


if __name__ == "__main__":
    main()
