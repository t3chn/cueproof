"""Static link for the single, reviewed WASM distribution of ORT Web 1.23.2.

The original module stays intact in the HTML. The browser picks at most one
overlay and applies it to a fresh buffer after numerical and feature tests.
"""
import base64
from hashlib import sha256


RUNTIME = '45eaee27761ad883742a8d4b8fce1538d60ce43b51adf1726fafccc59b8c1a15'
# No calls, global references, data segments or relocations in either leaf.
# Reject a compiler change until the new disassembly and ABI have been checked.
LEAVES = {
    'gemm': (7, 15, '66580a544e6119233db7a1e4fd973c866b7e78b28bb5d8363ae2a6d6f84823af'),
    'narrow': (7, 15, '148289320a42f062458ff97635d0e2943f19fa5408336b69b2fb48d51f2dd7b1'),
    'wide': (7, 15, '39645a46ce285c6d369ed047b08df706d5a2ff6405418a5005d79b8597b57e7a'),
    'gather': (3, 5, 'bc58d7ed833028f81e36022b6a5206613dff9db62472cbc69e73b1905b185090'),
}
IMPORTS = 52
GEMM, GATHER = 6136, 6062


def encoded(n):
    out = bytearray()
    while n > 127:
        out.append(128 | (n & 127))
        n >>= 7
    out.append(n)
    return bytes(out)


def read_u32(data, pos):
    value = 0
    for shift in range(0, 35, 7):
        b = data[pos]
        pos += 1
        value |= (b & 127) << shift
        if b < 128 and value < 2 ** 32:
            return value, pos
    raise ValueError('Invalid Wasm length')


def record(data):
    return encoded(len(data)) + data


def sections(blob):
    if blob[:8] != b'\0asm\1\0\0\0':
        raise ValueError('Invalid Wasm header')
    pos = 8
    result = {}
    while pos < len(blob):
        kind = blob[pos]
        size, start = read_u32(blob, pos + 1)
        if kind in result or start + size > len(blob):
            raise ValueError('Unexpected Wasm layout')
        result[kind] = (pos + 1, start, start + size)
        pos = start + size
    return result


def bodies(blob, start, end):
    count, pos = read_u32(blob, start)
    for i in range(count):
        size, first = read_u32(blob, pos)
        if first + size > end:
            raise ValueError('Invalid function size')
        yield i, pos, first, first + size
        pos = first + size
    if pos != end:
        raise ValueError('Unexpected Wasm code length')


def leaf(module, name):
    arity, _, digest = LEAVES[name]
    table = sections(module)

    def section(k):
        _, start, end = table[k]
        return module[start:end]

    signature = b'\1\x60' + encoded(arity) + b'\x7f' * arity + b'\1\x7f'
    if (set(table) != {1, 3, 5, 6, 7, 10} or section(1) != signature
            or section(3) != b'\1\0'):
        raise ValueError('Unexpected Wasm ABI for ' + name)
    (_, _, first, end), = bodies(module, *table[10][1:])
    body = module[first:end]
    if sha256(body).hexdigest() != digest:
        raise ValueError('Unreviewed Wasm body for ' + name)
    return body


def locals_(*indices):
    return b''.join(b'\x20' + encoded(i) for i in indices)


def dispatch(index):
    # MLAS has already reserved scratch at this point. If gemm returns
    # true, run the original optional output processor on the full range,
    # restore the 16-byte stack frame and return. Otherwise fall through.
    gemm = (
        locals_(0, 1, 2, 3, 4, 5)
        + bytes.fromhex('23 01 28 02') + encoded(472)  # thread-local scratch
        + b'\x10' + encoded(index)
        + bytes.fromhex('04 40 20 01 28 02 24 22 07 04 40')  # if (processor)
        + locals_(7, 1) + bytes.fromhex('28 02 1c')  # this, data.C
        + locals_(2, 4, 3, 5, 1) + bytes.fromhex('28 02 20')  # row, col, M, N, ldc
        + bytes.fromhex('20 07 28 02 00 28 02 00 11 0c 00 0b')  # vtable call, type 12
        + bytes.fromhex('20 0e 41 10 6a 24 00 0f 0b')  # restore and return
    )
    gather = locals_(0, 1, 2) + b'\x10' + encoded(index + 1) + bytes.fromhex('04 40 0f 0b')
    return {GEMM: (bytes.fromhex('20 01 28 02 20 21 28 20 01 28 02 1c 21 0a'), gemm),
            GATHER: (bytes.fromhex('02 40 20 01 28 02 00 22 01 20 02'), gather)}


