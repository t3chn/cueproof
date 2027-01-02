"""Create an ONNX external-data view of the hash-pinned model.

The model itself remains immutable. The generated graph points at byte
ranges of unmodified raw initializers in the original in-memory file.
Only the length-delimited fields on the initializer path are rewritten.
"""
import hashlib
import mmap


def varint(n):
    out = bytearray()
    while n >= 128:
        out.append((n & 127) | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


def decode(data, pos, end):
    n = 0
    for shift in range(0, 70, 7):
        if pos >= end:
            break
        b = data[pos]
        pos += 1
        n |= (b & 127) << shift
        if b < 128:
            return n, pos
    raise ValueError("Invalid ONNX field length")


def fields(data, pos, end):
    while pos < end:
        start = pos
        key, pos = decode(data, pos, end)
        field, wire = divmod(key, 8)
        if wire == 2:
            length, pos = decode(data, pos, end)
            stop = pos + length
        elif wire == 0:
            _, stop = decode(data, pos, end)
        elif wire in (1, 5):
            stop = pos + (8 if wire == 1 else 4)
        else:
            raise ValueError("Unexpected ONNX wire format")
        if not field or stop > end:
            raise ValueError("Invalid ONNX field")
        yield field, wire, start, pos, stop
        pos = stop


def message(field, data):
    return varint(field * 8 + 2) + varint(len(data)) + data


def entry(key, value):
    return message(13, message(1, key.encode()) + message(2, str(value).encode()))


def external_graph(path):
    stats = [0, 0]
    def rewrite(data, start, end, level):
        out = bytearray()
        # ModelProto.graph, GraphProto.initializer, TensorProto.raw_data
        target = (7, 5, 9)[level]
        entries = fields(data, start, end)
        if level == 2:
            entries = list(entries)
            if not any(t == 9 and e - p >= 4096 for t, _, _, p, e in entries):
                return data[start:end]
        for tag, wire, origin, p, stop in entries:
            if level == 2 and tag == 14 and wire == 0 and data[p:stop] == b"\x00":
                continue
            if level == 2 and tag in (13, 14):
                raise ValueError("Expected embedded initializers only")
            if tag != target:
                out.extend(data[origin:stop])
            elif wire != 2:
                raise ValueError("Invalid ONNX field type")
            elif level < 2:
                out.extend(message(tag, rewrite(data, p, stop, level + 1)))
            elif stop - p >= 4096:
                stats[0] += 1
                stats[1] += stop - p
                out.extend(entry("location", "weights.bin"))
                out.extend(entry("offset", p))
                out.extend(entry("length", stop - p))
                out.extend(b"\x70\x01")  # TensorProto.data_location = EXTERNAL
            else:
                out.extend(data[origin:stop])
        return out
    with path.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
        result = bytes(rewrite(data, 0, len(data), 0))
    if stats != [256, 245405184] or hashlib.sha256(result).hexdigest() != (
            "2a9c93a96766b72a56c382aac3ec6dca2ff8aaed7261045716d1c07d49537746"):
        raise ValueError("Unexpected ONNX initializer layout")
    return result
