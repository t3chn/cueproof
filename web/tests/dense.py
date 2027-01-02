"""Compare full-duration speech on identical sparse, interleaved AAC/H.264 media.
A real recording is repeated in time. Padding tests file offsets, not disk speed.
Only generated files inside the temporary directory are ever rewritten.
"""
from bisect import bisect_right
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

from mp4case import relocate

out = Path(os.environ["CUEPROOF_QA_DIR"])
out.mkdir(exist_ok=True, parents=True)
mib = 2**20
size = 10 * 1024 * mib
seconds = int(os.environ.get("DENSE_SECONDS", "120"))
assert seconds in (120, 1800, 18000)


def encode(path):
    recording = Path(os.environ["MEDIA"]) / "ru-holdout.wav"
    expected = json.loads(recording.with_suffix(".json").read_text())
    with recording.open("rb") as f:
        assert hashlib.file_digest(f, "sha256").hexdigest() == expected["sha256"]
    subprocess.run([os.environ["FFMPEG"], "-n", "-nostdin", "-loglevel", "error",
                    "-stream_loop", "-1", "-i", str(recording), "-f", "lavfi", "-i",
                    f"color=c=0x242422:s=320x180:r=1:d={seconds}",
                    "-map", "1:v:0", "-map", "0:a:0", "-t", str(seconds),
                    "-c:v", "libx264", "-threads", "2", "-preset", "veryfast",
                    "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "16000",
                    # Wait for both streams. The default timeout let packet
                    # ordering and MP4 chunk offsets depend on scheduling.
                    "-b:a", "48k", "-max_interleave_delta", "0", str(path)], check=True)
    return expected["sha256"]


def padding(dst, pos):
    # Stop after one small step if this filesystem allocates holes.
    dst.flush()
    allocated = os.fstat(dst.fileno()).st_blocks * 512
    for offset in range(dst.tell(), pos, 16*mib):
        dst.truncate(min(pos, offset + 16*mib))
        if os.fstat(dst.fileno()).st_blocks * 512 > allocated + 4*mib:
            raise RuntimeError("Sparse files are unavailable")
    dst.seek(pos)


