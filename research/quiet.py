"""Postprocess native word clocks. Consume only local PCM and blind ASR words."""
import json
from pathlib import Path
import sys
import numpy as np

root=Path('target/corpus')
def islands(x, ratio, minimum,contrast=40):
    # Robust 20 ms energy envelope. Require sustained activity on both
    # sides of a gap to avoid treating one click as the start of a phrase.
    frames=len(x)//320
    if frames<15:return []
    energy=np.mean(x[:frames*320].astype('f4').reshape(-1,320)**2,axis=1)
    lo,hi=np.percentile(energy,[10,95],method='lower')
    if hi<1 or lo*contrast>hi:return []
    gate=min(hi*.025,max(lo*6,hi*ratio))
    active=np.flatnonzero(np.convolve((energy>gate).astype(int),np.ones(5),mode='same')>=3)
    if not len(active):return []
    grouped=np.split(active,np.flatnonzero(np.diff(active)>minimum)+1)
    return [(max(0,(a[0]-3)*.02),(a[-1]+5)*.02) for a in grouped if a[-1]-a[0]>=10]

def retime(words,spans,base,mode=0):
    i=0
    for k,(l,r) in enumerate(spans):
        j=i
        mid=base+(r+spans[k+1][0])/2 if k+1<len(spans) else float('inf')
        while j<len(words) and (words[j]['start']+words[j]['end'])/2<mid:
            j+=1
        if j>i:
            first=words[i]['start']
            last=words[j-1]['end']
            length=last-first
            a=l+base-first
            b=last-(r+base)
            a=a if .08<a<1.10 else 0
            b=b if .08<b<1.10 else 0
            # A quiet answer at a different microphone can consist of
            # several recognized words below the local energy threshold.
            if mode and j-i>=mode:
                if words[i+mode-1]['end']<=l+base:a=0
                if words[j-mode]['start']>=r+base:b=0
            if (a or b) and length-a-b>max(.25,.45*length):
                window=min(length,max(2.,2.*(a+b)))
                for word in words[i:j]:
                    for key in ['start','end']:
                        x=word[key]
                        value=x+a*max(0,1-(x-first)/window)-b*max(0,1-(last-x)/window)
                        word[key]=round(float(value),3)
        i=j


def run(group,tag,ratio,threshold,mode=0):
    lang,split=group.split('-')
    path=Path('target/desktop')/('ru-90.pcm' if lang=='ru' else 'en-42.pcm') if split=='film' else root/(group+'.pcm')
    pcm=np.memmap(path,mode='r',dtype='<i2')
    src=(root/(group+'-bias.jsonl')).read_text()
    start=0
    with (root/(group+'-'+tag+'.jsonl')).open('w') as out:
        for line in src.splitlines():
            res=json.loads(line)
            end=res['through']
            spans=islands(pcm[round(start*16000):round(end*16000)],ratio,threshold,256 if mode==5 else 40)
            if spans:
                # Activity correction needs a sufficiently quiet background.
                chunk=pcm[round(start*16000):round(end*16000)].astype('f4')
                energy=np.mean(chunk[:len(chunk)//320*320].reshape(-1,320)**2,axis=1)
                lo,hi=np.percentile(energy,[10,95],method='lower')
                protect=(2 if (mode==3 and lo*256>hi or mode==4 and lo>160**2) else 0) if mode>2 else mode
                for words in ['words','formatted']:
                    retime(res['result'].get(words,[]),spans,start,protect)
            print(json.dumps(res,ensure_ascii=False),file=out)
            start=end

if __name__=='__main__':
    for group in sys.argv[1:]:
        for k in [1,2,3,4,5]: run(group,'protect'+str(k),.001,20,k)
        for tag,ratio,minimum in [('quiet',.004,24),('low',.001,20),('wide',.002,40),('tight',.008,20)]:
            run(group,tag,ratio,minimum)
