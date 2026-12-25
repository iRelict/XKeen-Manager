"""Local-only wizard tests. Real OpenSSL, isolated lighttpd/service and LAN probes."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import ssl
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
IP = '192.168.10.1'


def executable(file, source):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text('#!/bin/sh\nset -eu\n' + source + '\n', encoding='utf-8', newline='\n')
    file.chmod(0o755)


class Lab:
    def __init__(self, path, shell):
        self.home = path
        self.shell = shell
        self.opt = path / 'opt'
        self.conf = self.opt / 'etc/lighttpd'
        self.db = self.opt / 'etc/xkeen-manager-https'
        self.panel = self.conf / 'conf.d/99-xkeen-manager.conf'
        self.include = self.conf / 'conf.d/zz-xkm-https.conf'
        self.panel.parent.mkdir(parents=True)
        self.panel.write_text(f"""server.bind = "{IP}"
server.port = 8080
auth.require = ( "/xkeen-manager/" => ( "method" => "digest", "realm" => "XKeen Manager", "require" => "valid-user" ) )
""", encoding='ascii', newline='\n')
        (self.conf / 'lighttpd.conf').write_text('include "conf.d/*.conf"\n', encoding='ascii')
        public = self.opt / 'share/www/xkeen-manager'
        public.mkdir(parents=True)
        shutil.copyfile(ROOT / 'opt/share/www/xkeen-manager/failover-notifications.cgi',
                        public / 'failover-notifications.cgi')
        self.env = dict(os.environ, XKM_OPT_DIR=self.opt.as_posix(), TMPDIR=path.as_posix())
        tools = self.opt / 'bin'
        executable(tools / 'flock', 'test "$1 $2" = "-n 8"')
        if os.name == 'nt':
            executable(tools / 'chmod', 'test -e "$2"')
        executable(tools / 'sleep', 'exit 0')
        executable(tools / 'netstat', """
printf 'tcp6 0 0 :::8443 :::* LISTEN\\n'
printf 'tcp 0 0 192.168.10.1:8444 0.0.0.0:* LISTEN\\n'
if grep -q '^server.port = 8080' opt/etc/lighttpd/conf.d/99-xkeen-manager.conf; then
    echo 'tcp 0 0 192.168.10.1:8080 0.0.0.0:* LISTEN'
fi""")
        executable(self.opt / 'sbin/lighttpd', r"""
test "$1" = -tt
test "$2" = -f
test -s "$3"
tls=opt/etc/lighttpd/conf.d/zz-xkm-https.conf
if [ -e "$tls" ]; then
    grep -q '^ssl.engine = "enable"' "$tls"
    grep -q 'cgi.assign' "$tls"
    [ ! -e invalid-conf ] || exit 1
fi""")
        executable(self.opt / 'etc/init.d/S80lighttpd', """
test "$1" = restart
echo restart >> restarts
if [ -e fail-once ]; then rm fail-once; exit 1; fi""")
        executable(tools / 'curl', r"""
# No network: even a malformed URL is rejected here.
echo "$@" >> probes
case "$*" in
    *https://192.168.10.1:8445/xkeen-manager/*)
        [ ! -e broken ] || exit 7
        case "$*" in *--cacert*) ;; *) exit 61;; esac
        [ ! -e unprotected ] || { printf 200; exit 0; }
        ;;
    *http://192.168.10.1:8080/xkeen-manager/*) ;;
    *) exit 2 ;;
