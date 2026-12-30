"""Verify offline removal of manager code and preservation of the live XKeen setup."""
import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile

from manager_install_test import AD_REFS, LOYAL_REF, Stand, snapshot
from routing_foreign_categories_test import BACKEND, CONF, LIVE, MANAGER, ROOT, TAIL, WEB, read, script, write, write_assets


def uninstall(stand, error=None, status=0):
    proc = subprocess.run([stand.shell, ROOT / "uninstall.sh"], cwd=stand.work, env=stand.env,
                          capture_output=True, encoding="utf-8", timeout=100)
    assert proc.returncode == status, (proc.stdout, proc.stderr)
    if error is not None:
        assert error in proc.stderr, proc.stderr
    assert not (stand.work / "xkeen-was-called").exists()
    return proc.stdout


def validate_live_xray(stand):
    proc = subprocess.run(
        [stand.shell, "./opt/sbin/xray", "run", "-test", "-confdir", "./opt/etc/xray/configs"],
        cwd=stand.work, env={**stand.env, "XRAY_LOCATION_ASSET": "./opt/etc/xray/dat"},
        capture_output=True, encoding="utf-8", timeout=30,
    )
    assert proc.returncode == 0, (proc.stdout, proc.stderr)


def seed(stand, model):
    work = stand.work
    files = []
    for line in (ROOT / "install.manifest").read_text().splitlines():
        mode, name = line.split()
        rel = Path("opt") / name
        dest = work / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / rel, dest)
        dest.chmod(int(mode, 8))
        if rel != TAIL:
            files.append(dest)
    (work / WEB / "index.html").write_bytes(b"locally modified manager page\n")
    shutil.copyfile(stand.template, work / MANAGER / "routing-original.json")
    shutil.copyfile(stand.template, work / BACKEND / "routing-original.json")
    shutil.copyfile(stand.fixture / "routing-profiles.json", work / MANAGER / "routing-profiles.json")
    # Include only V2Fly here to exercise additive catalog migration on reinstall.
    catalog = stand.catalog + [{"ref": ref, "kind": "domain", "name": ref.split(":")[-1], "description": ""}
                               for ref in sorted(AD_REFS)]
    write_assets(work, read(stand.template), catalog)
    write(work / BACKEND / "routing-catalog.json", catalog)
    write(work / MANAGER / "meta.json", {"profiles": {"local": {"title": "Original title"}}, "order": ["local"]})
    write(work / MANAGER / "results.json", {"local": {"check": "pending"}})
    write(work / MANAGER / "traffic.json", {"profiles": {"local": {}}})
    write(work / BACKEND / "routing-assignments.json", {})
    (work / MANAGER / "autocheck.enabled").touch()
    (work / MANAGER / "private-list.txt").write_bytes(b"full:example.test\n")
    (work / WEB / "operator-note.txt").write_bytes(b"local note\n")
    cron = work / "opt/var/spool/cron/crontabs/root"
    cron.parent.mkdir(parents=True, exist_ok=True)
    cron.write_bytes(b"# administrator's jobs\n")

    # Exercise dependency both in 05_routing.json and in an additional YAML fragment.
    block = {"outboundTag": "xkm-category-block", "domain": ["full:blocked.example"]}
    if model == "KN-1011":
        live = read(work / LIVE)
        live["routing"]["rules"].insert(0, block)
        write(work / LIVE, live)
    else:
        (work / CONF / "90_local.yaml").write_text(
            "routing:\n  rules:\n    - outboundTag: xkm-category-block\n"
            "      domain: ['full:blocked.example']\n", encoding="utf-8",
        )
    return snapshot(files)


