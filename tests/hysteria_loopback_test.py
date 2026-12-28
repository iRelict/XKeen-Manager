"""node tests/hysteria_import_test.cjs --fixture | python3 tests/hysteria_loopback_test.py /path/to/xray"""
import hashlib, http.server, json, socket, ssl, subprocess, sys, tempfile, threading, time
from pathlib import Path

class Origin(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_CONNECT(self):
        assert self.path == "example.invalid:80", self.path
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        self.send_response(204)
        self.end_headers()

def port(kind):
    with socket.socket(socket.AF_INET, kind) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

payload = dict(config=json.load(sys.stdin), mode="selective", name="test")
config = json.loads(subprocess.check_output(
    ["jq", "-se", "-f", "opt/etc/xkeen-manager/v140/backend/first-profile.jq"],
    input=json.dumps(payload).encode()))
vpn = config["outbounds"][1]
with tempfile.TemporaryDirectory() as tmp, http.server.HTTPServer(("127.0.0.1", 0), Origin) as origin:
    cert, key = [str(Path(tmp)/file) for file in ("crt.pem", "key.pem")]
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
                    "-keyout", key, "-out", cert], check=True, stderr=subprocess.DEVNULL)
    vpn["streamSettings"]["tlsSettings"]["pinnedPeerCertSha256"] = hashlib.sha256(
        ssl.PEM_cert_to_DER_cert(Path(cert).read_text())).hexdigest()
    udp = vpn["settings"]["port"] = port(socket.SOCK_DGRAM)
    tcp = port(socket.SOCK_STREAM)
    server = dict(listen="127.0.0.1", port=udp, protocol="hysteria",
        settings=dict(version=2, users=[dict(auth="test@pass")]),
        streamSettings=dict(network="hysteria", security="tls", hysteriaSettings=dict(version=2),
            tlsSettings=dict(alpn=["h3"], certificates=[dict(certificateFile=cert, keyFile=key)]),
            finalmask=dict(udp=[dict(type="salamander", settings=dict(password="test+mask"))])))
    socks = dict(listen="127.0.0.1", port=tcp, protocol="socks", settings=dict(auth="noauth"))
    threading.Thread(target=origin.serve_forever, daemon=True).start()
    procs = []
    try:
        direct = dict(protocol="http", settings=dict(servers=[dict(address="127.0.0.1", port=origin.server_port)]))
        for inbound, outbound in [(server, direct), (socks, vpn)]:
            path = Path(tmp)/("config%d.json" % len(procs))
            path.write_text(json.dumps(dict(inbounds=[inbound], outbounds=[outbound])))
            procs.append(subprocess.Popen([sys.argv[1], "run", "-c", str(path)]))
            time.sleep(.5)
            assert procs[-1].poll() is None
        status = subprocess.check_output(["curl", "-q", "--noproxy", "", "-sS", "-m", "8",
            "--proxy", f"socks5h://127.0.0.1:{tcp}", "-w", "%{http_code}",
            "http://example.invalid/"])
        assert status == b"204", status
        print("Hysteria 2 + Salamander HTTP 204 OK")
    finally:
        for process in procs:
            process.terminate()
            process.wait(timeout=5)
        origin.shutdown()
