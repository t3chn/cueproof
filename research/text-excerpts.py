"""Reproduce shuffled listening excerpts from the original 16 kHz mono recordings."""
import argparse
import hashlib
import json
from pathlib import Path
import wave

ROOT = Path("target/connectors")
PATHS = {"film-en": "target/corpus/en-vox.pcm",
         "holdout-ru": "target/triage/holdout/ru.pcm",
         "holdout-en": "target/triage/holdout/en.pcm"}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("set", choices=PATHS)
    cli.add_argument("numbers", help="Comma-separated one-based listening positions")
    cli.add_argument("output", type=Path)
    cli.add_argument("--pad", type=int, default=720, help="Context in milliseconds")
    cli.add_argument("--full", action="store_true")
    args = cli.parse_args()
    if not 0 <= args.pad <= 30_000:
        cli.error("Context must be between 0 and 30000 ms")
    original = (ROOT / (args.set + "-blind.json")).read_bytes()
    reference = json.loads(Path("research/2026-12-28-text-listening.json").read_bytes())
    if hashlib.sha256(original).hexdigest() != reference[args.set]["digest"]:
        raise ValueError("Unexpected sample, regenerate with text-audit.cjs")
    rows = json.loads((ROOT / (args.set + "-parts.json")).read_bytes())
    if [{k: v for k, v in r.items() if k != "ranges"} for r in rows] != json.loads(original):
        raise ValueError("The excerpts belong to another set")
    indices = [int(s) for s in args.numbers.split(",")]
    if not indices or any(i < 1 or i > len(rows) for i in indices):
        cli.error("Invalid listening position")
    with Path(PATHS[args.set]).open("rb") as source, args.output.open("xb") as out, wave.open(out, "wb") as w:
        w.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        for i in indices:
            row = rows[i - 1]
            print("%d [%.1f] %s | %s" % (i, w.tell() / 16000, row["text"] or "[]", row["heard"] or "[]"))
            spans = [[row["start"], row["end"]]] if args.full else row["ranges"]
            for a, b in spans:
                start = max(0, a - args.pad)
                source.seek(start * 32)
                block = source.read((b + args.pad - start) * 32)
                if not block:
                    raise ValueError("Recording ends before the selected excerpt")
                w.writeframes(block)
                w.writeframes(bytes(6400))
            w.writeframes(bytes(14400))


if __name__ == "__main__":
    main()
