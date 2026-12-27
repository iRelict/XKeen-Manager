"""Offline CGI, jq, and loopback Xray tests for manual blocking rules."""
import argparse
import json
from pathlib import Path
import shutil
import tempfile

from routing_foreign_categories_test import (
    EMPTY_CUSTOM, FORCE, LIVE, MANAGER, ORDINARY, STATE, TAIL, Fixture, read,
)
from routing_system_exceptions_test import OVERLAP, install_overlap, test_xray_routes


PROFILES = "routing-profiles-v140.cgi"
BLOCK = "xkm-category-block"
MANUAL = {
    "directDomains": ["permit.blocked.example"],
    "directIPs": ["203.0.113.42/32"],
    "blockDomains": ["blocked.example"],
    "blockIPs": ["10.42.0.0/24", "203.0.113.0/25", "::1"],
    "vpnDomains": ["vpn.blocked.example"],
    "vpnIPs": ["10.0.0.0/8", "203.0.113.0/24"],
}
ASSIGNMENTS = {"vpn": [], "direct": [OVERLAP], "block": []}


def routing_payload(custom, options):
    return {"enabled": [], "assignments": ASSIGNMENTS, "custom": custom, "options": options}


def verify(fixture, model):
    install_overlap(fixture)
    work = fixture.work
    for mode in ("foreign", "selective"):
        options = {**fixture.options, "mode": mode}
        fixture.apply(ASSIGNMENTS, options, MANUAL)
        state = fixture.routing()
        assert state["custom"] == MANUAL and state["options"] == options
        rules = read(work / LIVE)["routing"]
        tags = [rule.get("ruleTag") for rule in rules["rules"]]
        for tag in ("xkm-block-domains", "xkm-block-ips"):
            rule = rules["rules"][tags.index(tag)]
            assert set(rule["inboundTag"]) == ORDINARY and rule["outboundTag"] == BLOCK
            assert tags.index("xkm-private-guard") < tags.index("xkm-direct-ips") < tags.index(tag)
            if mode=="foreign":
                assert "xkm-vpn-domains" not in tags and tags.index(tag)<tags.index("xkm-category-direct-ip")
            else:
                assert tags.index(tag) < tags.index("xkm-vpn-domains") < tags.index("xkm-category-direct-ip")
        if fixture.xray:
            ordinary = {
                "permit.blocked.example": "direct", "vpn.blocked.example": BLOCK, "blocked.example": BLOCK,
                "10.42.0.10": "direct", "203.0.113.42": "direct", "203.0.113.50": BLOCK,
                "203.0.113.200": "direct" if mode=="foreign" else "vless-reality",
            }
            force_private = "direct" if model == "NC-1012" and mode == "foreign" else "vless-reality"
            expected = {(tag, host): outbound for tag in ORDINARY for host, outbound in ordinary.items()}
            expected.update({(tag, host): force_private if host == "10.42.0.10" else "vless-reality"
                             for tag in FORCE for host in ordinary})
            # Synthetic names never need DNS. Keep the generated rule order
            # and use AsIs in the loopback copy only.
            test_xray_routes(fixture, {**rules, "domainStrategy": "AsIs"}, expected)
        print(f"PASS {model} {mode}: local Xray priorities, block scopes and CGI readback", flush=True)

    # Saves and updates round-trip both lists without applying routing.
    fixture.request(PROFILES, {"action": "save", "name": "Manual blocks"})
    saved = fixture.request(PROFILES)["profiles"][-1]
    assert saved["custom"] == MANUAL and fixture.routing()["activeProfile"] == saved["name"]
    before = (work / LIVE).read_bytes()
    prefs = (work / STATE).read_bytes()
    db = work / MANAGER / "routing-profiles.json"
    changed = {**MANUAL, "blockDomains": ["Other.Example"], "blockIPs": ["2001:DB8::/32"]}
    update = {"action": "update", "id": saved["id"], **routing_payload(changed, options)}
    fixture.request(PROFILES, update)
    saved = fixture.request(PROFILES)["profiles"][-1]
    assert saved["custom"]["blockDomains"] == ["other.example"]
    assert saved["custom"]["blockIPs"] == ["2001:db8::/32"]
    assert (work / LIVE).read_bytes() == before and (work / STATE).read_bytes() == prefs
    db_before = db.read_bytes()
    for invalid, message in (
        ({"blockDomains": ["PERMIT.BLOCKED.example"]}, "другом пользовательском поле"),
        ({"directIPs": ["192.0.2.1"], "blockIPs": ["192.0.2.1/32"]}, "другом пользовательском поле"),
        ({"vpnIPs": ["2001:db8::1/48"], "blockIPs": ["2001:0db8:0::2/48"]}, "другом пользовательском поле"),
        ({"blockIPs": ["256.0.0.1"]}, "Некорректный"),
        ({"blockIPs": ["2001:::1"]}, "Некорректный"),
        ({"blockIPs": ["2001:db8::/129"]}, "Некорректный"),
        ({"blockDomains": ["https://blocked.example"]}, "Некорректный"),
        ({"blockIPs": None}, "Некорректный"),
    ):
        bad = {**MANUAL, **invalid}
        payload = routing_payload(bad, options)
        assert message in fixture.request("routing-v140.cgi", payload, 400)["message"]
        assert message in fixture.request(PROFILES, {**update, "custom": bad}, 400)["message"]
    assert (work / LIVE).read_bytes() == before and (work / STATE).read_bytes() == prefs and db.read_bytes() == db_before

    tail = work / TAIL
    tail_bytes = tail.read_bytes()
    tail.unlink()
    fixture.apply(ASSIGNMENTS, options, saved["custom"], status=409)
    tail.write_bytes(tail_bytes)
    assert (work / LIVE).read_bytes() == before
    fixture.apply(ASSIGNMENTS, options, saved["custom"])
    assert fixture.routing()["custom"] == saved["custom"]
    fixture.apply(ASSIGNMENTS, options, EMPTY_CUSTOM)
    assert fixture.routing()["custom"] == EMPTY_CUSTOM
    disabled = dict(MANUAL, disabled=sorted(MANUAL))
    fixture.apply(ASSIGNMENTS, options, disabled)
    assert fixture.routing()["custom"] == disabled
    assert "vpn.blocked.example" not in (work / LIVE).read_text()
    disabled["vpnDomains"] = ["changed.example"]
    fixture.apply(ASSIGNMENTS, options, disabled)
    assert fixture.routing()["custom"] == disabled
    fixture.apply(ASSIGNMENTS, options, MANUAL)
    assert fixture.routing()["custom"] == MANUAL
    print("PASS six switches, edit inactive, restore")
    print(f"PASS {model}: profile round-trip, conflict and format rejection, blackhole dependency, legacy profile", flush=True)


