"""Play numbered speech excerpts from the frozen follow-up sample."""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import wave

cli = argparse.ArgumentParser(description=__doc__)
cli.add_argument("ids", help="Comma-separated, one-based positions")
cli.add_argument("--full", action="store_true")
cli.add_argument("--pad", type=int, default=900)
cli.add_argument("--wav", type=Path, help="Write a local WAV file instead of printing base64 for the player")
args = cli.parse_args()
if not 0 <= args.pad <= 5000:
    cli.error("Invalid padding")
root = Path("target/connectors")
payload = (root / "contribution-blind.json").read_bytes()
if hashlib.sha256(payload).hexdigest() != "0b3ade556432b6784ec2110ec2fdcab16fff399481de3ecf87770630157096c6":
    raise ValueError("Different sample")
rows = json.loads(payload)
out = io.BytesIO()
with wave.open(out, "wb") as player:
    player.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
    for position in map(int, args.ids.split(",")):
        if not 1 <= position <= len(rows):
            cli.error("Invalid position")
        row = rows[position-1]
        split, lang = row["name"].split("-")
        source = Path("target/triage") / split / (lang+".pcm")
        print("%d [%.1f] %s | %s" % (position, player.tell()/16000, row["text"], row["heard"]))
        intervals = [[row["start"],row["end"]]] if args.full else row["ranges"]
        with source.open("rb") as handle:
            for a, b in intervals:
                begin = 32 * max(0, a-args.pad)
                handle.seek(begin)
                block = handle.read(32*(b+args.pad)-begin)
                if not block:
                    raise ValueError("Outside range")
                player.writeframes(block)
                player.writeframes(bytes(4800))
        player.writeframes(bytes(11200))
if args.wav:
    with args.wav.open("xb") as f:
        f.write(out.getvalue())
else:
    print("CLIPS")
    print(base64.b64encode(out.getvalue()).decode())