def baseline_probe(runtime):
    """Time the unmodified inner MLAS loop using fixed, private test memory.

    This benchmark runs only on generated arrays. It has no imports or model
    data. Use a preset scratch buffer instead of ORT's per-thread allocator.
    Keep the local numbers and the original optional callback ABI.
    """
    if sha256(runtime).hexdigest() != RUNTIME:
        raise ValueError('Unsupported ORT Web binary')
    layout = sections(runtime)
    (_, _, start, end), = (entry for entry in bodies(runtime, *layout[10][1:])
                           if entry[0] + IMPORTS == GEMM)
    body = runtime[start:end]
    if sha256(body).hexdigest() != 'c712460a9dd3b7bb2c242cc39203cd507fb5771799af7db754a2977cf2f27f5c':
        raise ValueError('MLAS probe source changed')
    anchor = dispatch(0)[GEMM][0]
    epilogue = bytes.fromhex('20 0e 41 10 6a 24 00 0b')
    if body.count(anchor) != 1 or not body.endswith(epilogue):
        raise ValueError('Unexpected MLAS stack layout')
    loop = body[body.index(anchor):-len(epilogue)]
    # The stand-alone test reserves bytes 384..399 for the stack frame
    # and puts the scratch address at offset 472 of its own memory.
    # Type 1 describes the processor callback, which is null in this test.
    for before, after in [('23 01 21 07', '41 00 21 07'), ('11 0c 00', '11 01 00')]:
        if loop.count(bytes.fromhex(before)) != 1:
            raise ValueError('Unexpected MLAS benchmark dependency')
        loop = loop.replace(bytes.fromhex(before), bytes.fromhex(after))
    # Argument 6 replaces one i32 local. The original body assigns it before use.
    prefix = bytes.fromhex('02 55 7f 0d 7b 41 00 20 06 36 02 d8 03 41 80 03 21 0e')
    code = prefix + loop + bytes.fromhex('41 01 0b')
    params = b'\x60\x07' + b'\x7f' * 7
    parts = {
        1: b'\x02' + params + b'\x01\x7f' + params + b'\x00',
        3: b'\x01\x00',
        4: b'\x01\x70\x00\x00',
        5: b'\x01\x00\x10',
        7: b'\x02\x06memory\x02\x00\x04gemm\x00\x00',
        10: b'\x01' + record(code),
    }
    return runtime[:8] + b''.join(bytes([k]) + record(v) for k, v in parts.items())


def link(runtime, directory, variant='gemm'):
    if variant not in ('gemm', 'narrow', 'wide', 'mlas'):
        raise ValueError('Unknown kernel')
    if sha256(runtime).hexdigest() != RUNTIME:
        raise ValueError('Unsupported ORT Web binary')
    table = sections(runtime)
    count, _ = read_u32(runtime, table[3][1])
    # To retain the stock matrix path, add only the Gather leaf. The
    # callback in dispatch normally points to the second added function.
    if variant == 'mlas':
        insertions = {GATHER: dispatch(IMPORTS + count - 1)[GATHER]}
        names = ('gather',)
    else:
        insertions = dispatch(IMPORTS + count)
        names = (variant, 'gather')
    modules = {key: (directory / (key + '.wasm')).read_bytes() for key in names}
    extra = {
        3: b''.join(encoded(LEAVES[name][1]) for name in modules),
        10: b''.join(record(leaf(data, name)) for name, data in modules.items()),
    }
    edits = []
    for i, pos, start, end in bodies(runtime, *table[10][1:]):
        if i + IMPORTS not in insertions:
            continue
        anchor, code = insertions.pop(i + IMPORTS)
        if runtime.count(anchor, start, end) != 1:
            raise ValueError('Missing ORT dispatch point')
        at = runtime.index(anchor, start, end)
        edits.append((pos, start - pos, encoded(end - start + len(code))))
        edits.append((at, 0, code))
    if insertions:
        raise ValueError('Missing ORT function')
    # Existing function indices, indirect calls and table entries stay fixed.
    code_growth = sum(len(data) - removed for _, removed, data in edits)
    for tag, suffix in extra.items():
        pos, start, end = table[tag]
        old_count, body = read_u32(runtime, start)
        if old_count != count:
            raise ValueError('Wasm function/code count mismatch')
        length = end - start + len(suffix)
        if tag == 10:
            length += code_growth
        edits.append((pos, body - pos, encoded(length) + encoded(count + len(modules))))
        edits.append((end, 0, suffix))
    def b64(data):
        return base64.b64encode(data).decode('ascii')
    out, offset = bytearray(), 0
    for pos, removed, data in sorted(edits):
        out.extend(runtime[offset:pos])
        out.extend(data)
        offset = pos + removed
    out.extend(runtime[offset:])
    return dict(stock=RUNTIME, fast=sha256(out).hexdigest(), size=len(out),
                probe=b64(baseline_probe(runtime) if variant == 'mlas' else modules[variant]),
                edits=[(p, n, b64(d)) for p, n, d in sorted(edits)])
