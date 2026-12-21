"""Offline upgrade and rollback checks using v1.4.0 filters and synthetic router data."""
import argparse
import json
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile

from routing_foreign_categories_test import (
    BACKEND, CONF, EMPTY_CUSTOM, LIVE, MANAGER, ROOT, STATE, Fixture, read, script, write,
)


CGI = "routing-v140.cgi"
DB = MANAGER / "routing-profiles.json"
PREVIOUS = BACKEND / "routing-previous.json"
SELECTIVE = "selective"
FOREIGN = "foreign"


def legacy_foreign(fixture, repository):
    """Build the foreign snapshot using the tagged v1.4.0 jq pipeline."""
    folder = fixture.work / "legacy"
    folder.mkdir()
    raw = read(fixture.work / LIVE)
    profile = read(fixture.work / DB)["profiles"][0]
    options = {**profile["options"], "mode": FOREIGN}
    for name in ("routing-catalog", "routing-build", "routing-custom", "routing-options"):
        path = folder / (name + ".jq")
        path.write_bytes(subprocess.check_output(
            ["git", "show", f"v1.4.0:{BACKEND.as_posix()}/{path.name}"], cwd=repository
        ))

    def jq(value, args):
        command = [str(fixture.jq), "-ce", *args]
        return json.loads(subprocess.check_output(command, input=json.dumps(value).encode(), timeout=10))

    base = jq(fixture.base, ["--argjson", "catalog", json.dumps(fixture.catalog),
                           "-f", str(folder / "routing-catalog.jq")])
    selected = jq(base, ["--argjson", "enabled", "[]", "-f", str(folder / "routing-build.jq")])
    asn = next((rule["ip"] for rule in raw["routing"]["rules"] if rule.get("ruleTag") == "custom-asn-vpn"), [])
    selected = jq(selected, ["--argjson", "asn", json.dumps(asn),
                            '(.routing.rules[] | select(.ruleTag == "custom-asn-vpn") | .ip) = $asn'])
    custom = jq(selected, ["--argjson", "custom", json.dumps(profile["custom"]),
                          "-f", str(folder / "routing-custom.jq")])
    write(fixture.work / LIVE, jq(custom, ["--argjson", "options", json.dumps(options),
                                          "-f", str(folder / "routing-options.jq")]))
    return options, profile


def unchanged(work, before):
    for path, data in before.items():
        current = (work / path).read_bytes() if (work / path).exists() else None
        assert current == data, path


def captured(work):
    return {path: (work / path).read_bytes() if (work / path).exists() else None
            for path in (LIVE, DB, STATE, PREVIOUS, CONF / "04_outbounds.json")}


def check_migration(fixture, repository):
    work = fixture.work
    before = captured(work)
    doc = read(work / DB)
    profile = doc["profiles"][0]

    for mode in (SELECTIVE, FOREIGN):
        if mode == FOREIGN:
            legacy_foreign(fixture, repository)
            before = captured(work)
        state = fixture.routing()
        assert state["options"]["mode"] == mode and state["custom"] == profile["custom"]
        assert fixture.request("routing-profiles-v140.cgi") == doc
        assert not state["assignmentsSaved"]
        if mode == SELECTIVE:
            assert sorted(state["assignments"]["vpn"]) == sorted(profile["enabled"])
            assert state["activeProfile"] == profile["name"]
        else:
            assert state["enabled"] == [] and state["assignments"]["vpn"] == []
        # An old client resends only the keys it knew. Reading/applying the
        # unchanged settings must not rewrite JSON or create a state file.
        reply = fixture.request(CGI, {**profile, "enabled": state["enabled"], "options": state["options"]})
        assert reply["message"] == "Нет изменений", reply
        unchanged(work, before)

    migrated = {"vpn": profile["enabled"], "direct": [], "block": []}
    fixture.apply(migrated, custom=profile["custom"])
    assert sorted(fixture.routing()["assignments"]["vpn"]) == sorted(profile["enabled"])
    assert fixture.routing()["assignmentsSaved"] and (work / DB).read_bytes() == before[DB]
    print("PASS tagged selective/foreign configuration, legacy profiles, and explicit migration", flush=True)


