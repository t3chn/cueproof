"""Reuse the published editor unchanged across builds of the speech preview."""
import argparse
import base64
import hashlib
from pathlib import Path
import re


SOURCE = 'cf32cf25779672185f3956dfe2fd3983a8cdf9d1a5048844044c6e458b39a60a'
MODULE = '6e43369ec1f97c4d41cb65863c7406a630144d572052ff0cc8fde5a7c1f1f251'


def editor(path):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != SOURCE:
        raise ValueError("Expected the unmodified Cueproof.html from v0.3.1")
    encoded, = re.findall(rb'AGFzb[A-Za-z0-9+/=]{8192,}', data)
    module = base64.b64decode(encoded, validate=True)
    if hashlib.sha256(module).hexdigest() != MODULE:
        raise ValueError("Unexpected text comparison module")
    return module


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    data = editor(args.html)
    args.output.parent.mkdir(exist_ok=True, parents=True)
    with args.output.open('xb') as f:
        f.write(data)
    print("Editor", len(data), MODULE)
