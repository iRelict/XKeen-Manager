"""Offline test for install.sh auto and the first-run HTTPS endpoint.
Real jq and Xray -test. No VPN server, router or HTTP request is used.
"""
import json
import subprocess
import tempfile
import sys
import shlex
from pathlib import Path

from auto_install_test import Stand, fixture, run, READY, LIVE, WEB, snapshot, script, MANAGER


def post(s, request, status, **changes):
    body = json.dumps(request).encode()
    env = dict(s.env, HTTPS="on", REQUEST_METHOD="POST", CONTENT_LENGTH=str(len(body)))
    env.update(HTTP_X_XKEEN_MANAGER="1")
    env.update(changes)
    # Keep packaged .cgi unchanged. Resolve its Entware paths in this stand.
    source = (s.work / WEB / "first-run.cgi").read_text(encoding="utf-8")
    helper = s.work / MANAGER / "v140/backend/first-apply.sh"
    source = source.replace('. "$B/first-apply.sh"', helper.read_text(encoding="utf-8"))
    source = source.replace("/opt/", "$PWD/opt/")
    source = "\n".join('export PATH="$PWD/opt/bin:$PATH"' if "export PATH=" in line else line
                       for line in source.splitlines())
    script(s.work / "first.sh", source)
    result = subprocess.run([s.shell, "first.sh"], input=body, cwd=s.work, env=env,
                            capture_output=True, timeout=60)
    log = (result.stdout + result.stderr).decode("utf-8", "replace")
    if env["REQUEST_METHOD"] == "GET" and status == 200:
        assert result.returncode == 0 and "Cache-Control: no-store" in log
        if env.get("QUERY_STRING")=="profiles":
            assert "vpn.invalid" not in log and "12345678-1234" not in log
            return json.loads(result.stdout.split(b"\r\n\r\n",1)[1])
        assert ('id="wizard"' in log) == (s.work / MANAGER / "first-run.pending").exists()
        return
    assert result.returncode == 0 and log.startswith("Status: " + str(status)), log[-580:]
    assert "12345678-1234" not in log and "vpn.invalid" not in log
    reply = json.loads(result.stdout.split(b"\r\n\r\n", 1)[1])
    assert reply["ok"] == (status == 200), reply
    print(status, reply["message"])
    return reply["message"]


