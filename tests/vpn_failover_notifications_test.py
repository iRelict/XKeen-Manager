"""Verify notification payloads and delivery retry state without contacting providers."""

import argparse
import base64
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile

from vpn_lock_contention_test import HELPERS, ROOT, Stand, localize, shell_script


def run(stand, *args):
    result = subprocess.run([stand.shell, stand.work / HELPERS / "failover-notify.sh", *args],
                            cwd=stand.work, env=stand.env, capture_output=True, timeout=15, check=True)
    assert not result.stderr, result.stderr


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", type=Path, default=Path(shutil.which("sh") or "sh"))
    parser.add_argument("--jq", type=Path, required=True)
    parser.add_argument("--tools", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="xkm-notify-") as temp:
        root = Path(temp)
        stand = Stand(root, (args.shell, args.jq, args.tools, ROOT))
        source = localize((ROOT / HELPERS / "failover-notify.sh").read_text(encoding="utf-8"))
        shell_script(root / HELPERS / "failover-notify.sh", source.split("\n", 1)[1])
        # Windows does not expose POSIX permission bits through the file API.
        if os.name == "nt":
            shell_script(root / "bin/id", 'printf "0\n"')
            shell_script(root / "bin/ls", 'printf "%s\\n" "-rw------- 1 0 0 1 Jan 1 00:00 $*"')
            shell_script(root / "bin/base64", 'exec ' + shlex.quote(Path(sys.executable).as_posix()) +
                         ' -c \'import base64,sys; base64.encode(sys.stdin.buffer,sys.stdout.buffer)\'')
        shell_script(root / "bin/curl", r'''
options="$*"
test "$1" = -q && test "$2" = --config || exit 90
cp "$3" capture.config || exit 90
if grep -q '^url = "https:' capture.config; then
    case "$options" in *'--proto =https'*'--data-binary'*) ;; *) exit 91 ;; esac
    printf '%s\n' telegram >> transfers.log
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --data-binary) cp "${2#@}" telegram.json ;;
            --output) if [ -f telegram-rejected ]; then printf '{"ok":false}\n' > "$2"; else printf '{"ok":true}\n' > "$2"; fi ;;
        esac
        shift
    done
else
    case "$options" in *'--proto =smtp,smtps --ssl-reqd'*'--upload-file'*) ;; *) exit 92 ;; esac
    printf '%s\n' smtp >> transfers.log
    cp capture.config smtp.config
    while [ "$#" -gt 0 ]; do
        if [ "$1" = --upload-file ]; then cp "$2" email.eml; fi
        shift
    done
fi
printf '%s\n' "$options" >> curl-args.log
''')
        config = root / HELPERS / "failover-notifications.json"
        pending = root / HELPERS / "failover-delivery.json"
        event = json.dumps({"primary": "office", "reserve": "backup", "at": 1800000000})
        settings = {
            "telegram": {"token": "000:TEST_TOKEN", "chat_id": "-100123"},
            "smtp": {"host": "smtp.example", "port": 587, "tls": "starttls", "username": "test@example.org",
                     "password": 'app"\\password', "from": "sender@example.org", "to": "receiver@example.org"},
        }
        run(stand, "enqueue", event)
        assert not pending.exists()
        config.write_text(json.dumps(settings), encoding="utf-8")
        config.chmod(0o600)
        (root / "telegram-rejected").touch()
        run(stand, "enqueue", event)
        run(stand, "drain")
        delivery = json.loads(pending.read_bytes())
        assert delivery["channels"] == {"telegram": {"attempts": 1, "status": "pending"},
                                         "smtp": {"attempts": 1, "status": "sent"}}
        telegram = json.loads((root / "telegram.json").read_bytes())
        assert telegram["chat_id"] == "-100123" and all(name in telegram["text"] for name in ("office", "backup"))
        headers, body = (root / "email.eml").read_bytes().split(b"\r\n\r\n", 1)
        assert b"To: <receiver@example.org>" in headers and b"Content-Transfer-Encoding: base64" in headers
        assert base64.b64decode(body).decode() == telegram["text"]
        mail = (root / "smtp.config").read_text()
        assert 'url = "smtp://smtp.example:587"' in mail
        assert json.loads(mail.split('user = ', 1)[1].splitlines()[0]) == 'test@example.org:app"\\password'
        assert 'TEST_TOKEN' not in (root / "curl-args.log").read_text()
        assert 'password' not in (root / "curl-args.log").read_text()
        (root / "telegram-rejected").unlink()
        run(stand, "drain")
        run(stand, "drain")
        assert (root / "transfers.log").read_text().splitlines() == ["telegram", "smtp", "telegram"]
        assert json.loads(pending.read_bytes())["channels"]["telegram"]["status"] == "sent"

        # Header injection must fail validation before curl sees the mail options.
        settings["smtp"]["to"] += "\r\nBcc: other@example.org"
        settings.pop("telegram")
        config.write_text(json.dumps(settings), encoding="utf-8")
        run(stand, "enqueue", event)
        for _ in range(4):
            run(stand, "drain")
        assert (root / "transfers.log").read_text().splitlines() == ["telegram", "smtp", "telegram"]
        assert json.loads(pending.read_bytes())["channels"]["smtp"] == {"attempts": 3, "status": "failed"}
        print("PASS Telegram and SMTP payloads, private credentials, independent retry and header validation")


if __name__ == "__main__":
    main()
