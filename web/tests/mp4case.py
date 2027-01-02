"""Small MP4 fixture helpers, restricted to outputs of the local encoder."""
import struct

def boxes(data):
    pos=0
    while pos<len(data):
        length,kind=struct.unpack_from('>I4s',data,pos)
        assert 8<=length<=len(data)-pos
        yield kind,data[pos+8:pos+length]
        pos+=length

def box(kind,body):
    return struct.pack('>I4s',len(body)+8,kind)+body

def relocate(data,translate):
    # Both audio and video have to use full-width chunk positions.
    result=bytearray()
    for kind,body in boxes(data):
        if kind in (b'moov',b'trak',b'mdia',b'minf',b'stbl'):
            body=relocate(body,translate)
        elif kind==b'stco':
            count=struct.unpack_from('>I',body,4)[0]
            assert len(body)==8+4*count
            offsets=struct.unpack_from(f'>{count}I',body,8)
            body=body[:8]+struct.pack(f'>{count}Q',*(translate(x) for x in offsets))
            kind=b'co64'
        else:
            assert kind!=b'co64'
        result.extend(box(kind,body))
    return bytes(result)