esac
printf 401""")

    def run(self, *args, answers='', success=True):
        proc = subprocess.run([self.shell, ROOT / 'install.sh', 'https', *args], input=answers.encode(),
                              env=self.env, cwd=self.home, capture_output=True, timeout=90)
        output = (proc.stdout + proc.stderr).decode("utf8", "replace")
        assert (proc.returncode == 0) == success, (proc.returncode, output)
        return output

    def files(self):
        return {f: f.read_bytes() for f in [self.panel, self.include, self.db/'server.pem',
                                            self.db/'server.key', self.db/'settings'] if f.exists()}


def tls_loopback(lab):
    # The only connection in this test goes to an ephemeral loopback socket.
    import socket
    from concurrent.futures import ThreadPoolExecutor
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server.load_cert_chain(lab.db / 'server.pem', lab.db / 'server.key')
    client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    client.load_verify_locations(cafile=str(lab.db / 'ca.pem'))
    with socket.socket() as sock, ThreadPoolExecutor(1) as pool:
        sock.bind(('127.0.0.1', 0))
        sock.listen(1)
        sock.settimeout(8)

        def serve():
            conn, _ = sock.accept()
            with conn, server.wrap_socket(conn, server_side=True) as tls:
                tls.sendall(b'OK')

        done = pool.submit(serve)
        with socket.create_connection(sock.getsockname(), timeout=6) as conn:
            with client.wrap_socket(conn, server_hostname=IP) as tls:
                assert tls.getpeercert()['subjectAltName'] == (('IP Address', IP),)
                assert tls.recv(2) == b'OK'
        done.result()


def check(lab):
    initial = lab.panel.read_bytes()
    lab.run(answers='8444\nN\n')
    lab.run(answers='8445\nn\n')
    # No setup for a wildcard bind or pre-existing manual TLS.
    lab.panel.write_bytes(initial.replace(IP.encode(), b'0.0.0.0'))
    lab.run(success=False)
    lab.panel.write_bytes(initial)
    custom = lab.conf / 'conf.d/manual.conf'
    custom.write_text('ssl.engine = "enable"\n')
    lab.run(answers='\n8445\n', success=False)
    assert custom.read_bytes().strip() == b'ssl.engine = "enable"'
    # A manually secured installation may only have its public leaf, with
    # no private CA key or openssl executable available to the wizard.
    public = lab.conf / 'xkeen-manager-https'
    public.mkdir()
    leaf = public / 'cert.pem'
    leaf.write_bytes(b'local TLS fixture')
    old = lab.panel.read_bytes()
    lab.panel.write_bytes(old.replace(b'8080', b'8445'))
    log = lab.home / 'probes'
    log.unlink(missing_ok=True)
    for args, answers in [(('check',), ''), ((), '\n\n')]:
        assert 'https://' in lab.run(*args, answers=answers)
    assert 'cert.pem' in log.read_text() and not (lab.home / 'restarts').exists()
    assert not lab.db.exists() and not lab.include.exists() and leaf.read_bytes() == b'local TLS fixture'
    lab.panel.write_bytes(old)
    custom.unlink()
    assert lab.panel.read_bytes() == initial and not lab.db.exists()
    result = lab.run(answers='8444\n8445\ny\n')
    print('PASS setup and live certificate checks', flush=True)
    ca = lab.db / 'ca.pem'
    cert = lab.db / 'server.pem'
    key = lab.db / 'server.key'
    digest = hashlib.sha256(ssl.PEM_cert_to_DER_cert(ca.read_text())).hexdigest()
    assert digest.upper() in result.replace(':', '') and f'https://{IP}:8445/' in result
    assert (lab.db / 'settings').read_text().split()[:3] == [IP, '8445', '8080']
    assert lab.panel.read_bytes() == initial
    assert 'server.port = 8080' in lab.panel.read_text()
    assert IP + ':8445' in lab.include.read_text()
    if os.name == 'nt':
        powershell = shutil.which('pwsh') or shutil.which('powershell.exe')
        assert powershell
        proc = subprocess.run([powershell, '-NoProfile', '-NonInteractive', '-File',
                               ROOT / 'tests/https_windows_test.ps1', '-Ca', ca, '-Leaf', cert],
                              capture_output=True, timeout=30)
        assert proc.returncode == 0, (proc.stdout[-280:], proc.stderr[-550:])
        print('PASS Windows check-only, WhatIf, negative fingerprint, leaf and IP checks')
    tls_loopback(lab)
    # Exercise the generated CGI handler, including host and protocol binding.
    wrapper = lab.conf / 'xkm-https-cgi.sh'
    assert wrapper.is_file()
    sample = lab.home / 'check.cgi'
    envname = re.search(r'export (XKM_[A-Z_]*HOST)=', wrapper.read_text())[1]
    executable(sample, 'echo "$' + envname + ' $XKM_HTTPS_CONFIRM"')
    env = dict(lab.env, HTTPS='on', REMOTE_USER='admin', HTTP_HOST=f'{IP}:8445')
    for overrides in ({}, {'HTTPS': 'off'}, {'REMOTE_USER': 'guest'}, {'HTTP_HOST': 'untrusted.invalid'}):
        check_env = env | overrides
        result = subprocess.run([lab.shell, wrapper, sample], env=check_env, cwd=lab.home,
                                check=True, capture_output=True, timeout=10)
        if overrides:
            assert b'403 Forbidden' in result.stdout
        else:
            assert result.stdout.decode().split() == [f'{IP}:8445', (lab.conf / 'xkm-https-confirm').read_text().strip()]

    before = lab.files()
    root = ca.read_bytes()
    lab.run('check')
    lab.run()
    assert lab.files() == before and not (lab.home/'opt/share/www/xkeen-manager/ca.key').exists()
    for flag in ['invalid-conf', 'fail-once', 'broken', 'unprotected']:
        marker = lab.home / flag
        marker.touch()
        lab.run('renew', success=False)
        marker.unlink(missing_ok=True)
        assert before == lab.files() and ca.read_bytes() == root, flag
    lab.run('renew')
    tls_loopback(lab)
    assert cert.read_bytes() != before[cert] and ca.read_bytes() == root
    lab.run('close-http', answers='\n')
    assert lab.panel.read_bytes() == initial
    codefile = lab.conf / 'xkm-https-confirm'
    code = codefile.read_text().strip()
    assert re.fullmatch('[a-f0-9]{6}', code)
    other = lab.conf / 'conf.d/shared.conf'
    other.write_text('$SERVER["socket"] == "127.0.0.1:8082" { }')
    lab.run('close-http', answers=code+'\n', success=False)
    other.unlink()
    lab.run('close-http', answers='bad-code\n', success=False)
    assert lab.panel.read_bytes() == initial
    closed = lab.run('close-http', answers=code+'\n')
    assert not codefile.exists()
    assert "https://" in closed
    assert 'server.port = 8445' in lab.panel.read_text() and '8080' not in lab.panel.read_text()
    assert '$SERVER["socket"]' not in lab.include.read_text()
    lab.run('rollback', answers='y\n')
    assert lab.panel.read_bytes() == initial and '$SERVER["socket"]' in lab.include.read_text()
    assert key.exists() and ca.read_bytes() == root
    assert codefile.read_text().strip() == code
    lab.run('check')
    lab.run('rollback', answers='y\n')
    assert cert.read_bytes() == before[cert]  # undo renewal
    lab.run('rollback', answers='y\n')
    assert lab.panel.read_bytes() == initial and not lab.include.exists()
    assert not codefile.exists() and not (lab.db / 'settings').exists()
    lab.run(answers='\ny\n')
    assert ca.read_bytes() == root
    print('PASS setup, port conflict, auth, rollback, CA reuse, renewal and HTTP opt-in')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--shell', default=shutil.which('sh'), required=not shutil.which('sh'))
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='xkm-https-') as name:
        check(Lab(Path(name), args.shell))
