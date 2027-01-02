"""Sample only this benchmark's own process tree on macOS.
Report sampled RSS and physical footprint, not a guaranteed upper bound.
CPU milliseconds are accumulated from per-process Mach absolute times.
"""
import ctypes as C
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import time

if platform.system() != 'Darwin':
    raise SystemExit('Process sampling is macOS-only. Run bench.cjs directly on other systems.')
lib=C.CDLL('/usr/lib/libproc.dylib')
mach=C.CDLL('/usr/lib/libSystem.B.dylib')
tb=(C.c_uint32*2)()
assert mach.mach_timebase_info(C.byref(tb))==0
ratio=tb[0]/tb[1]/1e6

def children(parent):
    arr=(C.c_int*256)()
    n=lib.proc_listchildpids(parent,C.byref(arr),C.sizeof(arr))
    for pid in arr[:max(0,n)]:
        if pid>0:
            yield pid
            yield from children(pid)

def sample(root,cpu):
    memory=footprint=processes=0
    for pid in (root,*children(root)):
        usage=(C.c_uint64*24)()
        if lib.proc_pid_rusage(pid,1,C.byref(usage))==0:
            cpu[pid,usage[10]]=(usage[2]+usage[3])*ratio
            memory+=usage[8]
            footprint+=usage[9]
            processes+=1
    return [round(time.time()*1000),processes,round(memory/1048576,1),round(footprint/1048576,1),round(sum(cpu.values()),2)]

def main():
    out=Path(os.environ['CUEPROOF_QA_DIR'])
    out.mkdir(exist_ok=True,parents=True)
    task=subprocess.Popen(sys.argv[1:])
    cpu={}
    rows=[]
    load=[]
    try:
        while task.poll() is None:
            rows.append(sample(task.pid,cpu))
            # System-wide context only. Never inspect unrelated workloads.
            if not load or rows[-1][0]-load[-1][0]>=30000:
                load.append([rows[-1][0],round(os.getloadavg()[0],2)])
            time.sleep(0.20)
    finally:
        if task.poll() is None:
            task.terminate()
            task.wait()
        summary=dict(interval_s=0.2,exit=task.returncode,elapsed_s=(rows[-1][0]-rows[0][0])/1000,
                     peak_rss_mib=max(r[2] for r in rows),peak_phys_mib=max(r[3] for r in rows),
                     cpu_ms=rows[-1][4],processes=max(r[1] for r in rows))
        print('Sampled process tree',summary,flush=True)
        (out/'resources.json').write_text(json.dumps(dict(summary=summary,load_1m=load,
            columns=['unix_ms','process_count','rss_mib','phys_mib','cpu_ms'],samples=rows))+'\n')
    raise SystemExit(task.returncode)
if __name__=='__main__':
    main()