def test(work, args, cli=False, reuse=False):
    s = Stand(work, 'NC-1012', args)
    fixture(s)
    panel_curl = (s.opt / "bin/curl").read_bytes()
    from routing_foreign_categories_test import write_assets
    defaults = {"ext:geosite_refilter.dat:refilter", "ext:geoip_refilter.dat:refilter"}
    write_assets(work, {"routing":{"rules":[]}}, [{"ref": ref} for ref in defaults])
    (s.opt / 'etc/xray/04_outbounds_local.bak').unlink()
    out = work / LIVE.parent / "04_outbounds.json"
    route = work / LIVE
    for p, url in [(out, "https://zxc-rv.github.io/XKeen-UI/Outbound_Generator/"),
                   (route, "https://xray-routing-generator.netlify.app")]:
        p.write_bytes(("{\n// Создайте файл по ссылке " + url + "\n}").encode())
    policy = out.parent / '06_policy.json'
    stats = out.parent / '98_xkm-stats.json'
    if not cli and not reuse:
        policy.write_bytes(b'{"policy":{"levels":{"0":{"handshake":7}}}}')
        script(s.opt/'bin/netstat', ':')
        # Exercise both -dump and -test on the first-run configuration.
        script(s.opt / 'sbin/xray', f'exec {shlex.quote(args.xray.as_posix())} "$@"')
    s.xkeen = snapshot(p for p in (s.opt / "etc/xray").rglob("*") if p.is_file())
    original = route.read_bytes()
    route.write_bytes(b'{"routing":{"rules":[]}}')
    s.xkeen[route] = route.read_bytes()
    run(s, "auto", answers=READY, success=False)
    assert not (work / MANAGER / "first-run.pending").exists()
    route.write_bytes(original)
    s.xkeen[route] = original
    # Detect only factory generator hints, even when both files are JSONC.
    route.write_bytes(original.replace(b"https://", b"https://custom.invalid/"))
    s.xkeen[route] = route.read_bytes()
    run(s, "auto", answers=READY, success=False)
    assert not (work / MANAGER / "first-run.pending").exists()
    route.write_bytes(original)
    s.xkeen[route] = original
    existing = s.opt / "etc/xray/04_outbounds_saved-test.bak"
    if reuse:
        existing.write_bytes(json.dumps({"outbounds":[{"protocol":"freedom","tag":"direct"},
            dict(tag="vless-reality", protocol="vless",settings=dict(address="vpn.invalid",port=443,
                 id="12345678-1234-4234-8234-0123456789ab",encryption="none"),
                 streamSettings=dict(network="raw",security="tls",tlsSettings=dict(serverName="vpn.invalid")))]}).encode())
        original_profile = existing.read_bytes()
        s.xkeen[existing] = original_profile
    log = run(s, "auto", answers=READY)
    manager = work / MANAGER
    pending = manager / "first-run.pending"
    assert pending.exists() and "VPN" in log
    sources = json.loads((manager/"v140/backend/routing-catalog.json").read_bytes())
    assert {r["ref"] for r in sources if r["name"]=="refilter"} == defaults
    assert (work / WEB / "index.html").read_bytes()==(work / WEB / "first-run.html").read_bytes()
    assert (work / WEB / "panel-ready.html").read_bytes() != (work / WEB / "index.html").read_bytes()
    assert "первого VPN" in run(s, "auto", answers="1\n")
    assert 'Удалить XKeen Manager' in run(s, "auto", answers='2\n\n')
    assert pending.exists()
    assert snapshot(s.xkeen) == s.xkeen
    print("PASS fresh install: original configs intact, partial setup and repeated install rejected")
    script(s.opt / 'bin/pidof', 'cat "$PWD/current-pid"')
    script(s.opt / 'sbin/xkeen', '''echo "$1" >> calls
case "$1" in
 -start|-restart) if [ -e start-error ]; then rm start-error; exit 1; fi
    wc -l < calls > current-pid;;
 -stop) : > current-pid;;
 *) exit 99;;
esac''')
    # Only mock the isolated SOCKS process and external HTTPS test.
    script(s.opt / 'bin/python', 'exec ' + shlex.quote(Path(sys.executable).as_posix()) + ' "$@"')
    script(s.opt / 'bin/ln', '''case "$1" in
  -s) printf '#!/bin/sh\\nexec python -c "import time;time.sleep(5)"\\n' > "$3"; chmod 755 "$3";;
  *) python -c 'import os,sys;os.link(*sys.argv[1:])' "$1" "$2";;
esac''')
    script(s.opt / 'bin/curl', '''case "$*" in *--socks5-hostname*) :;; *) exit 2;; esac
if [ -e offline ]; then exit 7; fi
echo '204 0.225' ''')
    (work / "current-pid").write_text("15179\n")
    profile = s.opt / "etc/xray/04_outbounds_VPN-1.bak"
    vpn = dict(protocol="vless",tag="vless-reality",
               settings=dict(address="vpn.invalid",port=443,
                             id="12345678-1234-4234-8234-0123456789ab",encryption="none"),
               streamSettings=dict(network="raw",security="tls",tlsSettings=dict(serverName="vpn.invalid")))
    body = dict(name="VPN-1",mode="selective",config=dict(outbounds=[
        dict(protocol="freedom",tag="direct"),vpn]))
    post(s, {}, 200, REQUEST_METHOD="GET")
    assert post(s,{},200,REQUEST_METHOD="GET",QUERY_STRING="profiles")==(["saved-test"] if reuse else [])
    post(s, body, 403, REMOTE_USER="guest")
    post(s, body, 403, HTTP_HOST="invalid.local")
    post(s, body, 403, HTTPS='off')
    post(s, body, 403, HTTP_X_XKEEN_MANAGER='')
    post(s, dict(body, name="../a"), 400)
    post(s, dict(body, mode="unknown"), 400)
    for stream, hint in ((dict(network="grpc",security="tls"),"TCP"),
                         (dict(network="raw",security="reality"),"sni"),
                         (dict(network="raw",security="reality",realitySettings=dict(serverName="test.invalid")),"pbk")):
        invalid = dict(body, config=dict(outbounds=[body["config"]["outbounds"][0],dict(vpn,streamSettings=stream)]))
        assert hint in post(s, invalid, 400)
    route.write_bytes(original+b'\n')
    post(s, body, 409)
    assert route.read_bytes() == original+b'\n'
    route.write_bytes(original)
    assert not (work / 'calls').exists()
    for flag in ('offline','start-error'):
        (work / flag).touch()
        post(s, body, 500)
        if flag == "offline":
            assert not (work / "calls").exists()
        (work / flag).unlink(missing_ok=True)
        assert pending.exists() and not profile.exists() and snapshot(s.xkeen) == s.xkeen
        assert not stats.exists()
    # Exercise both entry points on separate clean installations.
    if reuse and not cli:
        (work / "offline").touch()
        post(s,dict(saved="saved-test",mode="foreign"),500)
        (work / "offline").unlink()
        assert pending.exists() and existing.read_bytes()==original_profile and snapshot(s.xkeen)==s.xkeen
        for bad in ("../a","before_1","missing","saved-test\\n"):
            post(s,dict(saved=bad,mode="foreign"),409)
        post(s,dict(saved="saved-test",mode="foreign"),200)
        assert not profile.exists() and existing.read_bytes()==original_profile
        profile=existing
    elif not cli:
        post(s, dict(body,mode="selective"), 200)
    else:
        # Exercise the actual retry menu and terminal input on the stand.
        # stdin is a pipe in CI. Only replace terminal presence and stty.
        # Reproduce the earlier build on the user's fresh installation:
        # normal cached dashboard, pending CGI gate, no new SSH backend installed.
        ready = work / WEB / "panel-ready.html"
        ready.replace(work / WEB / "index.html")
        for leaf in ("first-apply.sh","first-vless.jq"):
            (manager/"v140/backend"/leaf).unlink()
        admin_before = snapshot([s.opt/"etc/xkm-web/users",s.opt/"etc/xkeen-manager-https/settings",
                                 s.opt/"etc/xkeen-manager-https/ca.pem",s.opt/"var/spool/cron/crontabs/root"])
        root = Path(__file__).resolve().parents[1]
        link = "vless://12345678-1234-4234-8234-0123456789ab@vpn.invalid:443?security=tls&sni=vpn.invalid&type=tcp&alpn=h2%2Chttp%2F1.1#Demo"
        package = work / 'stand-package'
        (package/'tools').mkdir(parents=True)
        for f in ('install.sh','tools/auto.sh','tools/prompts.sh','tools/first-vpn.sh','tools/https.sh',
                  'opt/etc/xkeen-manager/v140/backend/first-run.sh',
                  'opt/etc/xkeen-manager/v140/backend/stats-setup.sh',
                  'opt/etc/xkeen-manager/v140/backend/first-apply.sh',
                  'opt/etc/xkeen-manager/v140/backend/first-profile.jq',
                  'opt/etc/xkeen-manager/v140/backend/first-vless.jq'):
            target=package/f
            target.parent.mkdir(parents=True,exist_ok=True)
            data=(root/f).read_text(encoding="utf-8")
            if f in ('tools/auto.sh','tools/first-vpn.sh'):
                data=data.replace('[ -t 0 ]', 'true').replace('[ -t 1 ]', 'true').replace('[ ! -t 0 ]', 'false')
            target.write_bytes(data.encode())
        script(s.opt / 'bin/stty', 'if [ "$1" = -g ]; then echo fixture; fi')
        # Retry must only make unauthenticated HTTPS probes.
        script(s.opt/'bin/curl', """case "$*" in
    *--socks5-hostname*) echo '204 0.125'; exit 0;;
    *--config*|*--digest*|*--user*) exit 92;;
    *--cacert*https://*/xkeen-manager/profiles.cgi) touch profile-probe; printf 401;;
    *--cacert*https://*/xkeen-manager/*) printf 401;;
    *) exit 5;;
esac""")
        shcmd=[s.shell,package/"install.sh","auto"]
        result=subprocess.run(shcmd,env=s.env,cwd=work,input=("\n".join(("1","1","") if reuse else ("1","invalid","","V",link,""))).encode(),
                              capture_output=True,timeout=85)
        log=(result.stdout+result.stderr).decode("utf8","replace")
        assert "vpn.invalid" not in log and "12345678-1234" not in log and "test-pass" not in log
        assert not result.returncode and (work/"profile-probe").exists() and "?ready=" in log, log[-581:]
        assert "Пароль admin" not in log
        if reuse:
            assert "saved-test" in log and "Ссылка (ввод скрыт)" not in log
            assert not profile.exists() and existing.read_bytes()==original_profile
            profile=existing
        else:
            assert "Повторить ввод ссылки?" in log and "Ожидается одна ссылка" in log and "ввод виден" in log
        assert not list((s.opt/'tmp').glob('xkm-vless.*'))
        assert snapshot(admin_before)==admin_before
        print("PASS SSH menu, hidden input, invalid link retry, API checks and final URL")
    assert (work / WEB / "index.html").read_bytes() == (Path(__file__).resolve().parents[1]/WEB/"index.html").read_bytes()
    assert not (work / WEB / "panel-ready.html").exists()
    db = json.loads((manager/'routing-profiles.json').read_bytes())['profiles']
    initial_mode = "foreign" if cli or reuse else "selective"
    assert len(db)==1 and db[0]['options']['mode']==initial_mode
    assert db[0]['name']==('Весь зарубежный трафик через VPN' if initial_mode=="foreign" else "Выборочно")

    # Exercise the actual read endpoints with Digest/HTTPS environment, not
    # only JSON on disk. No HTTP, device access or secret values in test logs.
    active_env = dict(s.env, REQUEST_METHOD="GET", HTTPS="on", HTTP_X_XKEEN_MANAGER="1")
    for endpoint in ("profiles.cgi","routing-v140.cgi","sources-v140.cgi","routing-profiles-v140.cgi"):
        code=(work / WEB / endpoint).read_text(encoding="utf-8").replace("/opt/", "$PWD/opt/")
        lines = ['export PATH="$PWD/opt/bin:$PATH"' if line.startswith(("export PATH=", "PATH=")) else line
                 for line in code.splitlines()]
        script(work/"read.sh", "\n".join(lines))
        res = subprocess.run([s.shell, "read.sh"],cwd=work,env=active_env,capture_output=True,timeout=45)
        data = res.stdout.decode("utf8","replace").replace("\r","")
        header, _, payload=data.partition("\n\n")
        assert res.returncode==0 and payload and "Status: 50" not in header, (endpoint,header[:88],res.stderr[-130:])
        state = json.loads(payload)
        if endpoint=="profiles.cgi":
            assert any(row["name"]==("saved-test" if reuse else "VPN-1") and row["active"] for row in state),endpoint
        elif endpoint=="routing-v140.cgi":
            assert defaults.issubset(state["available"]) and state["options"]["mode"]==initial_mode and state["activeProfile"]==db[0]["name"], (endpoint,list(state))
            assert set(state["enabled"])==(defaults if initial_mode=="selective" else set())
        elif endpoint=="routing-profiles-v140.cgi":
            assert state["profiles"]==db
        else:
            assert state.get("installed"), (endpoint,list(state))
            categories = [r for f in state["installed"] for r in f.get("categories",[]) if r.get("adDefault")]
            assert defaults.issubset({r["ref"] for f in state["installed"] for r in f.get("categories",[])})
            assert len(categories)==4 and all(r.get("system") and not r.get("removable") for r in categories),len(categories)
        print("PASS API", endpoint)
    assert profile.read_bytes() == out.read_bytes() and not pending.exists()
    if not cli and not reuse:
        assert json.loads(stats.read_bytes())["api"]["listen"]=="127.0.0.1:10085"
        assert policy.read_bytes()==s.xkeen[policy]
        print("PASS first connection: stats enabled with the VPN; failed starts retain no extra config")
    rules = json.loads(route.read_bytes())["routing"]["rules"]
    assert rules[-1]["outboundTag"] == ("vless-reality" if initial_mode=="foreign" else "direct"), (
        initial_mode, [(rule.get("ruleTag"),rule.get("outboundTag")) for rule in rules])
    assert snapshot([manager/'first-run.backup'/p.name for p in (out,route)]) == {
        manager/'first-run.backup'/p.name:s.xkeen[p] for p in (out,route)}
    if not cli:
        post(s, {}, 200, REQUEST_METHOD="GET")
        post(s, body, 409)
    print("PASS refused replay, preserved originals, tested rollback and verified active profile")

    if not cli and not reuse:
        (s.opt / "bin/curl").write_bytes(panel_curl)
        script(s.opt / "bin/pidof", '[ "$1" = cron ] && [ -f cron.running ]')
        reinstall_managed_routes(s, args)


