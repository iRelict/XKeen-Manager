"""Exercise install.sh with real local jq, flock and Xray. No service is started."""
import argparse
import hashlib
import json
import os
import re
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
            expected = (ROOT / "opt" / path).read_bytes()
            if path.endswith(".html"):
                def version(m):
                    asset = installed.parent / m[1].decode("ascii")
                    return m[1] + b"?v=" + hashlib.sha256(asset.read_bytes()).hexdigest()[:16].encode()
                expected = re.sub(rb'([\w.-]+\.(?:js|css))\?v=[^"]+', version, expected)
            assert installed.read_bytes() == expected, path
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
    ad_fixture(stand)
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
    assert stand.cgi("autocheck.cgi") == {"enabled": False, "interval": 60, "managed": False}
    stand.run("install", stand.template, error="Existing manager detected")


def update(stand, legacy):
    work = stand.work
    ad_fixture(stand)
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
    assert not (work / ASSETS / AD_FILE).exists()
    mv.unlink()

    stand.run("update")
    stand.assert_package()
    assert read(notify) == {**original_settings, "smtp": {**original_settings["smtp"], "interface":"cdc_br0"}}
    chosen = {"smtp": {**original_settings["smtp"], "interface":"wan.2"}}
    write(notify, chosen)
    before = notify.read_bytes()
    stand.run("update")
    assert notify.read_bytes() == before
    state.pop(work / BACKEND / "routing-catalog.json")
    assert snapshot(state) == state
    updated = stand.cgi("routing-v140.cgi")["catalog"]
    assert updated[:len(stand.catalog)] == stand.catalog
    added = [item["ref"] for item in updated[len(stand.catalog):]]
    assert len(added) == len(set(added))
    assert set(added) == AD_REFS | {
        f"ext:{file}.dat:{code}" for file, codes in {
            "geosite_refilter":"refilter", "geoip_refilter":"refilter",
            "geosite_v2fly":"whatsapp", "geosite_zkeen":"domains youtube politic other",
            "geoip_zkeenip":("youtube cloudflare discord meta telegram" if "ext:zkeenip.dat:cdn77" in stand.template.read_text() else "cdn77 youtube cloudflare discord meta telegram")
        }.items() for code in codes.split()
    }, added
    assert stand.cgi("routing-profiles-v140.cgi") == read(stand.fixture / "routing-profiles.json")
    assert stand.cgi("profiles.cgi")[0]["title"] == "Original title"
    assert stand.cgi("autocheck.cgi") == {"enabled": True, "interval": 60, "managed": False}


AD_FILE = "geosite_v2fly.dat"
AD_CODES = ("category-ads-all", "category-ads-and-telemetry", "category-ads", "category-ads-ir")
AD_REFS = {f"ext:{AD_FILE}:{code}" for code in AD_CODES}


LOYAL_FILE = "geosite_xkm_loyalsoldier-geosite.dat"
LOYAL_REF = f"ext:{LOYAL_FILE}:category-ads-all"


def ad_fixture(stand):
    # Exercise repository checksum checks with an offline curl stub.
    remote = stand.work / "repository"
    (remote / ASSETS).mkdir(parents=True)
    write_assets(remote, read(stand.template), [{"ref": ref} for ref in sorted(AD_REFS)])
    db = remote / ASSETS / AD_FILE
    checksum = stand.work / "dlc.sha256sum"
    checksum.write_text(hashlib.sha256(db.read_bytes()).hexdigest() + "  dlc.dat\n", encoding="ascii")
    if os.name == "nt" and not shutil.which("ln", path=stand.env["PATH"]):
        script(stand.opt / "bin/ln", """[ "$1" != -s ] || exit 1
python -c 'import os,sys; os.link(*sys.argv[1:])' "$1" "$2"\n""")
    script(stand.opt / "bin/curl", f"""set -eu
while [ "$1" != -o ]; do shift; done
echo called >> downloads
case "$3" in
    https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat.sha256sum) cp dlc.sha256sum "$2" ;;
    https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat) cp repository/{ASSETS.as_posix()}/{AD_FILE} "$2" ;;
    *) exit 5 ;;
esac""")
    return db


def six_dat_defaults(stand):
    ad_fixture(stand)
    stand.run("install", stand.template)
    assert not (stand.work / ASSETS / LOYAL_FILE).exists()
    catalog = stand.work / BACKEND / "routing-catalog.json"
    assert AD_REFS <= {item["ref"] for item in read(catalog)}
    assert LOYAL_REF not in {item["ref"] for item in read(catalog)}
    # Simulate an upgrade with a missing DAT and an incomplete catalog.
    target = stand.work / ASSETS / "geoip_zkeenip.dat"
    ref = "ext:geoip_zkeenip.dat:discord"
    assert ref in {e["ref"] for e in read(catalog)}
    original = target.read_bytes()
    target.unlink()
    write(catalog, [e for e in read(catalog) if e["ref"] != ref])
    stand.run("update")
    assert target.read_bytes() == original
    assert [e["ref"] for e in read(catalog)].count(ref) == 1
    restored = catalog.read_bytes()
    assert set(stand.cgi("routing-v140.cgi")["adCategories"]) == AD_REFS
    assert not (stand.work / "downloads").exists()
    stand.run("update")
    assert not (stand.work / "downloads").exists()
    assert catalog.read_bytes() == restored
    assert [item["ref"] for item in read(catalog)].count(LOYAL_REF) == 0


