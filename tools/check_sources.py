"""Release check. Always fetch the pinned files over HTTPS, bypassing local DAT fixtures."""
from hashlib import sha256
from pathlib import Path
import subprocess


def main():
    rows = (Path(__file__).resolve().parents[1] / "defaults/sources.txt").read_text("ascii").splitlines()
    failed = False
    if len(rows) != 6 or len({r.partition(" ")[0] for r in rows}) != 6:
        raise SystemExit("Expected six distinct default databases")
    for row in rows:
        name, digest, url = row.split()
        proc = subprocess.run(
            ["curl", "-q", "--proto", "=https", "--proto-redir", "=https", "-fsSL",
             "--connect-timeout", "15", "--max-time", "240", "--retry", "2",
             "--max-filesize", "67108864", "--", url], stdout=subprocess.PIPE)
        if proc.returncode:
            result = f"download failed (curl {proc.returncode})"
        elif sha256(proc.stdout).hexdigest() != digest:
            result = "SHA-256 mismatch"
        else:
            result = "OK"
        print(name, result, flush=True)
        failed |= result != "OK"
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
