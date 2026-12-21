"""Verify VPN switch rollback using real local Xray validation and flock."""
import argparse
import os
from pathlib import Path
import shlex
import shutil
import tempfile

from routing_foreign_categories_test import CONF, LIVE, Fixture, script, write
from xray_validation_fragments_test import ACTIVE, VPN, install_commands, outbounds


LOG = Path("opt/var/log/xkeen-manager-control.log")
RESTORED = "Ошибка запуска. Предыдущая конфигурация восстановлена"
FILE_ERROR = "Не удалось восстановить предыдущую конфигурацию VPN"
SERVICE_ERROR = "Конфигурация VPN восстановлена. Не удалось восстановить состояние XKeen"
CASES = (
    "restart-error", "missing-pid", "stale-pid", "initially-stopped", "initially-absent",
    "rollback-restart-error", "rollback-file-error", "manual-edit",
)


def verify(fixture, case):
    work = fixture.work
    install_commands(fixture)
    if case == "initially-absent":
        (work / ACTIVE).unlink()
        original = None
    else:
        write(work / ACTIVE, outbounds(4041))
        (work / ACTIVE).chmod(0o640)
        original = (work / ACTIVE).read_bytes()
    write(work / VPN, outbounds(4042))
    write(work / "manual.json", outbounds(4043))
    profile = (work / VPN).read_bytes()
    routing = (work / LIVE).read_bytes()
    was_running = case not in ("initially-stopped", "initially-absent")
    if was_running:
        (work / "test-pid").write_text("101\n", encoding="utf-8")
    (work / "case").write_text(case, encoding="utf-8")
    script(work / "opt/sbin/xkeen", r'''
exec 7>./opt/var/run/xkeen-manager.flock
if flock -n 7; then
    touch lock-was-free
    exit 1
fi
active=./opt/etc/xray/configs/04_outbounds.json
scenario=$(cat case)
if [ ! -f first-action ]; then
    printf '%s\n' "$1" > first-action
    cp "$active" during-switch.json || exit 1
    case "$scenario" in
        missing-pid) rm -f test-pid; exit 0 ;;
        stale-pid) exit 0 ;;
        initially-*) printf '202\n' > test-pid; exit 1 ;;
        manual-edit) cp manual.json "$active"; exit 1 ;;
        *) rm -f test-pid; exit 1 ;;
    esac
fi
printf '%s\n' "$1" >> recovery-actions
if [ -f "$active" ]; then
    cp "$active" during-recovery.json || exit 1
fi
case "$1" in
    -restart)
        [ "$scenario" != rollback-restart-error ] || exit 1
        printf '303\n' > test-pid ;;
    -stop) rm -f test-pid ;;
    *) exit 1 ;;
esac
''')
    if case == "rollback-file-error":
        real_mv = shutil.which("mv", path=fixture.env["PATH"])
        assert real_mv
        script(work / "bin/mv", 'case "$2" in */.xkeen-manager-rollback.*) exit 1 ;; esac\n'
               f'exec {shlex.quote(Path(real_mv).as_posix())} "$@"')

    answer = fixture.request("control.cgi", {"action": "connect", "name": "fixture"}, 500)
    assert (work / "first-action").read_text().strip() == "-restart"
    assert (work / "during-switch.json").read_bytes() == profile
    assert not (work / "lock-was-free").exists()
    assert (work / LIVE).read_bytes() == routing and (work / VPN).read_bytes() == profile
    assert not list((work / "opt/tmp").iterdir())
    backups = list((work / CONF).glob(".xkeen-manager-rollback.*"))
    assert not list((work / CONF).glob(".xkeen-manager.*"))

    if case in ("rollback-file-error", "manual-edit"):
        expected = profile if case == "rollback-file-error" else (work / "manual.json").read_bytes()
        assert (work / ACTIVE).read_bytes() == expected
        assert answer["message"] == FILE_ERROR, answer
        assert len(backups) == 1 and backups[0].read_bytes() == original
        assert backups[0].name in (work / LOG).read_text(encoding="utf-8")
        assert not (work / "recovery-actions").exists()
        return

    assert not backups
    expected_active = (work / ACTIVE).read_bytes() if (work / ACTIVE).exists() else None
    assert expected_active == original, "The active outbounds file was not restored"
    assert (work / "recovery-actions").read_text().splitlines() == ["-restart" if was_running else "-stop"]
    if original is None:
        assert not (work / "during-recovery.json").exists()
    else:
        assert (work / "during-recovery.json").read_bytes() == original
        if os.name != "nt":
            assert (work / ACTIVE).stat().st_mode & 0o777 == 0o640

    if case == "rollback-restart-error":
        assert answer["message"] == SERVICE_ERROR, answer
        assert not (work / "test-pid").exists()
    else:
        assert answer["message"] == RESTORED, answer
        if was_running:
            assert (work / "test-pid").read_text().strip() == "303"
        else:
            assert not (work / "test-pid").exists()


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
        for case in CASES:
            with tempfile.TemporaryDirectory(prefix="xkm-vpn-rollback-") as directory:
                verify(Fixture(Path(directory), model, (Path(sh), Path(jq), args.xray.resolve(), args.tools)), case)
            print(f"PASS {model}: {case}", flush=True)


if __name__ == "__main__":
    main()