def missing_ad_source(stand):
    target = stand.work / ASSETS / AD_FILE
    assert not target.exists()
    db = ad_fixture(stand)
    write_assets(stand.work/"repository", read(stand.template), [{"ref": ref} for ref in sorted(AD_REFS | {"ext:geosite_v2fly.dat:whatsapp"})])
    checksum = stand.work / "dlc.sha256sum"
    valid = (hashlib.sha256(db.read_bytes()).hexdigest()+"  dlc.dat\n").encode()
    checksum.write_text("0" * 64 + "  dlc.dat\n", encoding="ascii")
    stand.run("install", stand.template)
    assert target.read_bytes() == (ROOT/"defaults"/AD_FILE).read_bytes()
    assert not (stand.work/"downloads").exists()
    assert AD_REFS <= {e["ref"] for e in read(stand.work / BACKEND / "routing-catalog.json")}
    checksum.write_bytes(valid)
    write_assets(stand.work, read(stand.template), stand.catalog + [{"ref": f"ext:{AD_FILE}:{code}"} for code in AD_CODES[:1]])
    stand.run("update")
    assert target.read_bytes() == db.read_bytes()
    downloads = stand.work / "downloads"
    downloads.unlink()
    stand.run("update")
    assert target.read_bytes() == db.read_bytes() and not downloads.exists()


def existing_managed_source(stand):
    alias = "geosite_xkm_v2fly-geosite.dat"
    refs = {f"ext:{alias}:{code}" for code in AD_CODES}
    write_assets(stand.work, read(stand.template), stand.catalog + [{"ref": ref} for ref in sorted(refs | {LOYAL_REF})])
    stand.xkeen = snapshot(stand.xkeen)
    script(stand.opt / "bin/curl", "touch unwanted-download; exit 1")
    stand.run("install", stand.template)
    assert not (stand.work / ASSETS / AD_FILE).exists()
    assert not (stand.work / "unwanted-download").exists()
    catalog = stand.work / BACKEND / "routing-catalog.json"
    assert refs <= {e["ref"] for e in read(catalog)}
    assert LOYAL_REF not in {e["ref"] for e in read(catalog)}
    # Older users can still have explicit routes to their own database.
    old = (stand.work / ASSETS / LOYAL_FILE).read_bytes()
    write(catalog,read(catalog)+[dict(ref=LOYAL_REF,kind="domain",name="legacy",description="user")])
    stand.run("update")
    assert (stand.work / ASSETS / LOYAL_FILE).read_bytes() == old
    assert [e["ref"] for e in read(catalog)].count(LOYAL_REF) == 1
    assert not (stand.work / "unwanted-download").exists()


def default_ad_categories(stand):
    core = [f"ext:{AD_FILE}:{code}" for code in AD_CODES[:1]]
    write_assets(stand.work, read(stand.template), stand.catalog + [{"ref": ref} for ref in core])
    stand.xkeen = snapshot(stand.xkeen)
    db = ad_fixture(stand)
    target = stand.work / ASSETS / AD_FILE
    valid = db.read_bytes()
    db.write_bytes(target.read_bytes())
    (stand.work / "dlc.sha256sum").write_text(hashlib.sha256(db.read_bytes()).hexdigest() + "  dlc.dat\n", encoding="ascii")
    stand.run("install", stand.template, error="all four default ad categories")
    assert not (stand.work / WEB / "index.html").exists()
    target.write_bytes(valid)
    stand.xkeen = snapshot(stand.xkeen)
    (stand.work / "downloads").unlink()
    stand.run("install", stand.template)
    catalog = stand.work / BACKEND / "routing-catalog.json"
    assert not (stand.work / "downloads").exists()
    assert AD_REFS <= {entry["ref"] for entry in read(catalog)}
    entries = [entry for entry in read(catalog) if entry["ref"] in core]
    entries[0]["description"] = "existing"
    write(catalog, entries)
    stand.run("update")
    assert AD_REFS <= {entry["ref"] for entry in read(catalog)}
    assert read(catalog)[:len(entries)] == entries
    installed = catalog.read_bytes()
    stand.run("update")
    assert catalog.read_bytes() == installed
    assert not (stand.work / "downloads").exists()
    refs = AD_REFS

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
    optional = [f"ext:{AD_FILE}:whatsapp-test"]
    original = read(catalog)
    assert not any(item["ref"] in optional for item in original)
    write(catalog, original + [dict(ref=ref, kind="domain", name=ref.split(":")[-1], description="") for ref in optional])
    for ref in optional:
        for action in ("check-remove", "remove"):
            proc = subprocess.run([stand.shell, removal, action, ref], cwd=stand.work,
                                  env=env, encoding="utf-8", capture_output=True, timeout=30)
            assert proc.returncode == 0, (proc.stdout, proc.stderr)
    assert read(catalog) == original
    stand.run("update")
    assert read(catalog) == original


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", type=Path, default=Path(shutil.which("sh") or "sh"))
    parser.add_argument("--jq", type=Path, default=Path(shutil.which("jq") or "jq"))
    parser.add_argument("--xray", type=Path, required=True)
    parser.add_argument("--legacy", type=Path, required=True, help="Unpacked v1.4.0 source tree")
    parser.add_argument("--tools", type=Path, action="append", default=[])
    models = ("KN-1011", "NC-1012")
    parser.add_argument("--model", choices=models)
    cases = (clean_install, update, default_ad_categories, missing_ad_source, existing_managed_source, six_dat_defaults)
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
