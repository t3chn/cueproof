"""Compare exported UI subtitles, raw words and timings on the same recordings."""
import argparse
from collections import Counter
import difflib
import json
import math
from pathlib import Path
import re

def read(path):
    return json.loads(path.read_text(encoding="utf8"))

def words(text):
    text=text.casefold().replace("ё","е").replace("'","").replace("’","")
    return re.findall(r"[^\W_]+",text)

def edit_distance(a,b):
    prev=list(range(len(b)+1))
    for i,x in enumerate(a,1):
        row=[i]
        for j,y in enumerate(b,1):
            row.append(min(prev[j]+1,row[-1]+1,prev[j-1]+(x!=y)))
        prev=row
    return prev[-1]

def stats(numbers):
    if not numbers:
        return {}
    vals=sorted(numbers)
    def q(p):
        return round(vals[math.ceil(p*len(vals))-1],3)
    return dict(n=len(vals),p50=q(.5),p95=q(.95),max=q(1))

def texts(folder,test):
    data=read(folder/(test["id"]+".json"))
    cues=(folder/(test["id"]+".srt")).read_text(encoding="utf-8-sig").strip().split("\n\n")
    output=[" ".join(c.splitlines()[2:]) for c in cues]
    return data,words(" ".join(w[0] for w in data["words"])),words(" ".join(output))

def aligned_times(ref,actual):
    a,b=ref["words"],actual["words"]
    seq=difflib.SequenceMatcher(None,[w[0] for w in a],[w[0] for w in b],autojunk=False)
    offsets=[]
    for i,j,n in seq.get_matching_blocks():
        for k in range(n):
            offsets.append(round(max(abs(a[i+k][h]-b[j+k][h]) for h in [1,2])*1000,3))
    return dict(start_or_end_ms=stats(offsets),changed=sum(v>0.1 for v in offsets),
                over_250_ms=sum(v>250 for v in offsets),exact_pairs=sum(v<=0.1 for v in offsets))

def scores(target,hyp):
    errors=edit_distance(target,hyp)
    return dict(errors=errors,n=len(target),wer=round(100*errors/len(target),3))

def analyze(args):
    reference=read(args.reference/"metrics.json")["tests"]
    observed=read(args.run/"metrics.json")["tests"]
    rows=[]
    for test in observed:
        if "error" in test:
            rows.append(test)
            continue
        old=next(t for t in reference if t["file"]==test["file"])
        assert old["sha256"]==test["sha256"]
        target=args.media/(Path(test["file"]).stem+".json")
        base,a,suba=texts(args.reference,old)
        new,b,subb=texts(args.run,test)
        row=dict(file=test["file"],sha256=test["sha256"],native_ms=old["elapsed"],actual_ms=test["elapsed"],
                 slowdown=round(test["elapsed"]/old["elapsed"],3),windows=test["windows"],duration=test["duration"],
                 raw_changes=edit_distance(a,b),srt_changes=edit_distance(suba,subb),
                 byte_equal=old["srt"]==test["srt"],native_cues=old["cues"],test_cues=test["cues"],
                 check=[old.get("matched"),test.get("matched")],times=aligned_times(base,new),
                 window_ms=stats([m[0] for m in new["ms"]]))
        if target.exists():
            metadata=read(target)
            row["audio_seconds"]=metadata["seconds"]
            row["rtf"]=round(test["elapsed"]/1000/metadata["seconds"],4)
            for label,key,ref_words,hyp in [("display","text",suba,subb),("raw","normalized",a,b)]:
                gold=words(" ".join(r[key] for r in metadata["rows"]))
                row[label]=dict(native=scores(gold,ref_words),actual=scores(gold,hyp))
        rows.append(row)
    print(json.dumps(rows,indent=2))
if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    for item in ["media","reference","run"]:
        cli.add_argument(item,type=Path)
    analyze(cli.parse_args())