def reinstall_managed_routes(s, args):
    # A user switched one installed category to direct before removing Manager.
    ref = "ext:geosite_refilter.dat:refilter"
    route = s.work / LIVE
    backend = Path(__file__).resolve().parents[1] / MANAGER / "v140/backend"
    generated = subprocess.run([
        args.jq, "-L", backend, "--argjson", "assignments",
        json.dumps({"vpn": [], "direct": [ref], "block": [], "ads": []}),
        "--argjson", "options", '{"mode":"selective","asnEnabled":false}',
        "--argjson", "known", json.dumps({"domain": [ref], "ip": []}),
        "-f", backend / "routing-category-rules.jq", route
    ], check=True, capture_output=True).stdout
    assert b'xkm-category-direct-domain' in generated
    route.write_bytes(generated)

    # Model the uninstall archive without stopping any service.
    archive = s.opt / "var/backups/xkm-uninstall.ABCdef"
    archive.mkdir(parents=True)
    (archive / "moved").write_bytes(b"etc/xkeen-manager\n")
    for item in (MANAGER, WEB, Path("opt/etc/xkeen-manager-https"), Path("opt/etc/xkm-web"),
                 Path("opt/etc/init.d/S89xkm-web")):
        path = s.work / item
        dest = archive / path.relative_to(s.opt)
        dest.parent.mkdir(parents=True, exist_ok=True)
        path.rename(dest)

    tail = s.work / LIVE.parent / "99_xkm-category-tail.json"
    tail.write_bytes(tail.read_bytes().replace(b'\r\n', b'\n').replace(b'\n', b'\r\n'))
    s.xkeen = snapshot(p for p in (s.opt / "etc/xray").rglob("*") if p.is_file())
    changed = json.loads(generated)
    changed["routing"]["rules"].insert(0, {
        "type":"field", "domain":["domain:locally-added.example"], "outboundTag":"direct"
    })
    route.write_bytes(json.dumps(changed).encode())
    s.xkeen[route] = route.read_bytes()
    log = run(s, "auto", answers=READY, success=False)
    assert "Шаблон не совпадает" in log and not (s.work / MANAGER).exists()
    route.write_bytes(generated)
    s.xkeen[route] = generated
    saved = archive / "etc/xkeen-manager/v140/backend"
    before = snapshot([saved / "routing-original.json", saved / "routing-catalog.json"])
    log = run(s, "auto", answers=READY)
    assert "Найдены исходные правила" in log and "Шаблон проверен" in log
    assert snapshot(before) == before and snapshot(s.xkeen) == s.xkeen
    assert json.loads((s.work / MANAGER / "v140/backend/routing-original.json").read_bytes()) == json.loads(
        before[saved / "routing-original.json"])
    print("PASS reinstall: matched backup, preserved live Xray and refused unrelated edits")


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("shell", "jq", "xray"):
        parser.add_argument("--"+key, type=Path, required=True)
    parser.add_argument("--tools", type=Path, action="append", default=[])
    parsed = parser.parse_args()
    for via_ssh in (False, True):
        with tempfile.TemporaryDirectory() as directory:
            test(Path(directory), parsed, cli=via_ssh)
        with tempfile.TemporaryDirectory() as directory:
            test(Path(directory), parsed, cli=via_ssh, reuse=True)
