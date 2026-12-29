"""Run locale browser checks with loopback-only synthetic CGI fixtures."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from threading import Thread
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
STAMP = 1738602245
CDN = "ext:geoip_zkeenip.dat:cdn77"
CUSTOM = "ext:geosite_fixture.dat:custom"
EMPTY_CUSTOM = {"directDomains": [], "vpnDomains": [], "directIPs": [], "vpnIPs": []}
ROUTING = {
    "options": {"mode": "selective", "asnEnabled": False},
    "available": [CDN, CUSTOM], "enabled": [CDN], "rules": [], "custom": EMPTY_CUSTOM,
    "catalog": [{"ref": CUSTOM, "kind": "domain", "name": "Маршрутизация",
                 "description": "Частные и локальные IP-сети"}],
}
SOURCES = {"installed": [
    {"file": "geosite_v2fly.dat", "kind": "domain", "aliases": [], "categories": [],
     "size": 1536, "modified": STAMP},
    {"file": "unknown.dat", "kind": "domain", "aliases": [], "categories": [],
     "size": 1024, "modified": STAMP,
     "metadata": {"source": "url", "description": "Универсальная база доменных категорий"}},
]}
PROFILE = {"name": "fixture", "title": "Сохранить", "comment": "Профиль обновлён", "active": True, "serverTime": STAMP,
           "check": {"available": True, "latency": 1234, "checked_at": STAMP}}
RESPONSES = {
    "profiles.cgi": [PROFILE],
    "routing-v140.cgi": ROUTING,
    "routing-profiles-v140.cgi": {"profiles": []},
    "sources-v140.cgi": SOURCES,
    "autocheck.cgi": {"enabled": False, "managed": True, "interval": 60},
    "user-lists-v140.cgi": {"lists": []},
    "traffic.cgi": {},
}


class Fixture(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Reloading the iframe can cancel a pending fixture request.
            pass

    def send_json(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        target = urlsplit(self.path).path
        if target.endswith(".cgi"):
            name = Path(target).name
            if name in RESPONSES:
                self.send_json(200, RESPONSES[name])
            else:
                self.send_error(404)
            return
        return super().do_GET()

    def do_POST(self):
        target = urlsplit(self.path).path
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if target == "/opt/share/www/xkeen-manager/routing-v140.cgi":
            self.send_json(409, {"message": "Другая операция уже выполняется"})
        else:
            self.send_error(405)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", default="chromium")
    parser.add_argument("--width", type=int, default=1280)
    args = parser.parse_args()
    browser = shutil.which(args.browser)
    if browser is None:
        parser.error("Provide a Chrome or Chromium executable with --browser.")
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Fixture, directory=ROOT)) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory(prefix="xkeen-locale-chrome-") as profile:
                result = subprocess.run([
                    browser, "--headless", "--no-first-run", "--no-default-browser-check",
                    "--disable-background-networking", "--disable-component-update", "--disable-domain-reliability",
                    "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--disable-gpu",
                    f"--user-data-dir={profile}", f"--window-size={args.width},900",
                    "--virtual-time-budget=22000", "--dump-dom",
                    f"http://127.0.0.1:{server.server_port}/tests/localization-v140.html",
                ], capture_output=True, timeout=45)
        finally:
            server.shutdown()
            thread.join(timeout=3)
    dom = result.stdout.decode("utf-8", errors="replace")
    report = dom.partition('<pre id="result">')[2].partition('</pre>')[0]
    print(report)
    if result.returncode or 'data-result="passed"' not in dom:
        if not report:
            print(dom[:1500])
        print(result.stderr.decode("utf-8", errors="replace")[-2000:])
        raise SystemExit(1)


if __name__ == "__main__":
    main()
