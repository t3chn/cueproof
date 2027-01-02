"""Check link compatibility, numerical gates and untouched fallback paths."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from kernels.link import link


def verify(runtime, kernels):
    with tarfile.open(runtime) as package:
        stock = package.extractfile("package/dist/ort-wasm-simd-threaded.wasm").read()
    candidates = {key: link(stock, kernels, key) for key in ("gemm", "narrow", "wide", "mlas")}
    assert len(set(v["fast"] for v in candidates.values())) == len(candidates)
    bad = bytearray(stock)
    bad[-1] ^= 1
    try:
        link(bad, kernels)
    except ValueError as exc:
        assert "Unsupported ORT Web" in str(exc)
    else:
        raise AssertionError("Unreviewed module accepted")
    with tempfile.TemporaryDirectory(dir=kernels) as folder:
        p = Path(folder)
        (p/"runtime.wasm").write_bytes(stock)
        (p/"candidates.json").write_text(json.dumps(candidates), encoding="utf-8")
        subprocess.run(["node", "web/tests/runtime.cjs", str(p)], check=True)
    assert not p.exists()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path)
    parser.add_argument("kernels", type=Path)
    options = parser.parse_args()
    verify(options.runtime, options.kernels)
