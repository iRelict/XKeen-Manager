"""Verify system exceptions in generated Xray routes using synthetic DATs.

When --xray is supplied, all connections go through local HTTP inbounds to
loopback test sinks. No VPN server or external destination is contacted.
"""
import argparse
from contextlib import contextmanager
from pathlib import Path
import shutil
import socket
from socketserver import BaseRequestHandler, ThreadingTCPServer
import subprocess
import tempfile
from threading import Thread
from time import monotonic, sleep

from routing_foreign_categories_test import (
    ASSETS, BACKEND, EMPTY_CUSTOM, FORCE, LIVE, ORDINARY, PRIVATE, RU, TAIL, ROOT,
    Fixture, destination_rule, pb_bytes, read, write,
)


OVERLAP = "ext:geoip_overlap_fixture.dat:overlap"
CASES = (
    ("10.42.0.10", {PRIVATE, OVERLAP}),
    ("203.0.113.42", {RU, OVERLAP}),
    ("203.0.113.50", {RU, OVERLAP}),
)
LOOPBACK = "127.0.0.1"


def install_overlap(fixture):
    catalog = fixture.catalog + [{"kind": "ip", "ref": OVERLAP, "name": "Synthetic overlap"}]
    write(fixture.work / BACKEND / "routing-catalog.json", catalog)
    ranges = ((b"\x0a\x2a\x00\x00", 24), (b"\xcb\x00\x71\x00", 24))
    entry = pb_bytes(1, b"OVERLAP") + b"".join(
        pb_bytes(2, pb_bytes(1, ip) + bytes([16, length])) for ip, length in ranges
    )
    (fixture.work / ASSETS / "geoip_overlap_fixture.dat").write_bytes(pb_bytes(1, entry))


class LocalReply(BaseRequestHandler):
    def handle(self):
        self.request.settimeout(2)
        if self.request.recv(1):
            self.request.sendall(self.server.marker)


class LocalSink(ThreadingTCPServer):
    daemon_threads = True


@contextmanager
def local_sink(marker):
    with LocalSink((LOOPBACK, 0), LocalReply) as server:
        server.marker = marker
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
        worker.start()
        try:
            yield server.server_address[1]
        finally:
            server.shutdown()
            worker.join(timeout=2)


def request_route(port, address, expect_block):
    with socket.create_connection((LOOPBACK, port), timeout=2) as connection:
        connection.sendall(f"CONNECT {address}:443 HTTP/1.1\r\nHost: {address}:443\r\n\r\n".encode())
        headers = b""
        while not headers.endswith(b"\r\n\r\n"):
            part = connection.recv(1)
            assert part and len(headers) < 4096, headers
            headers += part
        assert headers.startswith(b"HTTP/1.1 200"), headers
        try:
            connection.sendall(b"x")
            return connection.recv(1)
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            if not expect_block:
                raise
            return b""


def test_xray_routes(fixture, routing, expected):
    work = fixture.work
    tags = sorted(ORDINARY | FORCE)
    sockets = [socket.socket() for _ in tags]
    try:
        for inlet in sockets:
            inlet.bind((LOOPBACK, 0))
        ports = {tag: inlet.getsockname()[1] for tag, inlet in zip(tags, sockets)}
    finally:
        for inlet in sockets:
            inlet.close()

    with local_sink(b"d") as direct_port, local_sink(b"v") as vpn_port:
        outbounds = [
            {"tag": tag, "protocol": "freedom", "settings": {"redirect": f"{LOOPBACK}:{port}"}}
            for tag, port in (("direct", direct_port), ("vless-reality", vpn_port))
        ] + read(ROOT / TAIL)["outbounds"]
        config = work / "loopback.json"
        write(config, {
            "routing": routing,
            "inbounds": [{"listen": LOOPBACK, "port": port, "protocol": "http", "tag": tag}
                         for tag, port in ports.items()],
            "outbounds": outbounds,
        })
        env = dict(fixture.env, XRAY_LOCATION_ASSET=str(work / ASSETS))
        log = work / "loopback.log"
        with log.open("wb") as stream:
            proc = subprocess.Popen([str(fixture.xray), "run", "-config", str(config)],
                                    env=env, stdout=stream, stderr=subprocess.STDOUT)
            try:
                deadline = monotonic() + 5
                while True:
                    try:
                        with socket.create_connection((LOOPBACK, ports["redirect"]), timeout=0.1):
                            break
                    except OSError:
                        if proc.poll() is not None or monotonic() >= deadline:
                            raise RuntimeError(log.read_text(encoding="utf-8", errors="replace"))
                        sleep(0.05)
                for (inbound, address), outbound in expected.items():
                    marker = {"direct": b"d", "vless-reality": b"v", "xkm-category-block": b""}[outbound]
                    got = request_route(ports[inbound], address, marker == b"")
                    assert got == marker, (inbound, address, outbound, got)
            finally:
                proc.terminate()
                proc.wait(timeout=5)


