"""Offline foreign assignment regressions. Requires POSIX sh, jq, awk, flock and coreutils.

Run python tests/routing_foreign_categories_test.py, optionally with --xray /path/to/xray
to validate the generated Xray configuration against synthetic DAT files.
No service is started and no network request is made.
"""
import argparse
from copy import deepcopy
from ipaddress import ip_network
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
BACKEND = Path("opt/etc/xkeen-manager/v140/backend")
MANAGER = Path("opt/etc/xkeen-manager")
ASSETS = Path("opt/etc/xray/dat")
CONF = Path("opt/etc/xray/configs")
WEB = Path("opt/share/www/xkeen-manager")
TAIL = CONF / "99_xkm-category-tail.json"
LIVE = CONF / "05_routing.json"
STATE = BACKEND / "routing-assignments.json"
FIXTURES = ROOT / "tests/fixtures/routing-v140"
PRIVATE = "ext:geoip_v2fly.dat:private"
RU = "ext:geoip_v2fly.dat:ru"
CATEGORY_PREFIX = "xkm-category-"
FORCE = {"force-proxy-redirect", "force-proxy-tproxy"}
ORDINARY = {"redirect", "tproxy"}
EMPTY_CUSTOM = {"directDomains": [], "directIPs": [], "vpnDomains": [], "vpnIPs": []}


def write(path, data):
    path.write_text(json.dumps(data) + "\n", encoding="utf-8", newline="\n")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def script(path, body):
    path.write_text("#!/bin/sh\n" + body + "\n", encoding="utf-8", newline="\n")
    path.chmod(0o755)


def pb_bytes(tag, data):
    number = len(data)
    encoded = bytearray()
    while number >= 128:
        encoded.append((number & 127) | 128)
        number >>= 7
    return bytes([8 * tag + 2]) + encoded + bytes([number]) + data


def write_assets(work, base, catalog):
    # Minimal GeoIPList/GeoSiteList messages from Xray's geodat.proto.
    refs = dict.fromkeys((entry["ref"] for entry in catalog))
    for rule in base["routing"]["rules"]:
        for ref in rule.get("domain", []) + rule.get("ip", []):
            if ref.startswith("ext:"):
                refs[ref] = None
    assets = {}
    for ref in refs:
        _, name, code = ref.split(":")
        if name.startswith("geosite_"):
            entry = b"\x08\x03" + pb_bytes(2, (code + ".example").encode())
        else:
            network = ip_network("10.0.0.0/8" if code == "private" else "203.0.113.0/24")
            entry = pb_bytes(1, network.network_address.packed) + bytes([16, network.prefixlen])
        data = pb_bytes(1, code.upper().encode()) + pb_bytes(2, entry)
        assets.setdefault(name, bytearray()).extend(pb_bytes(1, data))
    for name, data in assets.items():
        (work / ASSETS / name).write_bytes(data)