def expand(source, final):
    actual = source.stat().st_size
    assert actual < 180*mib
    with source.open("rb") as src, final.open("xb") as dst:
        while True:
            n, kind = struct.unpack(">I4s", src.read(8))
            if kind == b"mdat":
                break
            assert kind in (b"ftyp", b"free") and 8 <= n < mib
            dst.write(struct.pack(">I4s", n, kind) + src.read(n-8))
        start = src.tell()
        end = start + n - 8
        src.seek(end)
        index = src.read()
        assert index[4:8] == b"moov"
        chunks = set()
        def locate(pos):
            assert start <= pos < end
            chunks.add(pos)
            return pos
        new_length = len(relocate(index, locate))
        # Split only at actual packet boundaries. Each group carries a
        # different run of samples, so the player must keep crossing holes.
        positions = sorted(chunks)
        assert positions[0] == start and len(positions) >= 32
        cuts = [positions[len(positions)*i//16] for i in range(1, 16)]
        gap = size - actual - (new_length - len(index)) - 8
        def translate(pos):
            return pos + 8 + gap*bisect_right(cuts, pos)//len(cuts)
        tail = relocate(index, translate)
        assert len(tail)==new_length and tail.count(b"co64")>=2
        dst.write(struct.pack(">I4sQ", 1, b"mdat", size - dst.tell() - len(tail)))
        src.seek(start)
        digest = hashlib.sha256()
        for left, right in zip([start]+cuts, cuts+[end]):
            padding(dst, translate(left))
            assert src.tell() == left
            while src.tell() < right:
                part = src.read(min(mib, right-src.tell()))
                assert part
                dst.write(part)
                digest.update(part)
            dst.flush()
            assert os.fstat(dst.fileno()).st_blocks*512 <= actual + 160*mib
        dst.write(tail)
    stat = final.stat()
    assert stat.st_size == size and stat.st_blocks*512 <= actual + 160*mib
    return dict(bytes=size, allocated=stat.st_blocks*512, compact=actual,
                media_sha256=digest.hexdigest(), moov_sha256=hashlib.sha256(tail).hexdigest(),
                offsets=[translate(x) for x in [start]+cuts])


def result_hashes(name):
    files = ["dense-result.json", "progress.json", "dense.srt", "resources.json"]
    if name != "native":
        files.append("dense.json")
    return {file:hashlib.sha256((out/name/file).read_bytes()).hexdigest() for file in files}


# For constrained machines, run one complete editor per invocation. The
# default still uses one movie for the whole comparison. A split stage may
# only consume completed results from this same fixture and in this order.
stage = os.environ.get("DENSE_STAGE")
variants = ["native", "file"]
if "CUEPROOF_CONTROL" in os.environ:
    variants.append("control")
if stage is not None:
    if stage not in variants or (out/stage).exists():
        raise ValueError("Use a fresh result path for the selected stage")
    previous = variants[:variants.index(stage)]
    for name in previous:
        if not (out/f"stage-{name}.json").is_file():
            raise ValueError(f"Missing completed stage: {name}")
    variants = [stage]

with tempfile.TemporaryDirectory(dir=out) as temp:
    sample, media = (Path(temp)/name for name in ("compact.mp4", "wide.mp4"))
    sha = encode(sample)
    receipt = expand(sample, media)
    receipt.update(seconds=seconds, recording_sha256=sha)
    if stage is not None:
        with sample.open("rb") as f:
            receipt["compact_sha256"] = hashlib.file_digest(f, "sha256").hexdigest()
        sample.unlink()  # Newly encoded input. Only the expanded movie is used below.
        # The physical size of the holes can vary. The encoded file, media
        # payload, relocated movie index, sample positions and duration cannot.
        identity = {k:v for k,v in receipt.items() if k != "allocated"}
        for name in previous:
            prior = json.loads((out/f"stage-{name}.json").read_bytes())
            if prior["fixture"] != identity:
                raise ValueError("Recording changed between stages")
            if prior["files"] != result_hashes(name):
                raise ValueError(f"Changed result from stage: {name}")
    print("Fixture", receipt, flush=True)
    if stage is None or stage == "native":
        with (out/"media.json").open("w" if stage is None else "x") as stream:
            stream.write(json.dumps(receipt,indent=2)+"\n")
    elif {k:v for k,v in json.loads((out/"media.json").read_bytes()).items() if k != "allocated"} != identity:
        raise ValueError("Stored media identity changed")
    before = media.stat()
    for variant in variants:
        env = {**os.environ, "SPARSE_MEDIA":str(media.resolve()), "DENSE_SECONDS":str(seconds),
               "CUEPROOF_QA_DIR":str((out/variant).resolve())}
        if variant == "native":
            env["NATIVE"] = os.environ["DESKTOP_042"]
        else:
            env.pop("NATIVE", None)
            if variant == "control":
                env["CUEPROOF_WEB"] = os.environ["CUEPROOF_CONTROL"]
        subprocess.run([sys.executable,"-B","web/tests/measure.py","node","web/tests/dense.cjs"],
                       env=env,check=True)
        assert before.st_mtime_ns==media.stat().st_mtime_ns and media.stat().st_size==size
    if "control" in variants:
        # Check all exported bytes, timing, flags and cached QA, independently
        # of the allowed native-vs-Web backend differences.
        assert (out/"control"/"dense.srt").read_bytes() == (out/"file"/"dense.srt").read_bytes()
        reference, actual = [json.loads((out/mode/"dense-result.json").read_bytes())
                             for mode in ("control", "file")]
        for field in ("cues", "last", "hints", "draftFilters", "reviewFilters", "reviewTotals", "srt"):
            assert reference[field] == actual[field], field
        assert [a[1:] for a in json.loads((out/"control"/"progress.json").read_bytes())] == [
            a[1:] for a in json.loads((out/"file"/"progress.json").read_bytes())]
        sessions = [json.loads((out/mode/"dense.json").read_bytes()) for mode in ("control", "file")]
        for session in sessions:
            assert session["success"] and not session["http"] and not session["errors"]
            assert len(session["jobs"]) == 1 and session["jobs"][0]["words"]
        assert sessions[0]["jobs"][0]["words"] == sessions[1]["jobs"][0]["words"]
        print("All words, windows, hints, audit and SRT match the previous Web build",flush=True)
assert not Path(temp).exists()
print("Removed the two temporary media files",flush=True)
if stage is not None:
    hashes = result_hashes(stage)
    with (out/f"stage-{stage}.json").open("x") as stream:
        stream.write(json.dumps({"fixture":identity, "files":hashes},indent=2)+"\n")
    print("Completed one stage:",stage,flush=True)
