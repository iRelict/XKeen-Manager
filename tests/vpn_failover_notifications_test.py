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

from vpn_lock_contention_test import HELPERS, ROOT, WEB, Stand, localize, shell_script


def run(stand, *args):
    result = subprocess.run([stand.shell, stand.work / HELPERS / "failover-notify.sh", *args],
                            cwd=stand.work, env=stand.env, capture_output=True, timeout=15, check=True)
    assert not result.stderr, result.stderr


def check_settings(stand, config, settings):
    endpoint = WEB / "failover-notifications.cgi"
    script = localize((ROOT / endpoint).read_text(encoding="utf-8"))
    script = script.replace("/sys/class/net/", "./interfaces/")
    shell_script(stand.work / endpoint, script.split("\n", 1)[1])

    def api(payload=None, *, status=200, **overrides):
        body = json.dumps(payload).encode() if payload is not None else b""
        env = dict(stand.env, REMOTE_USER="admin", HTTP_X_XKEEN_MANAGER="1",
                   HTTP_HOST="router.test", XKM_ALLOWED_HOST="router.test", HTTPS="on",
                   REQUEST_METHOD="GET" if payload is None else "POST", CONTENT_LENGTH=str(len(body)))
        env.update(overrides)
        result = subprocess.run([stand.shell, endpoint], cwd=stand.work, env=env, input=body,
                                capture_output=True, timeout=8, check=True)
        assert not result.stderr, result.stderr
        assert result.stdout.startswith(f"Status: {status} ".encode()), result.stdout
        assert b"TEST_TOKEN" not in result.stdout and b"app" + b'\\"' not in result.stdout
        return json.loads(result.stdout.split(b"\r\n\r\n", 1)[1])

    assert not api(HTTPS="off")["writable"]
    assert api(XKM_HTTPS_CONFIRM="11adff")["httpsConfirm"] == "11adff"
    assert "httpsConfirm" not in api(XKM_HTTPS_CONFIRM="11adff", HTTPS="off")
    assert "httpsConfirm" not in api(XKM_HTTPS_CONFIRM="not-a-code")
    api({"channel": "telegram", "enabled": False}, status=403, HTTPS="off")
    api(status=403, REMOTE_USER="")
    api(status=403, HTTP_X_XKEEN_MANAGER="")
    api(status=403, HTTP_HOST="other.test")
    assert not config.exists()
    assert api({"action":"probe", "channel":"smtp", "interface":""}, status=400)["code"] == "notification_probe_save"
    assert not api()["telegram"]["enabled"]
    updates = stand.work / "updates.json"
    lookup = {"channel":"telegram", "action":"lookup", "token":""}
    typed = {**lookup, "token":settings["telegram"]["token"]}
    api(typed, status=403, HTTPS="off")
    api({**typed, "channel":"smtp"}, status=400)
    api({**typed, "token":"111:invalid/url"}, status=400)
    updates.write_text('{"ok":true,"result":[]}', encoding="utf-8")
    assert api(typed) == {"chats":[]}
    assert not config.exists()
    for channel, values in settings.items():
        response = api({"channel": channel, "enabled": True, **values})
        assert response[channel]["enabled"] and response[channel]["hasSecret"]
    # The closed card must never receive the account/host fields from the form.
    flags = {"telegram": {"enabled": True}, "smtp": {"enabled": True}}
    assert api(QUERY_STRING="summary") == flags
    assert api()["utcOffsetMinutes"] == 0
    unchanged = config.read_bytes()
    for bad in (-735, 855, 1, 180.5, "180", False, None, {}, []):
        api({"utcOffsetMinutes":bad}, status=400)
    api({"utcOffsetMinutes":180}, HTTPS="off", status=403)
    api({"utcOffsetMinutes":180, "smtp":{}}, status=400)
    assert config.read_bytes() == unchanged
    assert api({"routerName":"Дом", "utcOffsetMinutes":180})["utcOffsetMinutes"] == 180
    assert api({"routerName":"Home"})["utcOffsetMinutes"] == 180
    assert api({"utcOffsetMinutes":0})["routerName"] == "Home"
    assert json.loads(config.read_bytes()) == {**json.loads(unchanged), "routerName":"Home", "utcOffsetMinutes":0}
    print("PASS shared time zone, validation, access controls and preservation of both channels")
    api(QUERY_STRING="summary", REMOTE_USER="", status=403)
    api(QUERY_STRING="summary", HTTP_HOST="outside.invalid", status=403)
    if os.name != "nt":
        assert config.stat().st_mode & 0o777 == 0o600

    legacy = {key: dict(value) for key, value in settings.items()}
    config.write_text(json.dumps(legacy), encoding="utf-8")
    assert api()["smtp"]["enabled"]
    assert api(QUERY_STRING="summary") == flags
    original = config.read_bytes()
    def message(number, kind="private"):
        return {"message":{"text":"fixture only","chat":{"id":number,"type":kind,"first_name":"Demo"}}}

    updates.write_text(json.dumps({"ok":True,"result":[message(100),message(100),message(-42,"group"),
        message(200),{"callback_query":{}}]}), encoding="utf-8")
    expected = {"chats":[{"id":"100","name":"Demo"},{"id":"200","name":"Demo"}]}
    assert api(lookup) == api(lookup) == expected
    for code, error, status in [(401,"token",400),(409,"conflict",409),(429,"error",502)]:
        updates.write_text(json.dumps({"ok":False,"error_code":code}), encoding="utf-8")
        assert api(lookup,status=status) == {"code":"notification_lookup_" + error}
    assert config.read_bytes() == original and not (stand.work / "transfers.log").exists()
    print("PASS Telegram chat lookup without saving, sending, confirming updates or exposing secrets")

    api({"channel": "smtp", "enabled": True, **settings["smtp"], "to": "a@b\nBcc: h@x"}, status=400)
    assert config.read_bytes() == original
    response = api({"channel": "telegram", "enabled": False})
    assert not response["telegram"]["enabled"] and response["smtp"]["enabled"]
    response = api({"channel": "telegram", "enabled": True, "chat_id": "-100456", "token": ""})
    assert response["telegram"]["chat_id"] == "-100456"
    stored = json.loads(config.read_bytes())
    assert stored["telegram"]["token"] == settings["telegram"]["token"] and stored["smtp"] == settings["smtp"]
    shell_script(stand.work / "bin/ip", r"""
case "$*" in
    "-o -4 addr show up scope global") printf '%s\n' '10: cdc_br0 inet 192.0.2.3/24' '11: nwg1 inet 198.51.100.1/32' '12: wan.2 inet 203.0.113.8/24' ;;
    "-4 route show table all") printf '%s\n' 'default via 192.0.2.1 dev cdc_br0' 'default dev nwg1 table 4096' 'default dev wan.2 linkdown' ;;
esac
""")
    shell_script(stand.work / "bin/timeout", 'shift; exec "$@"')
    shell_script(stand.work / "bin/ndmc", """cat <<'EOF'
Interface, name = "CdcEthernet0"
               id: CdcEthernet0
      description: Mobile uplink
             link: up
        connected: yes
            state: up
          address: 192.0.2.3
           global: yes
                    id: Nested
           description: Ignore nested label
Interface, name = "Wireguard1"
               id: Wireguard1
      description: Backup VPN
             link: up
        connected: yes
            state: up
          address: 198.51.100.1
           global: yes
Interface, name = "ISP"
               id: GigabitEthernet1
      description: Local LAN
          address: 203.0.113.8
           global: no
EOF""")
    result = api()
    assert result["interfaces"] == ["cdc_br0", "nwg1", "wan.2"]
    assert result["interfaceInfo"]["cdc_br0"] == {"active":True, "title":"Mobile uplink"}, result["interfaceInfo"]
    assert result["interfaceInfo"]["nwg1"] == {"active":True, "title":"Backup VPN"}
    assert not result["interfaceInfo"]["wan.2"]["active"]
    shell_script(stand.work / "bin/ndmc", "exit 1")
    assert api()["interfaceInfo"]["nwg1"] == {"active":True,"title":""}
    print("PASS SMTP uplinks, policy routes, kernel-only fallback and Keenetic names")
    smtp = {"channel":"smtp", "enabled":True, **settings["smtp"], "password":""}
    for invalid in ("unknown0", "../wan", "wan.2\nuser", "lo", 9):
        api({**smtp, "interface":invalid}, status=400)
    assert api({**smtp, "interface":"wan.2"})["smtp"]["interface"] == "wan.2"
    assert api(smtp)["smtp"]["interface"] == "wan.2"
    assert api({"channel":"smtp", "enabled":False})["smtp"]["interface"] == "wan.2"
    assert api({**smtp, "interface":""})["smtp"]["interface"] == ""
    assert json.loads(config.read_bytes())["smtp"] == {**settings["smtp"], "enabled":True}
    config.unlink()
    assert api({"routerName":"Дом"})["routerName"]=="Дом"
    info=api(QUERY_STRING="summary")
    assert set(info)=={"telegram","smtp","routerName"} and info["routerName"]=="Дом"
    api({"routerName":"bad\\n".replace("\\n","\n")},status=400)
    assert api({"routerName":""})["routerName"]==""
    print("PASS notification settings, HTTPS enforcement, channel isolation and credential redaction")
    return api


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
        for name in ("lo", "cdc_br0", "wan.2", "nwg1"):
            (root / "interfaces" / name).mkdir(parents=True)
        source = source.replace("/sys/class/net/", "./interfaces/")
        shell_script(root / HELPERS / "failover-notify.sh", source.split("\n", 1)[1])
        # Windows does not expose POSIX permission bits through the file API.
        if os.name == "nt":
            shell_script(root / "bin/id", 'printf "0\n"')
            shell_script(root / "bin/ls", 'printf "%s\\n" "-rw------- 1 0 0 1 Jan 1 00:00 $*"')
            shell_script(root / "bin/base64", 'exec ' + shlex.quote(Path(sys.executable).as_posix()) +
                         ' -c \'import base64,sys; base64.encode(sys.stdin.buffer,sys.stdout.buffer)\'')
        shell_script(root / "bin/curl", r'''
options="$*"
if [ "$2" = --noproxy ]; then
    printf '%s\n' "$options" >> probes.log
    case "$options" in *'--ssl-reqd '*'--request NOOP '*'--write-out %{response_code} '*) ;; *) exit 92 ;; esac
    case "$options" in
        *'--interface if!cdc_br0 '*) printf 250 ;;
        *'--interface if!nwg1 '*) exit 28 ;;
        *'--interface if!wan.2 '*) exit 60 ;;
        *) printf 550 ;;
    esac
    exit 0
fi
if [ "$3" = - ]; then
    test "$1 $2" = "-q --config" || exit 93
    case "$options" in *TEST_TOKEN*|*offset*|*allowed_updates*) exit 94 ;; esac
    test "$(cat)" = 'url = "https://api.telegram.org/bot000:TEST_TOKEN/getUpdates"' || exit 95
    cat updates.json
    exit 0
fi
test "$1" = -q && test "$2" = --config || exit 90
cp "$3" capture.config || exit 90
if grep -q '^url = "https:' capture.config; then
    case "$options" in *'--proto =https'*'--data-binary'*) ;; *) exit 91 ;; esac
    if [ -f telegram-error ]; then exit "$(cat telegram-error)"; fi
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
        api = check_settings(stand, config, settings)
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
        assert "Переключение на резервный VPN" in telegram["text"]
        assert "Время: 2027-01-15 08:00:00 UTC\n" in telegram["text"]
        api({"utcOffsetMinutes":180})
        before_return = (root / "transfers.log").read_text().splitlines()
        run(stand, "enqueue", json.dumps({**json.loads(event), "direction": "return"}))
        run(stand, "drain")
        recovered = json.loads((root / "telegram.json").read_bytes())["text"]
        assert "Возврат на основной VPN" in recovered and "Устройство:" in recovered
        assert "Время: 2027-01-15 11:00:00 UTC+03:00" in recovered
        headers, body = (root / "email.eml").read_bytes().split(b"\r\n\r\n", 1)
        assert b"VPN recovery" in headers and base64.b64decode(body).decode() == recovered
        after_return = (root / "transfers.log").read_text().splitlines()
        assert after_return == before_return + ["telegram", "smtp"]

        for offset, expected in [(180, "2027-01-01 01:30:45 UTC+03:00"),
                                 (345, "2027-01-01 04:15:45 UTC+05:45"),
                                 (-210, "2026-12-31 19:00:45 UTC-03:30"),
                                 (-720, "2026-12-31 10:30:45 UTC-12:00"),
                                 (840, "2027-01-01 12:30:45 UTC+14:00")]:
            api({"utcOffsetMinutes":offset})
            run(stand, "enqueue", json.dumps({**json.loads(event), "at":1798756245}))
            run(stand, "drain")
            text = json.loads((root / "telegram.json").read_bytes())["text"]
            assert "Время: " + expected in text, text
            assert base64.b64decode((root / "email.eml").read_bytes().split(b"\r\n\r\n", 1)[1]).decode() == text
            assert json.loads(pending.read_bytes())["event"]["at"] == 1798756245
        api({"utcOffsetMinutes":-210})
        run(stand, "enqueue", json.dumps({**json.loads(event), "at":1798761600}))
        run(stand, "drain")
        assert "2026-12-31 20:30:00 UTC-03:30" in json.loads((root / "telegram.json").read_bytes())["text"]
        after_return = (root / "transfers.log").read_text().splitlines()
        print("PASS event time in Telegram and SMTP, fractional offsets and year rollover")

        config.write_text(json.dumps({"telegram": {**settings["telegram"], "enabled": False}}), encoding="utf-8")
        previous = pending.read_bytes()
        run(stand, "enqueue", event)
        assert pending.read_bytes() == previous

        # Header injection must fail validation before curl sees the mail options.
        settings["smtp"]["to"] += "\r\nBcc: other@example.org"
        settings.pop("telegram")
        config.write_text(json.dumps(settings), encoding="utf-8")
        run(stand, "enqueue", event)
        for _ in range(4):
            run(stand, "drain")
        assert (root / "transfers.log").read_text().splitlines() == after_return
        assert json.loads(pending.read_bytes())["channels"]["smtp"] == {"attempts": 3, "status": "failed"}
        print("PASS Telegram and SMTP payloads, private credentials, independent retry and header validation")

        pending_before = pending.read_bytes()
        api({"channel": "telegram", "action": "test"}, status=403, HTTPS="off")
        api({"channel": "telegram", "action": "test"}, status=403, HTTP_X_XKEEN_MANAGER="")
        api({"channel": "telegram", "action": "test", "chat_id": "changed"}, status=400)
        api({"channel": "other", "action": "test"}, status=400)
        api({"channel": "telegram", "enabled": False, "chat_id": "-900", "token": "000:TEST_TOKEN"})
        smtp = {"host": "smtp.example", "port": 587, "tls": "starttls", "username": "fixture",
                "password": "app-password", "from": "a@example.org", "to": "b@example.org"}
        api({"channel": "smtp", "enabled": False, **smtp})
        probe = {"channel":"smtp", "action":"probe", "interface":"cdc_br0"}
        api(probe,status=403,HTTPS="off")
        api({**probe,"host":"another.example"},status=400)
        api({**probe,"channel":"telegram"},status=400)
        api({**probe,"interface":"missing"},status=400)
        assert not (root / "probes.log").exists()
        before_probe = config.read_bytes(), pending.read_bytes(), (root / "transfers.log").read_bytes()
        for device, expected in [("cdc_br0","ok"), ("nwg1","timeout"), ("wan.2","tls"), ("","smtp")]:
            assert api({**probe,"interface":device}) == {"result":expected}
        assert before_probe == (config.read_bytes(), pending.read_bytes(), (root / "transfers.log").read_bytes())
        api({"channel":"smtp", "enabled":False, **smtp, "tls":"implicit", "port":465})
        assert api(probe) == {"result":"ok"}
        calls = (root / "probes.log").read_text().splitlines()
        assert len(calls) == 5 and calls[0].endswith(" smtp://smtp.example:587")
        assert "--interface" not in calls[3] and calls[4].endswith(" smtps://smtp.example:465")
        assert all(not any(x in cmd for x in ["--user","--config","--mail","--upload","password","fixture","@","--insecure"]) for cmd in calls)
        api({"channel":"smtp", "enabled":False, **smtp})
        print("PASS SMTP probe checks saved routes without credentials, messages or state changes")
        api({"utcOffsetMinutes":180})
        config_before = config.read_bytes()
        for rc, reason in ((6, "network"), (7, "network"), (28, "network"), (60, "network"), (22, "api")):
            (root / "telegram-error").write_text(str(rc))
            assert api({"channel": "telegram", "action": "test"}, status=502) == {"code": "notification_telegram_" + reason}
        (root / "telegram-error").unlink()
        assert api({"channel": "telegram", "action": "test"}) == {"code": "notification_test_sent"}
        assert (root / "transfers.log").read_text().splitlines()[-1] == "telegram"
        message = json.loads((root / "telegram.json").read_bytes())
        assert message["chat_id"] == "-900" and "Тестовое уведомление" in message["text"]
        assert "Время: " in message["text"] and "UTC+03:00" in message["text"]
        assert api({"channel": "smtp", "action": "test"}) == {"code": "notification_test_sent"}
        assert (root / "transfers.log").read_text().splitlines()[-2:] == ["telegram", "smtp"]
        assert b"Subject: XKeen Manager test notification" in (root / "email.eml").read_bytes()
        assert b"UTC+03:00" in base64.b64decode((root / "email.eml").read_bytes().split(b"\r\n\r\n", 1)[1])
        (root / "telegram-rejected").touch()
        assert api({"channel": "telegram", "action": "test"}, status=502) == {"code": "notification_test_failed"}
        assert config.read_bytes() == config_before and pending.read_bytes() == pending_before
        print("PASS independent test sends, access checks, error feedback and untouched failover queue")
        assert "--interface" not in (root / "curl-args.log").read_text()
        api({"channel":"smtp", "enabled":True, **smtp, "interface":"cdc_br0", "password":""})
        api({"channel":"smtp","action":"test"})
        assert "--interface if!cdc_br0" in (root / "curl-args.log").read_text().splitlines()[-1]
        run(stand, "enqueue", event)
        run(stand, "drain")
        assert "--interface if!cdc_br0" in (root / "curl-args.log").read_text().splitlines()[-1]
        log = (root / "transfers.log").read_bytes()
        (root / "interfaces/cdc_br0").rmdir()
        api({"channel":"smtp","action":"test"},status=502)
        assert (root / "transfers.log").read_bytes() == log
        assert api()["smtp"]["interface"] == "cdc_br0"
        print("PASS device binding in tests and automatic delivery, no fallback on missing device")

        (root / "interfaces/cdc_br0").mkdir()
        (root / "telegram-rejected").unlink()
        api({"channel": "telegram", "enabled": True, "chat_id": "-900", "token": ""})
        (root / HELPERS / "telegram-via-vpn.enabled").touch()
        active = root / "opt/etc/xray/configs/04_outbounds.json"
        shell_script(root / "bin/ln", 'cp "$2" "$3"')
        shell_script(root / "opt/sbin/xray", r"""
jq -e '.inbounds[0].listen=="127.0.0.1" and .inbounds[0].port==18082 and
       (.outbounds|length)==1' "$XRAY_LOCATION_CONFDIR/out.json" >/dev/null || exit 1
jq -r '.outbounds[0].settings.label' "$XRAY_LOCATION_CONFDIR/out.json" >> outbound.log
echo "$$" > probe.pid
exec sleep 12
""")
        shell_script(root / "bin/netstat", r"""
if [ "$1" = -lntp ] && [ -f probe.pid ]; then
    echo "tcp 0 0 127.0.0.1:18082 0.0.0.0:* LISTEN $(cat probe.pid)/xkm-probe"
fi
""")
        shell_script(root / "bin/pidof", 'echo "$PPID"')
        if os.name == "nt":
            python = shlex.quote(Path(sys.executable).as_posix())
            shell_script(root / "bin/sleep", 'exec ' + python + ' -c \'import time,sys; time.sleep(float(sys.argv[1]))\' "$1"')
            shell_script(root / "bin/sha256sum", 'exec ' + python + r""" -c '
import hashlib,sys,pathlib
def digest(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
if sys.argv[1] == "-c":
    expected, path = pathlib.Path(sys.argv[2]).read_text().strip().split("  ", 1)
    sys.exit(expected != digest(path))
print(digest(sys.argv[1]), sys.argv[1], sep="  ")
' "$@"
""")
        for label in ("primary", "reserve"):
            active.write_text(json.dumps({"outbounds": [{"tag":"direct","protocol":"freedom"},
                {"tag":"vless-reality","protocol":"vless","settings":{"label":label}}]}))
            if label == "primary":
                api({"channel":"telegram","action":"test"})
            else:
                run(stand, "enqueue", event)
                run(stand, "drain")
        assert (root / "outbound.log").read_text().splitlines() == ["primary", "reserve"]
        test, automatic, mail = (root / "curl-args.log").read_text().splitlines()[-3:]
        assert all("--proxy socks5h://127.0.0.1:18082" in line for line in (test, automatic))
        assert "--proxy" not in mail and "--interface if!cdc_br0" in mail
        before = (root / "transfers.log").read_bytes()
        active.write_text('{"outbounds":[]}')
        api({"channel":"telegram","action":"test"}, status=502)
        assert before == (root / "transfers.log").read_bytes()
        print("PASS Telegram follows active VPN, no direct fallback, separate SMTP")


if __name__ == "__main__":
    main()