def verify_large(fixture):
    def domains(group):
        return [f"{group}{i:03d}." + ".".join([letter * 57 for letter in "abcd"]) + ".example"
                for i in range(200)]

    custom = {**EMPTY_CUSTOM, "vpnDomains": domains("vpn"), "directDomains": domains("dir"),
              "blockDomains": domains("blk")}
    assert len(json.dumps(custom)) > 131072
    fixture.apply(ASSIGNMENTS, custom=custom)
    assert fixture.routing()["custom"] == custom
    fixture.request(PROFILES, {"action": "save", "name": "Large routing profile"})
    assert fixture.request(PROFILES)["profiles"][-1]["custom"] == custom
    assert fixture.routing()["activeProfile"] == "Large routing profile"
    paused = dict(custom, disabled=["blockDomains","directDomains","vpnDomains"])
    fixture.apply(ASSIGNMENTS, custom=paused)
    assert fixture.routing()["custom"] == paused
    fixture.request(PROFILES, {"action":"save", "name":"Paused"})
    assert fixture.request(PROFILES)["profiles"][-1]["custom"] == paused
    fixture.apply(ASSIGNMENTS, custom=custom)
    assert fixture.routing()["custom"] == custom
    print("PASS more than 128 KiB of valid domains apply, read back and save", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--xray", type=Path)
    parser.add_argument("--tools", type=Path)
    args = parser.parse_args()
    sh, jq = [shutil.which(name) for name in (args.shell, args.jq)]
    xray = args.xray.resolve() if args.xray else None
    if not sh or not jq or (xray is not None and not xray.is_file()):
        parser.error("Provide working sh and jq executables, and optionally Xray.")
    tools = Path(sh), Path(jq), xray, args.tools
    for model in ("KN-1011", "NC-1012"):
        with tempfile.TemporaryDirectory(prefix="xkeen-manual-block-") as directory:
            stand = Fixture(Path(directory), model, tools)
            verify(stand, model)
            if model == "KN-1011":
                verify_large(stand)


if __name__ == "__main__":
    main()
