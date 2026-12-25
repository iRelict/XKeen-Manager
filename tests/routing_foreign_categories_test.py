"""Offline category assignment and ad blocking regressions. Requires POSIX sh, jq, awk, flock and coreutils.

Run python tests/routing_foreign_categories_test.py, optionally with --xray /path/to/xray
to validate the generated Xray configuration against synthetic DAT files.
No service is started and no network request is made.
"""
import argparse
from copy import deepcopy
from ipaddress import ip_address, ip_network
from hashlib import sha256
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
            networks = {
                "private": ["10.0.0.0/8"],
                "ru": ["203.0.113.0/24"],
            }.get(code, ["198.51.100.128/25", "10.42.0.0/24"])
            cidrs = [ip_network(value) for value in networks]
            entry = b"".join(pb_bytes(2, pb_bytes(1, network.network_address.packed) +
                                      bytes([16, network.prefixlen])) for network in cidrs)
        if name.startswith("geosite_"):
            entry = pb_bytes(2, entry)
        data = pb_bytes(1, code.upper().encode()) + entry
        assets.setdefault(name, bytearray()).extend(pb_bytes(1, data))
    for name, data in assets.items():
        (work / ASSETS / name).write_bytes(data)


class Fixture:
    def __init__(self, work, model, tools):
        self.work = work
        self.shell, self.jq, xray, commands = tools
        self.xray = xray
        jq = self.jq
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
        for file in (BACKEND / "routing-assignment-state.sh", BACKEND / "xray-config-snapshot.sh",
                     BACKEND.parent / "jsonc-strip.awk", TAIL):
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
                   REMOTE_USER="admin", HTTP_HOST="xkeen-test.lan:8091", XKM_ALLOWED_HOST="xkeen-test.lan:8091", HTTP_X_XKEEN_MANAGER="1")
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
    selective_rules = read(work / LIVE)["routing"]["rules"]
    assert [rule for rule in selective_rules if generated(rule)] == [block, direct]
    assert not fixture.routing()["categoryAssignmentsPending"]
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
    assigned = {"vpn": [registered], "direct": [], "block": []}
    fixture.apply(assigned)

    def removal_check():
        return subprocess.run(
            [str(fixture.shell), str(BACKEND / "routing-catalog-edit.sh"), "check-remove", registered],
            cwd=fixture.work, env=fixture.env, capture_output=True, timeout=15
        )

    result = removal_check()
    assert result.returncode == 4 and b"Category is assigned in routing" in result.stderr, result.stderr
    fixture.request(cgi, {"action": "save", "name": "Dormant category"})
    saved = fixture.request(cgi)["profiles"][0]
    fixture.apply({key: [] for key in assigned})
    result = removal_check()
    assert result.returncode == 4 and b"Category is used in saved profiles" in result.stderr, result.stderr
    fixture.request(cgi, {"action": "delete", "id": saved["id"]})
    result = removal_check()
    assert result.returncode == 0, result.stderr
    print("PASS dormant assignments and saved profile references protect catalog entries")



def destination_rule(rules, inbound, address, matching_categories):
    for rule in rules:
        tags = rule.get("inboundTag", [])
        if tags and inbound not in tags:
            continue
        if rule.get("domain"):
            continue
        if "ip" in rule and not any(
            ip in matching_categories if ip.startswith("ext:") else ip_address(address) in ip_network(ip)
            for ip in rule["ip"]
        ):
            continue
        return rule
    raise AssertionError((inbound, address))


