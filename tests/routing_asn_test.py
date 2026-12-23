"""Exercise the local CGI transaction and Xray with synthetic RIPEstat responses."""
import argparse
from copy import deepcopy
from pathlib import Path
import tempfile

from routing_foreign_categories_test import Fixture, LIVE, WEB, read, script


def verify(fixture):
    cgi = "routing-v140.cgi"
    script(fixture.work / "bin/curl", """case "$*" in
    *"resource=13335&"*) prefix=192.0.2.0/25 ;;
    *"resource=15169&"*) prefix=198.51.100.0/25 ;;
    *"resource=32934&"*) prefix=2001:db8:5::/48 ;;
    *) exit 22 ;;
esac
case "$prefix" in *:*) family=v6 ;; *) family=v4 ;; esac
printf '{"status":"ok","data":{"prefixes":{"%s":{"originating":["%s"]}}}}\n' "$family" "$prefix"
""")
    fixture.request(cgi, {"action":"lookup_asn", "number":"13335"}, 400)
    fixture.request(cgi, {"action":"lookup_asn", "number":7}, 502)
    entries = []
    for number, action in [(13335, "vpn"), (15169, "direct"), (32934, "block")]:
        result = fixture.request(cgi, {"action":"lookup_asn", "number":number})
        assert result["number"] == number and not result["enabled"]
        entries.append({**result, "enabled":True, "action":action})
    options = dict(fixture.routing()["options"])
    assignments = fixture.routing()["assignments"]
    before = read(fixture.work / LIVE)
    old_rules = before["routing"]["rules"]
    options["asn"] = {"enabled":False, "entries":entries}
    fixture.apply(assignments, options=options)
    assert read(fixture.work / LIVE) == before
    assert fixture.routing()["options"]["asn"] == options["asn"]

    options["asn"]["enabled"] = True
    for mode in ("selective", "foreign", "selective"):
        options["mode"] = mode
        fixture.apply(assignments, options=options)
        rules = read(fixture.work / LIVE)["routing"]["rules"]
        actual = {rule["ruleTag"]:rule for rule in rules if rule.get("ruleTag", "").startswith("xkm-asn-")}
        assert {k:v["outboundTag"] for k,v in actual.items()} == {
            "xkm-asn-13335":"vless-reality", "xkm-asn-15169":"direct", "xkm-asn-32934":"xkm-category-block"
        }
        assert all(set(r["inboundTag"]) == {"redirect","tproxy"} for r in actual.values())
        assert [r for r in rules if r.get("ruleTag") == "custom-asn-vpn"] == [
            r for r in old_rules if r.get("ruleTag") == "custom-asn-vpn"
        ]
        assert fixture.routing()["options"]["asn"] == options["asn"]
    fixture.request("routing-profiles-v140.cgi", {"action":"save", "name":"ASN local"})
    saved = next(p for p in fixture.request("routing-profiles-v140.cgi")["profiles"] if p["name"] == "ASN local")
    assert saved["options"]["asn"] == options["asn"]
    assert fixture.routing()["activeProfile"] == "ASN local", (saved, fixture.routing()["activeProfile"], fixture.routing()["options"])

    invalid = deepcopy(options)
    invalid["asn"]["entries"][0]["prefixes"] = ["0.0.0.0/0"]
    fixture.apply(assignments, options=invalid, status=400)

    options["asn"]["entries"][1]["enabled"] = False
    options["asn"]["entries"].pop(2)
    fixture.apply(assignments, options=options)
    assert fixture.routing()["options"]["asn"] == options["asn"]
    assert sum(r.get("ruleTag", "").startswith("xkm-asn-") for r in
               read(fixture.work / LIVE)["routing"]["rules"]) == 1

    if any(rule.get("ruleTag") == "custom-asn-vpn" for rule in old_rules):
        options["asnEnabled"] = True
        for action, outbound in (("block", "xkm-category-block"), ("direct", "direct")):
            options["asn"]["legacyAction"] = action
            fixture.apply(assignments, options=options)
            legacy = next(rule for rule in read(fixture.work / LIVE)["routing"]["rules"]
                          if rule.get("ruleTag") == "custom-asn-vpn")
            assert legacy["outboundTag"] == outbound
            assert fixture.routing()["options"]["asn"]["legacyAction"] == action
        options["asnEnabled"] = False
        fixture.apply(assignments, options=options)
        assert not fixture.routing()["options"]["asnEnabled"]
        assert fixture.routing()["options"]["asn"]["legacyAction"] == "direct"

    (fixture.work / "test-pid").write_text("101\n")
    (fixture.work / "fail-once").touch()
    before = read(fixture.work / LIVE)
    previous = fixture.routing()["options"]["asn"]
    options["asn"] = {"enabled":False, "entries":[]}
    fixture.apply(assignments, options=options, status=500)
    assert read(fixture.work / LIVE) == before
    assert fixture.routing()["options"]["asn"] == previous


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("shell", "jq", "xray", "tools"):
        parser.add_argument("--" + key, required=True, type=Path)
    args = parser.parse_args()
    for model in ("KN-1011", "NC-1012"):
        with tempfile.TemporaryDirectory(prefix="xkeen-asn-") as directory:
            verify(Fixture(Path(directory), model, (args.shell, args.jq, args.xray, args.tools)))
        print("PASS", model, "lookup, three actions, Xray, profile, deletion and rollback", flush=True)
