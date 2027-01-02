"""Build a reproducible listening check from the CC BY 4.0 Google FLEURS dev sets.
Run research/corpora.py ru-dev en-dev first. No network calls or user media here.
"""
import argparse
import array
import hashlib
import json
from pathlib import Path
import struct
import sys
import tarfile
import wave

sys.path.insert(0, str(Path("research").resolve()))
from corpora import SOURCES

def digest(f):
    with f.open("rb") as fobj:
        return hashlib.file_digest(fobj, "sha256").hexdigest()

def make(source, output, lang, split):
    start, count = {"first": (0, 48), "holdout": (48, 96), "remaining": (144, 5)}[split]
    region, size, expected, tsize, ref = SOURCES[lang+"-dev"]
    tsv = (source / (region+"-dev.tsv")).read_bytes()
    assert len(tsv) == tsize
    assert hashlib.sha1(f"blob {tsize}\0".encode()+tsv).hexdigest() == ref
    archive = source / (region+"-dev.tar.gz")
    assert archive.stat().st_size == size and digest(archive) == expected
    rows = [line.split("\t") for line in tsv.decode().splitlines()]
    # Order all distinct prompts by a stable recording digest. Exclude
    # the built-in example. Do not select based on model output or loudness.
    rows.sort(key=lambda r: hashlib.sha256(r[1].encode()).digest())
    chosen = {}
    for row in rows:
        if row[0] != "1548":
            chosen.setdefault(row[0],row)
        if len(chosen) == start + count:
            break
    chosen = dict(list(chosen.items())[start:])
    assert len(chosen) == count
    names = {row[1] for row in chosen.values()}
    recordings = {}
    with tarfile.open(archive,"r|gz") as tar:
        for entry in tar:
            key = Path(entry.name).name
            if entry.isfile() and key in names:
                data = tar.extractfile(entry).read()
                assert data[8:12] == b"WAVE" and struct.unpack_from("<HHI",data,20) == (3,1,16000)
                start = data.index(b"data")+8
                n = struct.unpack_from("<I",data,start-4)[0]
                samples = array.array("f",data[start:start+n])
                if sys.byteorder == "big":
                    samples.byteswap()
                pcm = array.array("h",(min(32767,max(-32768,round(x*32768))) for x in samples))
                if sys.byteorder == "big":
                    pcm.byteswap()
                recordings[key] = pcm.tobytes()
    assert len(recordings) == len(chosen)
    tests = [("minute",8),("long",48)] if split == "first" else [(split, count)]
    for kind,count in tests:
        name = output / (lang+"-"+kind+".wav")
        reference = []
        with wave.open(str(name),"wb") as w:
            w.setparams((1,2,16000,0,"NONE","not compressed"))
            for identity,key,original,normal,_,samples,_ in list(chosen.values())[:count]:
                data = recordings[key]
                assert len(data)==int(samples)*2
                start = w.tell()/16000
                w.writeframes(data)
                reference.append(dict(id=identity,file=key,text=original,normalized=normal,
                                      start=start,end=w.tell()/16000))
                w.writeframes(bytes(12800))
            duration = w.tell()/16000
        receipt = dict(source=expected,file=name.name,seconds=duration,sha256=digest(name),rows=reference)
        name.with_suffix(".json").write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+"\n")
        print(name.name,duration,receipt["sha256"],flush=True)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("languages",choices=["ru","en"],nargs="+")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--holdout", dest="split", action="store_const", const="holdout",
                       help="Use the next 96 distinct prompts per language")
    group.add_argument("--remaining", dest="split", action="store_const", const="remaining",
                       help="Use the last five prompts per language as a separate smoke test")
    parser.set_defaults(split="first")
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True,parents=True)
    for language in args.languages:
        make(args.source,args.output,language,args.split)