def check_validation(fixture, _repository):
    work = fixture.work
    script(work / "bin/xray",
           '[ "$1" = run ] || exit 1\n'
           'case "$2" in -test|-dump) ;; *) exit 1 ;; esac\n'
           f'exec {shlex.quote(fixture.xray.as_posix())} "$@"')
    # A realistic candidate change, with no sidecar or previously staged data.
    before = captured(work)
    candidate = {**EMPTY_CUSTOM, "directDomains": ["upgrade.example"]}
    assignments = {"vpn": fixture.enabled, "direct": [], "block": []}
    options = {**fixture.options, "mode": SELECTIVE}
    jsonc = work / CONF / "08_extra.jsonc"
    jsonc.write_text('// Fixture\n{"outbounds":[{"protocol":"invalid-migration-test","tag":"extra"}]}\n',
                     encoding="utf-8")
    fixture.apply(assignments, options, candidate, status=500)
    unchanged(work, before)
    log = (work / "opt/var/log/xkeen-manager-routing-api.log").read_text(encoding="utf-8")
    assert "08_extra.jsonc" in log and "invalid-migration-test" in log, log

    jsonc.write_text('// Fixture\n{"log":{"loglevel":"warning"}}\n', encoding="utf-8")
    yaml = work / CONF / "09_extra.yaml"
    yaml.write_text("outbounds:\n  - protocol: blackhole\n    tag: xkm-category-block\n", encoding="utf-8")
    answer = fixture.apply(assignments, options, {**candidate, "blockDomains": ["blocked.example"]}, status=409)
    assert "blackhole" in answer["message"], answer
    unchanged(work, before)
    yaml.unlink()
    yaml.write_text("log:\n  loglevel: warning\n", encoding="utf-8")
    toml = work / CONF / "10_extra.toml"
    toml.write_text('[log]\nloglevel = "warning"\n', encoding="utf-8")

    original = (work / "bin/xray").read_bytes()
    script(work / "bin/xray",
           f'{shlex.quote(fixture.xray.as_posix())} "$@" || exit $?\n'
           """printf '%s\\n' '{"log":{"loglevel":"error"}}' > opt/etc/xray/configs/11_added.jsonc""")
    fixture.apply(assignments, options, candidate, status=409)
    unchanged(work, before)
    (work / CONF / "11_added.jsonc").unlink()
    (work / "bin/xray").write_bytes(original)
    fixture.apply(assignments, options, candidate)
    assert fixture.routing()["custom"] == candidate
    assert (work / DB).read_bytes() == before[DB]
    print("PASS real Xray validation covers JSONC/YAML/TOML and rejects a replaced fragment set", flush=True)


def check_rollback(fixture, repository):
    work = fixture.work
    # Run the simulated stats API rather than Windows' unrelated timeout command.
    script(work / "bin/timeout", '[ "$1" = 5 ] || exit 1\nshift\nexec "$@"')
    options, profile = legacy_foreign(fixture, repository)
    assignments = {"vpn": profile["enabled"], "direct": [], "block": []}
    first = {**profile["custom"], "directDomains": ["upgrade.example"]}
    changed = {**first, "directDomains": ["changed.example"]}

    def reject(expected_custom):
        before = captured(work)
        before.pop(PREVIOUS)
        (work / "test-pid").write_text("101\n", encoding="utf-8")
        (work / "fail-once").touch()
        fixture.apply(assignments, options, changed, status=500)
        unchanged(work, before)
        log = (work / "opt/var/log/xkeen-manager-routing-api.log").read_text(encoding="utf-8")
        assert "Rollback OK" in log, log
        assert fixture.routing()["custom"] == expected_custom
        assert fixture.routing()["assignmentsSaved"] == (before[STATE] is not None)
        assert (work / "test-pid").read_text().strip() == "102"

    reject(profile["custom"])
    (work / "test-pid").unlink()
    fixture.apply(assignments, options, first)
    state = read(work / STATE)
    state["retained-fixture-key"] = {"vpn": [], "direct": [], "block": []}
    write(work / STATE, state)
    reject(first)

    before = captured(work)
    before.pop(PREVIOUS)
    mv = subprocess.check_output([str(fixture.shell), "-c", "command -v mv"],
                                 cwd=work, env=fixture.env, text=True).strip()
    script(work / "bin/mv",
           'for arg do target=$arg; done\n'
           'case "$target" in */05_routing.json) exit 1 ;; esac\n'
           f'exec {shlex.quote(mv)} "$@"')
    fixture.apply(assignments, options, changed, status=500)
    unchanged(work, before)
    assert fixture.routing()["custom"] == first
    print("PASS failed restart and failed publication restore exact prior state or its absence", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--tools", type=Path)
    parser.add_argument("--xray", required=True, type=Path)
    parser.add_argument("--repository", type=Path, default=ROOT)
    parser.add_argument("--case", choices=("migration", "validation", "rollback"))
    args = parser.parse_args()
    sh, jq = [shutil.which(cmd) for cmd in (args.shell, args.jq)]
    if not sh or not jq or not args.xray.is_file():
        parser.error("Provide working sh, jq and Xray executables.")
    cases = {"migration": check_migration, "validation": check_validation, "rollback": check_rollback}
    for model in ("KN-1011", "NC-1012"):
        for name in ([args.case] if args.case else cases):
            print(model, name, flush=True)
            with tempfile.TemporaryDirectory(prefix=f"xkeen-{name}-") as folder:
                fixture = Fixture(Path(folder), model, (Path(sh), Path(jq), args.xray.resolve(), args.tools))
                cases[name](fixture, args.repository)


if __name__ == "__main__":
    main()
