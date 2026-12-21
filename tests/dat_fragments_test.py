"""Verify offline DAT removal, update and restore with mixed Xray fragments."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile

from dat_remove_test import ASSETS, CGI, CONF, ROOT, V140, WEB, Fixture, install_removal, read, write
from routing_foreign_categories_test import script, write_assets


UPDATE = "dat-update-v140.cgi"
NAME = "geosite_xkm_fixture.dat"
REF = f"ext:{NAME}:fixture"
FORMATS = {
    "jsonc": ('// Local fixture\n' + json.dumps({"routing": {"rules": [
        {"type": "field", "outboundTag": "direct", "domain": [REF]},
    ]}}), '{"routing":'),
    "yaml": (f"routing:\n  rules:\n    - type: field\n      outboundTag: direct\n      domain: ['{REF}']\n", "routing: ["),
    "yml": (f"routing: {{rules: [{{type: field, outboundTag: direct, domain: ['{REF}']}}]}}\n", "routing: ["),
    "toml": (f'[[routing.rules]]\ntype = "field"\noutboundTag = "direct"\ndomain = ["{REF}"]\n', "[[routing.rules"),
}


def setup(fixture):
    install_removal(fixture)
    work = fixture.work
    for path in (WEB / UPDATE, *(V140 / name for name in (
        "dat-update.sh", "dat-update-check.sh", "dat-update-commit.sh", "dat-update-restore.sh",
        "dat-update-validate.sh", "dat-validate.sh", "dat-categories.awk", "dat-type.awk",
    ))):
        source = (ROOT / path).read_text(encoding="utf-8").replace("/opt/", "./opt/")
        lines = source.splitlines(keepends=True)
        if path.suffix in (".cgi", ".sh"):
            lines = [line for line in lines if not line.startswith("export PATH=")]
            lines.insert(1, 'export PATH="$PWD/bin:$PATH"\n')
        target = work / path
        target.write_text("".join(lines), encoding="utf-8", newline="\n")
        target.chmod(0o755)
    script(work / "bin/xray", 'case "$1 $2" in "run -test"|"run -dump") ;; *) exit 1 ;; esac\n'
           f'exec {shlex.quote(fixture.xray.as_posix())} "$@"')
    script(work / V140 / "dat-repository-install.sh",
           '[ "$1 $2" = "fetch local-fixture" ] || exit 1\n'
           'touch download-called\n'
           'if [ -f late-fragment ]; then cp late-fragment ./opt/etc/xray/configs/.99_late.yaml || exit 1; fi\n'
           'cp update-candidate.dat "$3" || exit 1\n'
           'digest=$(sha256sum "$3") || exit 1\n'
           'jq -nc --arg sha "${digest%% *}" \'{sha256:$sha}\'')
    script(work / "opt/sbin/xkeen", 'touch xkeen-called\nexit 1')
    dest = work / ASSETS / NAME
    write_assets(work, {"routing": {"rules": []}}, [{"ref": REF}, {"ref": f"ext:{NAME}:extra"}])
    dest.rename(work / "update-candidate.dat")
    write_assets(work, {"routing": {"rules": []}}, [{"ref": REF}])
    return dest.read_bytes()


def verify(fixture, model):
    work = fixture.work
    initial = setup(fixture)
    dest = work / ASSETS / NAME
    meta = work / V140 / "source-metadata" / (NAME + ".json")
    backups = work / V140 / "source-backups" / NAME
    download = work / "download-called"
    initial_sha = sha256(initial).hexdigest()
    candidate = (work / "update-candidate.dat").read_bytes()
    candidate_sha = sha256(candidate).hexdigest()
    for extension, (content, broken) in FORMATS.items():
        dest.write_bytes(initial)
        metadata = {"file": NAME, "kind": "domain", "source": "repository", "repositoryId": "local-fixture",
                    "installedAt": 1, "size": len(initial), "categoryCount": 1, "sha256": initial_sha}
        write(meta, metadata)
        old_version = backups / f"version.fixture.{extension}"
        old_version.mkdir(parents=True)
        (old_version / "database.dat").write_bytes(initial)
        shutil.copyfile(meta, old_version / "metadata.json")
        name = f".90_fixture.{extension}" if extension in ("yml", "toml") else f"90_fixture.{extension}"
        fragment = work / CONF / name
        request = {"file": NAME}
        actions = ({"action": "update"}, {"action": "restore", "version": old_version.name})

        def verify_unchanged():
            assert dest.read_bytes() == initial and read(meta) == metadata
            assert set(backups.iterdir()) == versions
            assert not download.exists()

        versions = set(backups.iterdir())
        fragment.write_text(content, encoding="utf-8", newline="\n")
        valid = subprocess.run([str(fixture.shell), "-c",
                                'XRAY_LOCATION_ASSET=./opt/etc/xray/dat ./bin/xray run -test -confdir ./opt/etc/xray/configs'],
                               cwd=work, env=fixture.env, capture_output=True, timeout=20)
        assert valid.returncode == 0, (valid.stdout, valid.stderr)
        reply = fixture.request(CGI, request, 409)
        assert "действующей конфигурации" in reply["message"]
        for action in actions:
            reply = fixture.request(UPDATE, {**request, **action}, 409)
            assert "действующей конфигурации Xray" in reply["message"]
        verify_unchanged()

        fragment.write_text(broken, encoding="utf-8", newline="\n")
        fixture.request(CGI, request, 500)
        for action in actions:
            fixture.request(UPDATE, {**request, **action}, 409)
        verify_unchanged()

        # A comment containing the filename is not a dependency.
        if extension == "jsonc":
            harmless = '// ' + REF + '\n{"log":{"loglevel":"warning"}}\n'
        elif extension == "toml":
            harmless = '# ' + REF + '\n[log]\nloglevel = "warning"\n'
        else:
            harmless = '# ' + REF + '\nlog: {loglevel: warning}\n'
        fragment.write_text(harmless, encoding="utf-8", newline="\n")

        if extension == "jsonc":
            # A fragment can appear while a network fetch is in progress.
            late = work / "late-fragment"
            late.write_text(FORMATS["yaml"][0], encoding="utf-8", newline="\n")
            fixture.request(UPDATE, {**request, **actions[0]}, 409)
            assert download.exists()
            download.unlink()
            verify_unchanged()
            late.unlink()
            (work / CONF / ".99_late.yaml").unlink()

        updated = fixture.request(UPDATE, {**request, **actions[0]})
        assert updated["status"] == "updated" and updated["sha256"] == candidate_sha
        assert dest.read_bytes() == candidate and read(meta)["sha256"] == candidate_sha
        backup = backups / updated["backup"]
        assert (backup / "database.dat").read_bytes() == initial and read(backup / "metadata.json") == metadata
        download.unlink()

        restored = fixture.request(UPDATE, {**request, "action": "restore", "version": backup.name})
        assert restored["status"] == "restored" and restored["restoredFrom"] == backup.name
        assert dest.read_bytes() == initial and read(meta)["sha256"] == initial_sha
        fixture.request(CGI, request)
        assert not dest.exists() and not meta.exists()
        assert (backup / "database.dat").read_bytes() == initial
        assert fragment.read_text(encoding="utf-8") == harmless
        assert not (work / "xkeen-called").exists()
        fragment.unlink()
        print(f"PASS {model} {extension}: guarded removal, update, restore, and working unreferenced operations",
              flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--xray", required=True, type=Path)
    parser.add_argument("--tools", type=Path)
    models = ("KN-1011", "NC-1012")
    parser.add_argument("--model", choices=models)
    args = parser.parse_args()
    sh, jq = [shutil.which(cmd) for cmd in (args.shell, args.jq)]
    if not sh or not jq or not args.xray.is_file():
        parser.error("Provide working sh, jq and Xray executables.")
    for model in (args.model,) if args.model else models:
        with tempfile.TemporaryDirectory(prefix="xkm-dat-fragments-") as directory:
            verify(Fixture(Path(directory), model, (Path(sh), Path(jq), args.xray.resolve(), args.tools)), model)


if __name__ == "__main__":
    main()