class Fixture:
    def __init__(self, work, model, tools):
        self.work = work
        self.shell, jq, xray, commands = tools
        self.env = os.environ.copy()
        path = [str(self.shell.parent), self.env.get("PATH", "")]
        if commands is not None:
            path.insert(0, str(commands))
        self.env["PATH"] = os.pathsep.join(path)
        fixture = FIXTURES / model
        for directory in (BACKEND, ASSETS, CONF, WEB, Path("opt/tmp"), Path("opt/var/run"),
                          Path("opt/var/log"), Path("opt/sbin"), Path("bin")):
            (work / directory).mkdir(parents=True, exist_ok=True)
        for file in (ROOT / BACKEND).glob("*.jq"):
            shutil.copyfile(file, work / BACKEND / file.name)
        for file in (BACKEND / "routing-assignment-state.sh", BACKEND.parent / "jsonc-strip.awk",
                     TAIL):
            shutil.copyfile(ROOT / file, work / file)
        for file in (BACKEND / "routing-prepare.sh", BACKEND / "routing-catalog-edit.sh",
                     WEB / "routing-v140.cgi", WEB / "routing-profiles-v140.cgi"):
            source = (ROOT / file).read_text(encoding="utf-8")
            path = next((line for line in source.splitlines() if line.startswith("export PATH=")), None)
            if path is None:
                source = source.replace("#!/bin/sh\n", '#!/bin/sh\nexport PATH="$PWD/bin:$PATH"\n', 1)
            else:
                source = source.replace(path, 'export PATH="$PWD/bin:$PATH"', 1)
            target = work / file
            target.write_text(source.replace("/opt/", "./opt/"),
                              encoding="utf-8", newline="\n")
            target.chmod(0o755)

        self.base = read(fixture / "routing-original.json")
        self.catalog = read(fixture / "routing-catalog.json")
        self.enabled = read(fixture / "apply-request.json")["enabled"]
        has_asn = any(rule.get("ruleTag") == "custom-asn-vpn" for rule in self.base["routing"]["rules"])
        self.options = {"mode": "foreign", "asnEnabled": has_asn}
        write(work / BACKEND / "routing-original.json", self.base)
        write(work / MANAGER / "routing-original.json", self.base)
        write(work / BACKEND / "routing-catalog.json", self.catalog)
        shutil.copyfile(fixture / "05_routing.json", work / LIVE)
        shutil.copyfile(fixture / "routing-profiles.json", work / MANAGER / "routing-profiles.json")
        write(work / CONF / "04_outbounds.json", {
            "outbounds": [{"tag": tag, "protocol": "freedom"} for tag in ("direct", "vless-reality")]
        })
        write_assets(work, self.base, self.catalog)

        jq_name = "jq-native.exe" if os.name == "nt" else "jq-native"
        shutil.copy2(jq, work / "bin" / jq_name)
        binary = " -b" if os.name == "nt" else ""
        script(work / "bin/jq", f'exec "$PWD/bin/{jq_name}"{binary} "$@"')
        script(work / "bin/pidof", 'cat test-pid 2>/dev/null')
        if xray is None:
            script(work / "bin/xray", '[ "$1 $2" = "run -test" ]')
        else:
            script(work / "bin/xray",
                   '[ "$1 $2" = "run -test" ] || exit 1\n'
                   f'exec {shlex.quote(xray.as_posix())} "$@"')
        script(work / "bin/sleep", ':')
        script(work / MANAGER / "traffic.sh", ':')
        script(work / "opt/sbin/xray", '[ "$1 $2" = "api statsquery" ]')
        script(work / "opt/sbin/xkeen",
               '[ "$1" = -restart ] || exit 1\n'
               'if [ -f fail-once ]; then rm -f fail-once; exit 1; fi\nprintf "102\\n" > test-pid')

    def request(self, cgi, payload=None, status=200):
        method = "GET" if payload is None else "POST"
        data = b"" if payload is None else json.dumps(payload).encode()
        env = dict(self.env, REQUEST_METHOD=method, CONTENT_LENGTH=str(len(data)),
                   REMOTE_USER="admin", HTTP_HOST="192.168.1.1:8080", HTTP_X_XKEEN_MANAGER="1")
        proc = subprocess.run([str(self.shell), str(WEB / cgi)], env=env, input=data,
                              cwd=self.work, capture_output=True, timeout=30)
        assert proc.returncode == 0, (proc.stdout, proc.stderr)
        headers, body = proc.stdout.split(b"\r\n\r\n", 1)
        if not headers.startswith(f"Status: {status} ".encode()):
            log = self.work / "opt/var/log/xkeen-manager-routing-api.log"
            raise AssertionError((status, proc.stdout, proc.stderr, log.read_text() if log.exists() else None))
        return json.loads(body)

    def routing(self):
        return self.request("routing-v140.cgi")

    def apply(self, assignments, options=None, custom=None, status=200):
        options = self.options if options is None else options
        enabled = [] if options["mode"] == "foreign" else assignments["vpn"]
        custom = EMPTY_CUSTOM if custom is None else custom
        return self.request("routing-v140.cgi", {
            "enabled": enabled, "assignments": assignments, "custom": custom, "options": options
        }, status)