def verify(fixture, model):
    install_overlap(fixture)
    for mode in ("foreign", "selective"):
        options = {**fixture.options, "mode": mode}
        for conflicts in (False, True):
            assignments = {
                "vpn": [] if conflicts else [OVERLAP],
                "direct": [],
                "block": [OVERLAP] if conflicts else [],
            }
            custom = {**EMPTY_CUSTOM, "vpnIPs": ["10.42.0.0/24", "203.0.113.42/32"]} if conflicts else EMPTY_CUSTOM
            fixture.apply(assignments, options=options, custom=custom)
            routing = read(fixture.work / LIVE)["routing"]
            rules = routing["rules"]
            state = fixture.routing()
            expected = {}
            for inbound in ORDINARY | FORCE:
                if inbound in FORCE:
                    private = "direct" if model == "NC-1012" and mode == "foreign" else "vless-reality"
                    outbounds = (private, "vless-reality", "vless-reality")
                else:
                    outbounds = ("direct", "xkm-category-block" if mode=="foreign" else "vless-reality", "xkm-category-block") if conflicts else ("direct",) * 3
                for (address, matches), outbound in zip(CASES, outbounds):
                    assert destination_rule(rules, inbound, address, matches)["outboundTag"] == outbound
                    expected[inbound, address] = outbound

            for name, reference in (("private", PRIVATE), ("ru", RU)):
                actual = [{"position": i, "inbounds": rule.get("inboundTag", [])}
                          for i, rule in enumerate(rules, 1)
                          if rule.get("ip") == [reference] and rule["outboundTag"] == "direct"]
                assert state["systemExceptions"][name] == actual
                assert len(actual) == (2 if conflicts and mode=="selective" and name == "private" else 1)
            if fixture.xray:
                test_xray_routes(fixture, routing, expected)

        print(f"PASS {model} {mode}: private/ru priority, force-proxy, conflicts and API rule positions", flush=True)

    rules = read(fixture.work / LIVE)
    ru = next(rule for rule in rules["routing"]["rules"] if rule.get("ip") == [RU])
    ru["port"] = 443
    write(fixture.work / LIVE, rules)
    assert not fixture.routing()["systemExceptions"]["ru"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shell", default="sh")
    parser.add_argument("--jq", default="jq")
    parser.add_argument("--xray", type=Path)
    parser.add_argument("--tools", type=Path)
    args = parser.parse_args()
    sh, jq = [shutil.which(name) for name in (args.shell, args.jq)]
    xray = args.xray.resolve() if args.xray else None
    if not sh or not jq or (xray is not None and not xray.is_file()):
        parser.error("Provide working sh and jq executables, and optionally Xray.")
    for model in ("KN-1011", "NC-1012"):
        with tempfile.TemporaryDirectory(prefix="xkeen-system-exceptions-") as directory:
            verify(Fixture(Path(directory), model, (Path(sh), Path(jq), xray, args.tools)), model)


if __name__ == "__main__":
    main()
