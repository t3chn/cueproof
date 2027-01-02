"""Optional measurements of a single browser test and its descendants.

Peaks sum resident memory across processes. Shared pages can count multiple
times. CPU time excludes children that start and exit between observations.
No process list, command line, machine name or recording leaves the test.
"""
import json
import math
import os
from pathlib import Path
import sys
import time

import psutil


def measure(task):
    cpu, samples = {}, []
    missed = 0
    while task.poll() is None:
        rss = count = 0
        at = round(time.time() * 1000)
        try:
            children = task.children(recursive=True)
        except psutil.NoSuchProcess:
            break
        for process in [task, *children]:
            try:
                with process.oneshot():
                    key = process.pid, process.create_time()
                    times = process.cpu_times()
                    memory = process.memory_info()
                cpu[key] = times.user + times.system
                rss += memory.rss
                count += 1
            except psutil.NoSuchProcess:
                continue
            except psutil.AccessDenied:
                missed += 1
        samples.append((at, count, rss, sum(cpu.values())))
        time.sleep(0.2)
    return samples, missed


def summarize(out, samples, missed):
    read = lambda f: json.loads((out / f).read_bytes())
    report = read("metrics.json")
    trials = report["tests"]
    longer = [r for r in trials if r["file"].endswith("-speech.wav")]
    assert len(longer) == 2
    updates = []
    cpu = elapsed = 0
    for trial in longer:
        t0, ms = trial["start"], trial["elapsed"]
        elapsed += ms
        before = min(samples, key=lambda row: abs(row[0] - t0))
        after = min(samples, key=lambda row: abs(row[0] - t0 - ms))
        assert max(abs(before[0] - t0), abs(after[0] - t0 - ms)) < 1000
        cpu += after[3] - before[3]
        updates.extend(r[0] for r in read(trial["id"] + ".json")["ms"])
    updates.sort()
    assert len(updates) >= 10 and elapsed > 0 and cpu > 0
    return dict(mode=out.name, samples=len(samples), accessDenied=missed,
                peakSessionRssMiB=round(max(r[2] for r in samples) / 2**20, 1),
                cpuLongMs=round(cpu * 1000), elapsedLongMs=elapsed,
                progressCount=len(updates), progressP50Ms=updates[math.ceil(len(updates) * .5) - 1],
                progressP95Ms=updates[math.ceil(len(updates) * .95) - 1],
                domMs=round(report["document"]), firstMs=trials[0]["elapsed"],
                reviewMs=[t["auditMs"] for t in longer], exportMs=[t["exportMs"] for t in longer])


def main():
    assert psutil.__version__ == "7.1.3"
    out = Path(os.environ["CUEPROOF_QA_DIR"])
    task = psutil.Popen(["node", "web/tests/bench.cjs"])
    try:
        data, missed = measure(task)
    finally:
        code = task.wait()
    if code:
        sys.exit(code)
    summary = summarize(out, data, missed)
    (out / "resources.json").write_text(json.dumps(dict(summary=summary, samples=data),
                                                     indent=2) + "\n", encoding="utf-8")
    print("QA RESOURCES", json.dumps(summary), flush=True)


if __name__ == "__main__":
    main()