def verify_priorities(fixture, xray):
    work = fixture.work
    domains = [ref for rule in fixture.base["routing"]["rules"]
               if rule["outboundTag"] == "vless-reality" for ref in rule.get("domain", [])]
    assigned = {
        "vpn": fixture.enabled[:1],
        "direct": [next(ref for ref in domains if ref not in fixture.enabled[:1])],
        "block": [next(ref for ref in fixture.enabled[1:] if "geoip_" in ref or "zkeenip.dat" in ref)],
    }
    assigned = {key: sorted(refs) for key, refs in assigned.items()}
    plain = {"vpn": [], "direct": [], "block": []}
    manual = {**EMPTY_CUSTOM, "vpnIPs": ["203.0.113.42"]}
    fixture.apply(plain, custom=manual)
    before = read(work / LIVE)["routing"]["rules"]
    fixture.apply(assigned, custom=manual)
    rules = read(work / LIVE)["routing"]["rules"]
    def generated(rule):
        return rule.get("ruleTag", "").startswith(CATEGORY_PREFIX)
    assert [rule for rule in rules if not generated(rule)] == before
    block, direct = [rule for rule in rules if generated(rule)]
    assert block["outboundTag"] == "xkm-category-block" and block["ip"] == assigned["block"]
    assert direct["outboundTag"] == "direct" and direct["domain"] == assigned["direct"]
    assert all(set(rule["inboundTag"]) == ORDINARY for rule in (block, direct))
    assert all(FORCE.isdisjoint(rule["inboundTag"]) for rule in (block, direct))
    positions = {rule.get("ruleTag"): index for index, rule in enumerate(rules)}
    assert positions["xkm-vpn-ips"] < positions["xkm-category-block-ip"] < positions["xkm-category-direct-domain"]
    assert next(i for i, rule in enumerate(rules) if rule.get("ip") == [PRIVATE]) < positions["xkm-category-block-ip"]
    assert positions["xkm-category-direct-domain"] < next(
        i for i, rule in enumerate(rules) if rule.get("ip") == [RU]
    )
    status = fixture.routing()
    assert status["enabled"] == [] and status["assignments"] == assigned and status["assignmentsSaved"]
    if xray is not None:
        merged = subprocess.run([str(xray), "run", "-confdir", str(work / CONF), "-dump"],
                                text=True, capture_output=True, check=True,
                                env=dict(fixture.env, XRAY_LOCATION_ASSET=str(work / ASSETS)))
        dump = json.loads(merged.stdout)
        outbounds = dump.get("outbounds", dump.get("outbound", []))
        assert [outbound["tag"] for outbound in outbounds] == [
            "direct", "vless-reality", "xkm-category-block"
        ], dump.keys()
        print("PASS Xray loads the category rules and keeps the blackhole last")
    print("PASS foreign inserts block and direct between manual/private and ru, preserving every old rule")

    selective = {**fixture.options, "mode": "selective"}
    fixture.apply(assigned, options=selective, custom=manual)
    assert not any(generated(rule) for rule in read(work / LIVE)["routing"]["rules"])
    assert fixture.routing()["enabled"] == assigned["vpn"] and fixture.routing()["assignments"] == assigned
    fixture.apply(assigned, custom=manual)
    assert read(work / LIVE)["routing"]["rules"] == rules
    print("PASS foreign/selective round trip retains every assignment and restores the active VPN choice")
    return assigned, manual