def verify_selective_priorities(fixture):
    work = fixture.work
    selective = {**fixture.options, "mode": "selective"}
    ip_refs = sorted({
        ref for rule in fixture.base["routing"]["rules"]
        if rule["outboundTag"] == "vless-reality"
        for ref in rule.get("ip", []) if ref.startswith("ext:")
    } | {entry["ref"] for entry in fixture.catalog if entry["kind"] == "ip"})
    assert len(ip_refs) >= 2
    vpn_ref, other_ref = ip_refs[:2]
    domain = next(ref for ref in fixture.enabled if "geosite_" in ref)
    known_matches = set(ip_refs)
    selected = {"vpn": sorted([domain, vpn_ref]), "direct": [], "block": []}
    fixture.apply(selected, options=selective)
    before = read(work / LIVE)["routing"]["rules"]
    assert destination_rule(before, "redirect", "198.51.100.200", known_matches)["outboundTag"] == "vless-reality"

    direct = {**selected, "direct": [other_ref]}
    fixture.apply(direct, options=selective)
    direct_rules = read(work / LIVE)["routing"]["rules"]
    assert destination_rule(direct_rules, "redirect", "198.51.100.200", known_matches).get(
        "ruleTag") == "xkm-category-direct-ip"
    assert [rule for rule in direct_rules if not rule.get("ruleTag", "").startswith(CATEGORY_PREFIX)] == before
    assert sorted(fixture.routing()["enabled"]) == selected["vpn"]

    blocked = {"vpn": [domain], "direct": [vpn_ref], "block": [other_ref]}
    fixture.apply(blocked, options=selective)
    blocked_rules = read(work / LIVE)["routing"]["rules"]
    for inbound in ORDINARY:
        assert destination_rule(blocked_rules, inbound, "198.51.100.200", known_matches)[
            "outboundTag"] == "xkm-category-block"
        assert destination_rule(blocked_rules, inbound, "10.42.0.1", known_matches | {PRIVATE})[
            "outboundTag"] == "direct"
    for inbound in FORCE:
        for destination, categories in (("198.51.100.200", known_matches),
                                        ("10.42.0.1", known_matches | {PRIVATE})):
            assert destination_rule(blocked_rules, inbound, destination, categories) == \
                destination_rule(before, inbound, destination, categories)
    if selective["asnEnabled"]:
        tags = [rule.get("ruleTag") for rule in blocked_rules]
        assert tags.index("xkm-category-block-ip") < tags.index("xkm-category-direct-ip") < \
            tags.index("custom-asn-vpn")
    print("PASS selective direct beats matching VPN, block beats direct, and force-proxy/private are preserved")

    # Model the previous release: preferences were saved in the sidecar,
    # but a selective 05_routing.json carried only the VPN assignments.
    fixture.apply(selected, options=selective)
    snapshot = read(work / LIVE)
    normalized = (json.dumps(snapshot, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
    write(work / STATE, {sha256(normalized).hexdigest(): direct})
    pending = fixture.routing()
    assert pending["categoryAssignmentsPending"] and pending["assignments"] == direct
    assert read(work / LIVE) == snapshot
    fixture.apply(direct, options=selective)
    current = fixture.routing()
    assert sorted(current["enabled"]) == selected["vpn"] and not current["categoryAssignmentsPending"]
    assert destination_rule(read(work / LIVE)["routing"]["rules"], "redirect",
                            "198.51.100.200", known_matches).get("ruleTag") == "xkm-category-direct-ip"
    print("PASS pre-upgrade selective preferences stay inactive until explicit apply")

    # An existing selective VPN rule before ru is a valid anchor only if
    # private and the user rules are already ahead of it.
    def insert_with_vpn_at(index):
        reordered = deepcopy(before)
        vpn = next(rule for rule in reordered if vpn_ref in rule.get("ip", []))
        reordered.remove(vpn)
        reordered.insert(index, vpn)
        result = subprocess.run(
            [str(fixture.jq), "-ce", "--argjson", "known", json.dumps({"domain": [domain], "ip": ip_refs}),
             "--argjson", "assignments", json.dumps(direct), "--argjson", "options", json.dumps(selective),
             "-L", str(ROOT / BACKEND), "-f", str(ROOT / BACKEND / "routing-category-rules.jq")],
            input=json.dumps({"routing": {"rules": reordered}}), capture_output=True, text=True, timeout=10,
        )
        return result, reordered

    private_index = next(i for i, rule in enumerate(before) if rule.get("ip") == [PRIVATE])
    safe, reordered = insert_with_vpn_at(private_index + 1)
    assert safe.returncode == 0, safe.stderr
    rules = json.loads(safe.stdout)["routing"]["rules"]
    assert [rule for rule in rules if not rule.get("ruleTag", "").startswith(CATEGORY_PREFIX)] == reordered
    assert destination_rule(rules, "redirect", "198.51.100.200", known_matches).get(
        "ruleTag") == "xkm-category-direct-ip"
    unsafe, _ = insert_with_vpn_at(private_index)
    assert unsafe.returncode != 0 and "Unexpected category routing priorities" in unsafe.stderr
    print("PASS early VPN is handled only when insertion can preserve private priority")



def verify_ad_block(fixture):
    work = fixture.work
    ads = "ext:geosite_ads_fixture.dat:category-ads-all"
    additional_ads = [f"ext:geosite_ads_fixture.dat:{code}" for code in
                      ("category-ads", "category-ads-and-telemetry", "category-ads-ir")]
    lookalike = "ext:geosite_ads_fixture.dat:category-ads-extra"
    ip_ads = "ext:geoip_ads_fixture.dat:category-ads"
    catalog = fixture.catalog + [
        {"ref": ads, "kind": "domain", "name": "Ads and trackers"},
        {"ref": lookalike, "kind": "domain", "name": "Other domains"},
        {"ref": ip_ads, "kind": "ip", "name": "Other networks"},
        *({"ref": ref, "kind": "domain", "name": ref.split(":")[-1]} for ref in additional_ads),
    ]
    write(work / BACKEND / "routing-catalog.json", catalog)
    write_assets(work, fixture.base, catalog)
    cgi = "routing-profiles-v140.cgi"
    tag = "xkm-category-ads-domain"
    vpn_ref = next(ref for ref in fixture.enabled if "geosite_" in ref)
    plain = {"vpn": [vpn_ref], "direct": [lookalike], "block": [ip_ads]}
    opted_in = {**plain, "ads": [ads]}
    custom = {**EMPTY_CUSTOM, "directDomains": ["exception.example"]}
    initial = fixture.routing()
    all_ads = sorted([ads, *additional_ads])
    assert initial["adCategories"] == all_ads and "ads" not in initial["assignments"]

    for mode in ("foreign", "selective"):
        options = {**fixture.options, "mode": mode}
        fixture.apply(plain, options, custom)
        before = read(work / LIVE)["routing"]["rules"]
        fixture.apply(opted_in, options, custom)
        rules = read(work / LIVE)["routing"]["rules"]
        index = next(i for i, rule in enumerate(rules) if rule.get("ruleTag") == tag)
        priority = [rule.get("ruleTag") for rule in rules[:index]]
        assert rules[index] == {
            "type": "field", "ruleTag": tag, "inboundTag": sorted(ORDINARY),
            "outboundTag": "xkm-category-block", "domain": [ads],
        }
        assert "xkm-direct-domains" in priority and "xkm-category-direct-domain" in priority
        assert priority.index("xkm-category-block-ip") < priority.index("xkm-category-direct-domain")
        assert any(rule.get("ip") == [PRIVATE] for rule in rules[:index])
        assert any(rule.get("ip") == [RU] for rule in rules[index + 1:])
        assert rules[:index] + rules[index + 1:] == before
        state = fixture.routing()
        assert state["assignments"] == opted_in and not state["categoryAssignmentsPending"]
        assert state["enabled"] == (plain["vpn"] if mode == "selective" else [])
    print("PASS ad block uses blackhole after explicit exceptions and private, with force-proxy unchanged")

    manual_vpn = {**opted_in, "vpn": sorted([vpn_ref, ads])}
    fixture.apply(manual_vpn, options, custom)
    state = fixture.routing()
    assert state["assignments"] == manual_vpn and not state["categoryAssignmentsPending"]
    assert tag not in [rule["tag"] for rule in state["rules"]]
    assert set(state["enabled"]) == set(manual_vpn["vpn"])

    fixture.request(cgi, {"action": "save", "name": "Ad blocking fixture"})
    saved = fixture.request(cgi)["profiles"][-1]
    assert saved["assignments"] == manual_vpn and fixture.routing()["activeProfile"] == saved["name"]
    before = (work / LIVE).read_bytes()
    prefs = (work / STATE).read_bytes()
    fixture.request(cgi, {
        "action": "update", "id": saved["id"], "enabled": plain["vpn"], "custom": custom,
        "options": options, "assignments": opted_in,
    })
    updated = fixture.request(cgi)["profiles"][-1]
    assert updated["assignments"] == opted_in
    assert (work / LIVE).read_bytes() == before and (work / STATE).read_bytes() == prefs
    fixture.apply(updated["assignments"], options, custom)
    assert tag in [rule["tag"] for rule in fixture.routing()["rules"]]
    print("PASS an explicit VPN choice takes priority, profile update is passive, and its application restores ads")

    fixture.apply({**plain, "ads": all_ads}, options, custom)
    rules = read(work / LIVE)["routing"]["rules"]
    assert next(rule for rule in rules if rule.get("ruleTag") == tag)["domain"] == all_ads
    fixture.apply({**plain, "ads": []}, options, custom)
    state = fixture.routing()
    assert "ads" not in state["assignments"] and tag not in [rule["tag"] for rule in state["rules"]]

    before = (work / LIVE).read_bytes()
    prefs = (work / STATE).read_bytes()
    for invalid in ([lookalike], [ip_ads], [ads, ads], False):
        fixture.apply({**plain, "ads": invalid}, options, custom, status=400)
    if fixture.xray:
        # Keep the DAT installed but remove the category from its contents.
        write_assets(work, fixture.base, [entry for entry in catalog if entry["ref"] != ads])
        fixture.apply(opted_in, options, custom, status=500)
        log = (work / "opt/var/log/xkeen-manager-routing-api.log").read_text(encoding="utf-8")
        assert "category-ads-all" in log.lower(), log
    assert (work / LIVE).read_bytes() == before and (work / STATE).read_bytes() == prefs

    result = subprocess.run(
        [str(fixture.shell), str(BACKEND / "routing-catalog-edit.sh"), "check-remove", ads],
        cwd=work, env=fixture.env, capture_output=True, timeout=15,
    )
    assert result.returncode == 4 and b"Category is used in saved profiles" in result.stderr, result.stderr
    print("PASS off, unsupported ad lists, and profile references")


def verify_factory_switch(stand):
    work = stand.work
    sample = read(ROOT / BACKEND / "first-run.json")
    catalog = [
        {"ref": "ext:geosite_refilter.dat:refilter", "kind": "domain", "name": "refilter"},
        {"ref": "ext:geoip_refilter.dat:refilter", "kind": "ip", "name": "refilter"},
    ]
    ads = ["ext:geosite_v2fly.dat:" + key for key in
           ("category-ads","category-ads-all","category-ads-and-telemetry","category-ads-ir")]
    catalog.extend({"ref": ref, "kind": "domain", "name": ref.split(":")[-1]} for ref in ads)
    write_assets(work, sample, catalog)
    write(work / BACKEND / "routing-catalog.json", catalog)
    for old in (True, False):
        base = deepcopy(sample)
        rules = base["routing"]["rules"]
        assert rules[1]["ip"] == [PRIVATE]
        if old:
            # Reproduce the exact original pre-release template.
            rules.insert(3, rules.pop(1))
        for path in (work / BACKEND / "routing-original.json", work / MANAGER / "routing-original.json"):
            write(path, base)
        current = deepcopy(sample)
        current["routing"]["rules"] = [deepcopy(sample["routing"]["rules"][n]) for n in (0,1,4,5)]
        current["routing"]["rules"][-1]["outboundTag"] = "vless-reality"
        write(work / LIVE, current)
        for file in (STATE, MANAGER / "routing-profiles.json"):
            (work / file).unlink(missing_ok=True)
        for blocked in (True, False):
            for mode in ("selective", "foreign"):
                chosen = {"vpn":[row["ref"] for row in catalog[:2]] if mode=="selective" else [],
                          "direct":[], "block":[], "ads":ads if blocked else []}
                stand.apply(chosen, options={"mode":mode,"asnEnabled":False})
                live = read(work / LIVE)["routing"]["rules"]
                assert live[0]==current["routing"]["rules"][0]
                assert live[1]["ip"]==["ext:geoip_v2fly.dat:private"]
                assert live[-1]["outboundTag"]==("direct" if mode=="selective" else "vless-reality")
                for row in catalog[:2]:
                    assert any(row["ref"] in rule.get(row["kind"],[]) for rule in live)==(mode=="selective")
                assert any(rule.get("ruleTag")=="xkm-category-ads-domain" for rule in live)==blocked
                assert stand.routing()["options"]["mode"]==mode
        assert read(work / BACKEND / "routing-original.json")==base
    # Running Xray without the optional statistics listener on fresh Entware.
    (work / "test-pid").write_text("101\n", encoding="utf-8")
    script(work / MANAGER / "traffic.sh", 'echo XKM_STATS_UNREACHABLE >&2; exit 75')
    script(work / "opt/sbin/xray", 'echo "failed to dial 127.0.0.1:10085" >&2; exit 1')
    payload = dict(vpn=[row["ref"] for row in catalog[:2]],direct=[],block=[],ads=ads)
    answer = stand.apply(payload, options={"mode":"selective","asnEnabled":False})
    assert "10085" in answer["message"] and stand.routing()["options"]["mode"]=="selective"
    assert (work / "test-pid").read_text().strip()=="102"
    # A missing replacement process, another collector error or newly broken API
    # must still prevent a successful reply.
    before = (work / LIVE).read_bytes()
    target = {"mode":"foreign","asnEnabled":False}
    script(work / MANAGER / "traffic.sh", 'exit 1')
    stand.apply(dict(payload,vpn=[]),options=target,status=500)
    assert (work / LIVE).read_bytes()==before
    script(work / MANAGER / "traffic.sh", ':')
    script(work / "opt/sbin/xkeen", 'echo 103 > test-pid')
    stand.apply(dict(payload,vpn=[]),options=target,status=500)
    assert (work / LIVE).read_bytes()==before
    # No changes if the restart script returns success but does not replace Xray.
    script(work / MANAGER / "traffic.sh", 'echo XKM_STATS_UNREACHABLE >&2; exit 75')
    script(work / "opt/sbin/xkeen", ':')
    stand.apply(dict(payload,vpn=[]),options=target,status=500)
    assert (work / LIVE).read_bytes()==before
    print("PASS offline stats permit a validated restart, other traffic and restart errors still abort")
    # Leave unrelated operator rules in place for the normal priority checks.
    custom = deepcopy(base)
    original_rules = custom["routing"]["rules"]
    original_rules.insert(3, original_rules.pop(1))
    original_rules[0]["ruleTag"]="operator"
    write(work / BACKEND / "routing-original.json", custom)
    result = subprocess.run([str(stand.shell), "-c", 'bin/jq --argjson catalog "$(cat "$1")" -f "$2" "$3"',
        "sh", BACKEND/"routing-catalog.json",BACKEND/"routing-catalog.jq",BACKEND/"routing-original.json"],
        env=stand.env, cwd=work, capture_output=True, check=True, timeout=20)
    assert json.loads(result.stdout)["routing"]["rules"][3]["ip"] == [PRIVATE]
    print("PASS old and new first-run templates: foreign/selective with Re:filter and ads on/off")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--xray")
    parser.add_argument("--tools", type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--catalog-only", action="store_true")
    modes.add_argument("--selective-only", action="store_true")
    modes.add_argument("--ads-only", action="store_true")
    args = parser.parse_args()
    sh, jq = [shutil.which(name) for name in (args.shell, args.jq)]
    xray = Path(args.xray).resolve() if args.xray else None
    if not sh or not jq or (xray and not xray.is_file()):
        parser.error("Provide working sh and jq executables, and optionally Xray.")
    for model in ("KN-1011", "NC-1012"):
        print(model, flush=True)
        checks = ("selective", "foreign", "catalog", "ads", "wizard")
        if args.catalog_only:
            checks = ("catalog",)
        elif args.selective_only:
            checks = ("selective",)
        elif args.ads_only:
            checks = ("ads",)
        for check in checks:
            with tempfile.TemporaryDirectory(prefix="xkeen-category-" + check + "-") as directory:
                stand = Fixture(Path(directory), model, (Path(sh), Path(jq), xray, args.tools))
                if check == "wizard":
                    verify_factory_switch(stand)
                elif check == "foreign":
                    selected, manual = verify_priorities(stand, xray)
                    verify_api(stand, selected, manual)
                elif check == "selective":
                    verify_selective_priorities(stand)
                elif check == "catalog":
                    verify_catalog_references(stand)
                else:
                    verify_ad_block(stand)


if __name__ == "__main__":
    main()
