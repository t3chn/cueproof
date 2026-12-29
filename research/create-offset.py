"""Place the small FFmpeg sample past 10 GiB and open it in the real editor.

Run locally only on a volume with sparse file support. This checks large sample
offsets, not decoding 10 GiB of content. The test never copies the logical file.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile


GAP = 10 * 1024**3
CONTAINERS = (b'moov', b'trak', b'mdia', b'minf', b'stbl')


def boxes(buf):
    at = 0
    while at < len(buf):
        length, tag = struct.unpack_from('>I4s', buf, at)
        if length < 8 or at + length > len(buf):
            raise ValueError('Expected ordinary 32-bit fixture boxes')
        yield tag, buf[at + 8:at + length]
        at += length


def box(tag, data):
    return struct.pack('>I4s', len(data) + 8, tag) + data


def expand(tag, value, clocks):
    if tag == b'stco':
        count, = struct.unpack_from('>I', value, 4)
        assert 0 < count < 10000 and len(value) == 8 + 4 * count
        offsets = struct.unpack_from('>' + 'I' * count, value, 8)
        clocks.append(min(offsets) + GAP)
        return box(b'co64', value[:8] + b''.join(struct.pack('>Q', p + GAP) for p in offsets))
    if tag in CONTAINERS:
        value = b''.join(expand(child, data, clocks) for child, data in boxes(value))
    return box(tag, value)


def sparse_copy(src, dst):
    assert src.stat().st_size < 1024**2
    original = src.read_bytes()
    parts = list(boxes(original))
    assert [t for t, value in parts] == [b'ftyp', b'free', b'mdat', b'moov']
    clocks = []
    prefix = b''.join(box(t, value) for t, value in parts[:2]) + struct.pack('>I4sQ', 1, b'free', GAP)
    payload = b''.join(expand(t, value, clocks) for t, value in parts[2:])
    assert len(clocks) == 4 and min(clocks) > GAP
    with dst.open('xb', buffering=0) as out:
        out.write(prefix)
        # Check sparse allocation on this exact file before the large seek.
        # APFS can fill small holes on fsync. Use a bounded 64 MiB probe
        # and check actual allocation after it has been flushed.
        out.seek(64 * 1024**2)
        out.write(b'\x00')
        os.fsync(out.fileno())
        if os.fstat(out.fileno()).st_blocks * 512 > 128 * 1024:
            raise SystemExit('The destination does not preserve holes')
        out.seek(GAP + len(prefix) - 16)
        out.write(payload)
        os.fsync(out.fileno())
    info = dst.stat()
    assert info.st_blocks * 512 < 2 * 1024**2 and info.st_size > GAP
    return dict(logicalBytes=info.st_size, allocatedBytes=info.st_blocks * 512,
                firstChunkOffsets=clocks, sourceSha256=hashlib.sha256(original).hexdigest())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('exe', type=Path)
    parser.add_argument('fixtures', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if not __debug__ or not hasattr(args.fixtures.stat(), 'st_blocks'):
        parser.error('Sparse accounting and assertions are required')
    args.output.mkdir(exist_ok=False)
    original = args.fixtures / 'multi.mp4'
    expected = json.loads((args.fixtures / 'expected.json').read_text())['multi.mp4']
    ff = next(Path('target/qa-tools/imageio_ffmpeg/binaries').glob('ffmpeg-*'))
    with tempfile.TemporaryDirectory(dir=args.output) as tmp:
        movie = Path(tmp)/'high-offset.mp4'
        details = sparse_copy(original, movie)
        print(json.dumps(details), flush=True)
        for i, ref in enumerate(expected):
            extracted = subprocess.check_output([ff, '-nostdin', '-v', 'error', '-i', movie,
                                                '-map', f'0:s:{i}', '-f', 'srt', '-'],
                                               timeout=15, text=True, encoding='utf8')
            assert extracted == ref
        subprocess.run(['node', 'desktop/tests/create-offset.cjs', args.exe, original, movie, args.output],
                       check=True, timeout=120)
        assert movie.stat().st_blocks * 512 < 2 * 1024**2
        assert hashlib.sha256(original.read_bytes()).hexdigest() == details['sourceSha256']
    assert not movie.exists()
    (args.output/'layout.json').write_text(json.dumps(details, indent=2)+'\n')
    print('Both offsets checked. The temporary layout was removed.')


if __name__ == '__main__':
    main()