def verify_api(fixture, assigned, manual):
    work = fixture.work
    before = (work / LIVE).read_bytes()
    prefs = (work / STATE).read_bytes()
    for changed in (
        {**assigned, "direct": assigned["block"]},
        {**assigned, "block": ["ext:geoip_fixture.dat:not-registered"]},
    ):
        fixture.apply(changed, custom=manual, status=400)
        assert (work / LIVE).read_bytes() == before and (work / STATE).read_bytes() == prefs
    tail = work / TAIL
    saved = tail.read_bytes()
    tail.unlink()
    fixture.apply(assigned, custom=manual, status=409)
    tail.write_bytes(saved)
    duplicate = work / CONF / "98_duplicate.json"
    duplicate.write_bytes(saved)
    fixture.apply(assigned, custom=manual, status=409)
    duplicate.unlink()
    assert (work / LIVE).read_bytes() == before and (work / STATE).read_bytes() == prefs
    print("PASS invalid/duplicate assignments and missing/conflicting blackhole are rejected without writes")

    profiles = "routing-profiles-v140.cgi"
    fixture.request(profiles, {"action": "save", "name": "Foreign fixture"})
    saved = fixture.request(profiles)["profiles"][-1]
    assert saved["enabled"] == [] and saved["assignments"] == assigned
    assert fixture.routing()["activeProfile"] == saved["name"]
    altered = {**assigned, "block": []}
    fixture.request(profiles, {
        "action": "update", "id": saved["id"], "enabled": [], "custom": manual,
        "options": fixture.options, "assignments": altered,
    })
    updated = fixture.request(profiles)["profiles"][-1]
    assert updated["assignments"] == altered and updated["id"] == saved["id"]
    assert fixture.routing()["activeProfile"] != saved["name"]
    assert (work / LIVE).read_bytes() == before and (work / STATE).read_bytes() == prefs
    print("PASS profile save/update retain inactive VPN and the foreign choices without applying routes")

    # A preference-only edit can have the same normalized live routing.
    pref_only = {**assigned, "vpn": []}
    fixture.apply(pref_only, custom=manual)
    assert (work / LIVE).read_bytes() == before
    assert fixture.routing()["assignments"] == pref_only
    (work / "test-pid").write_text("101\n", encoding="utf-8")
    (work / "fail-once").touch()
    fixture.apply({**assigned, "block": []}, custom=manual, status=500)
    assert read(work / LIVE) == json.loads(before)
    assert fixture.routing()["assignments"] == pref_only
    print("PASS preference-only update persists, and failed restart restores old routes and assignments")


def verify_catalog_references(fixture):
    cgi = "routing-profiles-v140.cgi"
    existing = fixture.request(cgi)["profiles"][0]
    fixture.request(cgi, {"action": "delete", "id": existing["id"]})
    registered = fixture.catalog[0]["ref"]
    selective = {**fixture.options, "mode": "selective"}
    assigned = {"vpn": [], "direct": [], "block": [registered]}
    fixture.apply(assigned, options=selective)

    def removal_check():
        return subprocess.run(
            [str(fixture.shell), str(BACKEND / "routing-catalog-edit.sh"), "check-remove", registered],
            cwd=fixture.work, env=fixture.env, capture_output=True, timeout=15
        )

    result = removal_check()
    assert result.returncode == 4 and b"Category is assigned in routing" in result.stderr, result.stderr
    fixture.request(cgi, {"action": "save", "name": "Dormant category"})
    saved = fixture.request(cgi)["profiles"][0]
    fixture.apply({key: [] for key in assigned}, options=selective)
    result = removal_check()
    assert result.returncode == 4 and b"Category is used in saved profiles" in result.stderr, result.stderr
    fixture.request(cgi, {"action": "delete", "id": saved["id"]})
    result = removal_check()
    assert result.returncode == 0, result.stderr
    print("PASS dormant assignments and saved profile references protect catalog entries")



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--xray")
    parser.add_argument("--tools", type=Path)
    parser.add_argument("--catalog-only", action="store_true")
    args = parser.parse_args()
    sh, jq = [shutil.which(name) for name in (args.shell, args.jq)]
    xray = Path(args.xray).resolve() if args.xray else None
    if not sh or not jq or (xray and not xray.is_file()):
        parser.error("Provide working sh and jq executables, and optionally Xray.")
    for model in ("KN-1011", "NC-1012"):
        with tempfile.TemporaryDirectory(prefix="xkeen-foreign-categories-") as directory:
            stand = Fixture(Path(directory), model, (Path(sh), Path(jq), xray, args.tools))
            print(model, flush=True)
            if not args.catalog_only:
                selected, manual = verify_priorities(stand, xray)
                verify_api(stand, selected, manual)
        with tempfile.TemporaryDirectory(prefix="xkeen-foreign-catalog-") as directory:
            stand = Fixture(Path(directory), model, (Path(sh), Path(jq), xray, args.tools))
            verify_catalog_references(stand)


if __name__ == "__main__":
    main()