def verify(stand, model):
    work = stand.work
    program = seed(stand, model)
    kept = snapshot(path for path in stand.opt.rglob("*") if path.is_file() and path not in program)
    validate_live_xray(stand)
    lock_dir = stand.opt / "var/run"
    lock_dir.mkdir(parents=True)
    busy = subprocess.run(
        [stand.shell, "-c", 'exec 8>>./opt/var/run/xkeen-manager-probe.flock; flock -n 8 || exit 1; "$@" 8>&-',
         "probe-lock", stand.shell, ROOT / "uninstall.sh"],
        cwd=work, env=stand.env, capture_output=True, encoding="utf-8", timeout=20,
    )
    assert busy.returncode == 1 and "Another manager operation is running" in busy.stderr, busy.stderr
    assert snapshot(program) == program and snapshot(kept) == kept

    real_mv = shutil.which("mv", path=stand.env["PATH"])
    assert real_mv
    mv = stand.opt / "bin/mv"
    script(mv,
           'case "$2" in */xkeen-manager/index.html)\n'
           '    if [ ! -e simulated-failure ]; then touch simulated-failure; exit 1; fi ;;\n'
           'esac\n'
           f'exec {shlex.quote(Path(real_mv).as_posix())} "$@"')
    uninstall(stand, error="Failed to remove manager file", status=1)
    assert (work / "simulated-failure").exists()
    assert snapshot(program) == program and snapshot(kept) == kept
    backups = stand.opt / "var/backups"
    assert not list(backups.glob("xkm-uninstall.*"))

    script(mv,
           'case "$2" in\n'
           '    */xkeen-manager/index.html|*/var/backups/xkm-uninstall.*/etc/xkeen-manager/autocheck.sh) exit 1 ;;\n'
           'esac\n'
           f'exec {shlex.quote(Path(real_mv).as_posix())} "$@"')
    uninstall(stand, error="Rollback incomplete", status=2)
    incomplete, = backups.glob("xkm-uninstall.*")
    archived = incomplete / MANAGER.relative_to("opt") / "autocheck.sh"
    original = work / MANAGER / "autocheck.sh"
    assert not original.exists() and archived.read_bytes() == program[original]
    archived.rename(original)
    incomplete.rename(backups / "recovered-test-backup")
    assert snapshot(program) == program and snapshot(kept) == kept
    mv.unlink()

    uninstall(stand)
    assert not any(path.exists() for path in program)
    assert snapshot(kept) == kept
    backup, = backups.glob("xkm-uninstall.*")
    for path, contents in program.items():
        assert (backup / path.relative_to(stand.opt)).read_bytes() == contents
    if os.name != "nt":
        assert backup.stat().st_mode & 0o777 == 0o700
    validate_live_xray(stand)
    assert "No manager program files found" in uninstall(stand)
    assert list(backups.glob("xkm-uninstall.*")) == [backup]

    # Reinstall over the retained state, including the still-active blackhole.
    stand.xkeen = snapshot(path for path in (work / "opt/etc/xray").rglob("*") if path.is_file())
    stand.run("update")
    stand.assert_package()
    assert stand.cgi("routing-profiles-v140.cgi") == read(stand.fixture / "routing-profiles.json")
    catalog = work / BACKEND / "routing-catalog.json"
    original = json.loads(kept.pop(catalog))
    updated = read(catalog)
    assert updated[:len(original)] == original
    refs = [item["ref"] for item in updated]
    assert len(refs) == len(set(refs)) and LOYAL_REF not in refs and AD_REFS <= set(refs)
    assert snapshot(kept) == kept
    stand.run("update")
    assert read(catalog) == updated and snapshot(kept) == kept
    print(f"PASS {model}: probe lock, rollback, preserved data and blackhole, idempotency, reinstall", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", type=Path, default=Path(shutil.which("sh") or "sh"))
    parser.add_argument("--jq", type=Path, default=Path(shutil.which("jq") or "jq"))
    parser.add_argument("--xray", type=Path, required=True)
    parser.add_argument("--tools", type=Path, action="append", default=[])
    models = ("KN-1011", "NC-1012")
    parser.add_argument("--model", choices=models)
    args = parser.parse_args()
    for model in (args.model,) if args.model else models:
        with tempfile.TemporaryDirectory(prefix="xkm-uninstall-") as work:
            verify(Stand(Path(work), model, args), model)


if __name__ == "__main__":
    main()
