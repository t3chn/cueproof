"""Build the isolated leaf functions. Requires Rust 1.97.1 with wasm32 installed."""
import argparse
from pathlib import Path
import subprocess
import tempfile


def build(out):
    out.mkdir(parents=True, exist_ok=True)
    for name in ("gemm", "narrow", "wide", "gather"):
        source = "gather" if name == "gather" else "gemm"
        flags = [] if name == source else ["--cfg", name]
        features = "+simd128" if name in ("wide", "gather") else "+simd128,+relaxed-simd"
        with tempfile.TemporaryDirectory(dir=out) as tmp:
            module = Path(tmp) / (name + ".wasm")
            subprocess.run([
                "rustc", "+1.97.1", "--edition=2021", "--target", "wasm32-unknown-unknown",
                "--crate-type", "cdylib", "-O", "-C", "panic=abort", "-C", "strip=symbols",
                "-C", "target-feature=" + features, *flags, "-o", str(module),
                str(Path(__file__).with_name(source + ".rs"))
            ], check=True)
            module.replace(out / module.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("target/web-kernels"))
    build(parser.parse_args().out)
