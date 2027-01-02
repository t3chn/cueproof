"""Place the public Russian WebM clusters past 9 GiB without copying media.

The large Void element and updated seek positions are the only changes to
the fixture. Test only on a filesystem with real sparse files.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

SOURCE = Path("desktop/tests/fixtures/ru.webm")
SIZE = 10 * 1024**3
MIB = 1024**2


def uint(value, width=1):
    return value.to_bytes(width, "big")


def vint(value, width=1):
    assert 0 <= value < (1 << (7 * width)) - 1
    return uint(value + (1 << (7 * width)), width)


def element(identifier, body):
    return bytes.fromhex(identifier) + vint(len(body)) + body


def layout():
    source = SOURCE.read_bytes()
    assert hashlib.sha256(source).hexdigest() == "e13ec545b1d7a2156fa20405390916c7f43c3394d9572f0e0042b02a3af4c750"
    # These byte positions belong to the exact input above. Seek and cue
    # positions count from the beginning of the segment's payload.
    base, info, start, end = 48, 209, 661, 59198
    clusters = source[start:end]
    assert clusters.startswith(bytes.fromhex("1f43b675"))

    def index(position):
        point = element("f7", uint(1)) + element("f1", uint(position - base, 5)) + element("f0", uint(297, 2))
        return element("1c53bb6b", element("bb", element("b3", uint(0)) + element("b7", point)))

    cues = SIZE - len(index(start))
    target = cues - len(clusters)
    tail = clusters + index(target)
    assert target + len(tail) == SIZE
    links = bytearray()
    for kind, offset in [("1549a966", info), ("1654ae6b", 262), ("1254c367", 442), ("1c53bb6b", cues)]:
        links.extend(element("4dbb", element("53ab", bytes.fromhex(kind)) +
                             element("53ac", uint(offset - base, 5))))
    head = source[:40] + vint(SIZE - base, 8) + element("114d9b74", links)
    head += element("ec", bytes(info - len(head) - 2))
    head += source[info:start]
    assert len(head) == start
    head += b"\xec" + vint(target - start - 9, 8)
    return head, target, tail


def allocation(path):
    if os.name != "nt":
        return path.stat().st_blocks * 512
    import ctypes
    from ctypes import wintypes
    high = wintypes.DWORD()
    size = ctypes.windll.kernel32.GetCompressedFileSizeW
    size.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(wintypes.DWORD)]
    size.restype = wintypes.DWORD
    low = size(str(path), ctypes.byref(high))
    if low == 0xffffffff:
        raise OSError("Cannot confirm sparse allocation")
    return (high.value << 32) + low


def write_fixture(path):
    head, target, tail = layout()
    path.touch(exist_ok=False)
    if os.name == "nt":
        # Only mark the new empty test file. No volume settings are changed.
        subprocess.run(["fsutil", "sparse", "setflag", str(path)], check=True)
    with path.open("r+b") as f:
        f.write(head)
        f.seek(32 * MIB)
        f.write(b"\0")
    if allocation(path) > 4 * MIB:
        raise OSError("Filesystem did not create a sparse file")
    with path.open("r+b") as f:
        f.seek(target)
        f.write(tail)
    assert path.stat().st_size == SIZE and allocation(path) < 8 * MIB
    with path.open("rb") as f:
        assert f.read(len(head)) == head
        f.seek(target)
        assert f.read() == tail
    return dict(bytes=SIZE, allocated=allocation(path), firstCluster=target,
                header=hashlib.sha256(head).hexdigest(), tail=hashlib.sha256(tail).hexdigest())


def main():
    out = Path(os.environ["CUEPROOF_QA_DIR"]).resolve()
    out.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        source = Path(tmp) / "ru-offset.webm"
        info = write_fixture(source)
        subprocess.run(["node", "web/tests/offset.cjs"], check=True,
                       env=dict(os.environ, SPARSE_MEDIA=str(source)))
        report = json.loads((out / "offset.json").read_bytes())
        assert report["success"] and report["env"]["offline"]
        assert not any(report[k] for k in ("errors", "http", "blocked"))
        assert len(report["jobs"]) == 1 and len(report["kernels"]) == 1
        info.update(engine=report["browser"], **report["offset"])
    assert not source.exists() and not Path(tmp).exists()
    (out / "offset-result.json").write_text(json.dumps(info, indent=2) + "\n", encoding="utf-8")
    print("QA OFFSET", json.dumps(info))


if __name__ == "__main__":
    main()
