"""Audit text review and provider evidence. Run from the project root with Python 3.11+."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
from statistics import median
import subprocess
import zipfile

from verify_desktop import check_archives, check_sources, digest
from verify_priority import check_common

RESEARCH = Path("research")
WORK = Path("target/connectors")
TRIAGE = Path("target/triage")
RECEIPT = RESEARCH / "2026-12-28-connectors.json"


def read(path):
    return json.loads(path.read_bytes())


def snapshot(data, path):
    manifest = "".join(f"{v}  {k}\n" for k, v in sorted(data["sourceFiles"].items()))
    assert hashlib.sha256(manifest.encode()).hexdigest() == data["sourceManifestSha256"]
    inputs = data["sourceFiles"] | data["researchSources"]
    with zipfile.ZipFile(path) as files:
        assert sorted(files.namelist()) == sorted(inputs)
        for name, expected in inputs.items():
            assert hashlib.sha256(files.read(name)).hexdigest() == expected, name
    print("Frozen source manifest", data["sourceManifestSha256"])


def check_text(data):
    trained = data["trained"]
    assert trained["hash"] == data["sourceFiles"]["gui/text-weights.js"]
    assert {k: t["cues"] for k, t in trained["training"].items()} == {"ru": 1131, "en": 1041}
    audit = data["audit"]
    for module, sha in audit["pins"].items():
        assert data["sourceFiles"]["gui/" + module + ".js"] == sha
    ratings = read(RESEARCH / "2026-12-28-text-listening.json")
    for key, group in audit["sets"].items():
        marks = "".join(ratings[key]["ratings"].split())
        rows = group["sampled"]
        assert group["digest"] == ratings[key]["digest"]
        assert group["order"] == ratings[key]["order"]
        assert len(rows) == group["n"] == len(marks)
        assert len({json.dumps(r["id"]) for r in rows}) == len(rows)
        assert "".join(r["tag"] for r in rows) == marks
        assert sum(g["n"] for g in group["groups"].values()) == len(rows)
        for name, counts in group["groups"].items():
            distribution = Counter(r["tag"] for r in rows if r["group"] == name)
            assert sum(distribution.values()) == counts["n"] <= group["size"][name]
            for label in "ADENU":
                assert distribution[label] == counts[label]
    assert sum(g["n"] for g in audit["sets"].values()) == 144
    assert audit["sets"]["holdout-en"]["groups"]["text"]["D"] == 7
    assert audit["sets"]["holdout-ru"]["groups"]["text"]["D"] == 0
    local = data["quality"]
    for key, result in local["natural"].items():
        groups = result["groups"]
        def n(g):
            return groups[g]["n"]
        assert n("priority") + n("new") + n("neither") == n("all")
        assert n("both") + n("new") == n("check")
        assert n("both") + n("onlyPriority") == n("priority")
        coverage = data["clips"][key]
        assert n("new") == coverage["rows"] and n("priority") == coverage["preserved"]
        assert 0 < coverage["after"] < coverage["before"] and coverage["outside"] == 0
    assert sum(c["highlighted"] for c in data["clips"].values()) == 492
    f = local["natural"]["film-en"]["groups"]
    assert f["priority"] == dict(n=337, A=32, N=10, D=100, U=29, E=166)
    assert (f["all"]["n"], f["both"]["n"], f["onlyPriority"]["D"]) == (1631, 290, 5)
    missing = audit["sets"]["film-en"]["groups"]["text"]
    before = Counter(f["new"])
    total = before.pop("n")
    assert total == 45 and total - sum(before.values()) == missing["n"] == 34
    after = before + Counter(missing)
    assert after.pop("n") == 34 and sum(after.values()) == total
    assert after == dict(D=16, A=8, N=2, E=16, U=3)
    assert data["sensitivity"]["holdout"]["one-letter"] == dict(n=18, A=2, N=7, D=1, E=1, unrated=7)
    for lang, cues in (("ru", 1465), ("en", 1704)):
        probes = local["probes"][lang]
        assert probes["overlap"] == 0 and probes["cues"] == cues
        for table in probes["groups"].values():
            def n(group):
                return table.get(group, {}).get("n", 0)
            assert n("priority") + n("new") + n("neither") == n("all")
            assert n("both") + n("new") == n("check")
    print("144 listening judgments, 337 main and 45 additional findings, 492 highlighted words covered")


def check_contribution(data):
    extra = data["contribution"]["natural"]
    size = sum(t["extra"]["weight"]["n"] for t in extra.values())
    assert size == 43
    film = extra["film-en"]
    assert film["extraByAction"]["clipped"] == dict(n=15, D=13, A=1, E=1)
    assert film["extra"]["rule"]["D"] == 16
    assert film["extra"]["weight"] == dict(n=8, E=7, A=1)
    ablation = data["ablation"]
    reference = read(RESEARCH / "2026-12-28-contribution-listening.json")
    assert ablation["meta"] == reference["meta"]
    assert reference["items"] == ablation["keys"]
    serial = json.dumps(reference["items"], ensure_ascii=False, separators=(",", ":")).encode()
    assert hashlib.sha256(serial).hexdigest() == ablation["meta"]["order"]
    marks = "".join(reference["ratings"].split())
    assert len(marks) == len(reference["items"]) == 90
    for role, group in ablation["counts"].items():
        actual = Counter(m for m, item in zip(marks, reference["items"]) if item["kind"] == role)
        assert sum(actual.values()) == group["n"] == 30
        assert dict(actual, n=30) == group
    assert ablation["counts"]["rule"]["D"] == 24
    assert ablation["counts"]["other"]["D"] == 5
    assert ablation["overall"] == dict(D=2, A=17, E=24)
    assert [i for i, (tag, row) in enumerate(zip(marks, reference["items"]), 1)
            if tag == "D" and row["kind"] == "weight"] == [53, 61]
    learned = 0
    for lang, trials in data["contribution"]["synthetic"].items():
        for key, r in trials.items():
            assert r["n"] == r["primary"] + r["rule"] + r["weight"] + r["other"]
            expected = data["quality"]["probes"][lang]["groups"][key]
            assert r["weight"] + r["rule"] == expected.get("new", {}).get("n", 0)
            learned += r["weight"]
    assert learned == 33
    print("90 additional listening judgments. Two of 43 score-only extra alerts concerned missing percentages.")


def check_continuous(data):
    cases = data["continuous"]
    browsers = {"chrome", "firefox", "webkit"}
    assert set(cases) == browsers
    for lang, changed in [("ru", [3, 11, 12]), ("en", [5, 6, 11])]:
        pcm, wave, exports = set(), set(), set()
        for browser, trial in cases.items():
            ui = trial["edits"][lang]
            video, repeat, control = trial["inputs"][lang]
            assert video == repeat and video["pcm"] and video["source"] == "webm"
            assert control["pcm"] and control["source"] == "wav"
            pcm.add(video["pcm"])
            wave.add((control["pcm"], control["words"], control["formatted"], control["decisions"]))
            exports.add(ui["fixed"])
            assert ui["video"] == video["file"] and ui["checked"] == changed
            assert ui["before"] == ([5] if browser == "chrome" and lang == "en" else [])
            assert ui["requests"] == video["requests"] > 0 and not ui["extraRequests"]
            assert int(ui["baseline"].split()[0]) == video["originalResult"]["matched"]
            assert int(ui["edited"].split()[0]) == video["planted"]["matched"]
            assert video["originalResult"]["matched"] - video["planted"]["matched"] == 3 - len(ui["before"])
            for source in [video, control]:
                flags = {v["line"] for v in source["planted"]["disputes"] if v["text"] == "check"}
                assert flags.issuperset(changed)
                probes = {p["idx"] for p in source["extra"] if p["note"] and p["note"]["text"] == "check"}
                assert probes == ({18} if lang == "ru" else {7})
        assert len(pcm) == 3 and len(wave) == 1 and len(exports) == 1
    print("Continuous WebM, deliberate edits and exports checked across 3 browsers. Control WAV input matched.")


def check_scale(data):
    runs = data["scale"]
    assert set(runs) == {"chrome", "firefox", "webkit"}
    assert len({r["subtitle"] for r in runs.values()}) == 1
    for r in runs.values():
        assert r["digest"] == data["fixture"]["wordHash"]
        assert r["cues"] == 11809 and r["selected"] == 3217
        assert 0 < r["preview"] <= 30 and not r["externalOrAsr"]
        assert 0 < r["cancelledAfter"] < r["selected"]
        assert min(r["scanMs"], r["previewMs"], r["resume"]["ms"], r["resume"]["maxFrame"]) > 0
    for name, counts in (("all", (1631, 816, 204)), ("primary", (337, 169, 43)), ("extra", (45, 23, 6))):
        group = data["requestCounts"][name]
        assert (group["rows"], group["2"], group["8"]) == counts
        assert group["readingBytes"] > 0
    print("11,809 short cues, 3,217 decisions, cancellation and retry in three browsers")


def joint_review(audit, ledger, modes=("paired", "eight")):
    """Match strategies on the exact 144 fresh pairs, without transcript data."""
    source = {}
    for name, group in audit["sets"].items():
        ordered = [{k: row[k] for k in ("id", "group", "action", "verdict")} for row in group["sampled"]]
        raw = json.dumps(ordered, ensure_ascii=False, separators=(",", ":")).encode()
        assert hashlib.sha256(raw).hexdigest() == group["order"]
        for index, row in enumerate(group["sampled"], 1):
            source[f"{name}/{index}"] = row
            assert (row["verdict"] == "check") == (row["group"] in ("text", "both"))
    assert len(source) == 144
    result = {}
    for mode in modes:
        votes = {}
        for batch in ledger["measurements"]:
            if batch["mode"] != mode:
                continue
            ids = batch["ids"]
            values = [None] * len(ids) if "error" in batch else batch["verdicts"]
            for key, vote in zip(ids, values, strict=True):
                if key in source:
                    assert key not in votes
                    votes[key] = vote
        assert votes.keys() == source.keys()
        metrics = {}
        for bucket, rows in (("all", source), ("en", {k: r for k, r in source.items() if "-en/" in k}),
                             ("ru", {k: r for k, r in source.items() if "-ru/" in k})):
            counts = {}
            for key, row in rows.items():
                main = row["group"] in ("main", "both")
                offline = row["verdict"] == "check"
                model = votes[key] == "check"
                local = main or offline
                for label, hit in {"total": True, "main": main, "offline": offline, "local": local,
                                    "model": model, "extra": model and not local,
                                    "combined": model or local, "missingReply": votes[key] is None}.items():
                    counts.setdefault(label, Counter())
                    if hit:
                        counts[label][row["tag"]] += 1
            assert counts["local"] + counts["extra"] == counts["combined"]
            metrics[bucket] = {k: dict(v) for k, v in counts.items()}
        result[mode] = metrics
    return result


def check_models(data):
    for key, counts in (("06", (9, 27, 51, 2, 10)), ("17", (14, 19, 16, 6, 11))):
        report = data["inference"][key]
        control = report["base"]["control"]["all"]
        test = report["base"]["hold"]["all"]
        assert report["adapters"]["valid"] == 12
        assert report["base"]["requests"] == 63 and report["mix"]["requests"] == 12
        assert control["important"] == 14 and control["noise"] == 10
        assert test["important"] == 43 and test["noise"] == 57
        assert (control["flagged"], test["flagged"], test["falseAlarm"], report["changes"],
                report["adapters"]["both"]) == counts
    alone = data["inference"]["17"]["single"]
    assert alone["requests"] == 124 and alone["hold"]["all"]["unratedNoise"] == 1
    pairs = data["paired"]
    assert len(pairs["omitted"]) == 24 and sum(r["significant"] for r in pairs["omitted"]) == 20
    for key, hit, alarm in (("main", 13, 13), ("offline", 22, 13), ("q06", 13, 47),
                            ("q17", 12, 13), ("offline06", 23, 48), ("offline17", 23, 23),
                            ("mainOrOffline", 22, 15)):
        assert pairs["real"]["all"][key] == dict(important=23, noise=53, flagged=hit, falseAlarm=alarm)
    assert pairs["control"]["all"]["offline"] == dict(important=14, noise=10, flagged=14, falseAlarm=1)
    assert pairs["recovered"] == dict(eligible=10, flagged=9)
    print("Two local models, 24 protocol checks, 24 control and 100 listening cases, 76 exact pairs")


def check_independent(data):
    ledger = read(RESEARCH / "2026-12-28-llama.json")
    report = data["independent"]
    config = data["localModels"]["independent"]
    assert config["weightsSha256"] == data["localModels"]["models"][1]["sha256"]
    assert config["version"] == "b13368" and config["host"] == "127.0.0.1"
    assert len(ledger["probe"]) == len(report["probe"]) == 8
    for request, row in zip(ledger["probe"], report["probe"], strict=True):
        assert request["found"] and request["structured"]
        assert row[:2] == [request["id"], request["language"]]
        assert row[2] == (request["error"] if request.get("error") else "/".join(request["verdicts"]))
    assert [r["lang"] for r in ledger["ui"]] == ["ru", "en"]
    for result in ledger["ui"]:
        assert result["displayed"] == 2 and [len(v) for v in result["verdicts"]] == [2, 2]
    cases = ledger["measurements"]
    assert len(cases) == 230 and sum(len(r["ids"]) for r in cases) == 650
    for mode, n, size in [("paired", 136, 268), ("eight", 36, 268), ("plain", 12, 24), ("follow", 46, 90)]:
        items = [s for s in cases if s["mode"] == mode]
        assert len(items) == report[mode]["requests"] == n
        assert len({i for s in items for i in s["ids"]}) == size
        assert sum(s["ms"] for s in items) == report[mode]["ms"]
        assert sum(bool(s.get("error")) for s in items) == report[mode]["errors"]
        for row in items:
            assert set(row) <= {"mode", "code", "ids", "ms", "verdicts", "error"}
            if "error" in row:
                assert "verdicts" not in row
            else:
                assert len(row["ids"]) == len(row["verdicts"])
                assert set(row["verdicts"]) <= {"check", "match", "asr", "uncertain"}
    assert report["runtimeEffect"]["n"] == 124 and report["batchEffect"]["n"] == 268
    assert joint_review(data["audit"], ledger) == data["jointReview"]
    for mode in ("paired", "eight"):
        combined = data["jointReview"][mode]["all"]
        assert combined["total"] == dict(D=34, A=37, N=20, E=43, U=10)
        assert combined["local"] == dict(D=30, A=23, N=17, E=25, U=8)
        g = report[mode]["groups"]["fresh"]["all"]
        model = Counter(combined["model"])
        assert model["D"] == g["flagged"] and model["A"] + model["N"] == g["falseAlarm"]
        assert 144 - sum(combined["missingReply"].values()) == g["valid"]
    print("Second local runtime. 8 protocol checks, 2 UI runs and 230 requests for 650 pair decisions")


def combined_models(audit, reference, reordered):
    """Post-hoc union on exactly the fresh pairs, not a provider fallback."""
    votes = {}
    for mode, ledger in (("paired", reference), ("eight", reference), ("individual", reordered)):
        votes[mode] = {i for r in ledger["measurements"] if r["mode"] == mode
                       for i, verdict in zip(r["ids"], r.get("verdicts", [])) if verdict == "check"}
    other = Counter()
    different = {}
    for group, record in audit["sets"].items():
        for index, row in enumerate(record["sampled"], 1):
            if row["group"] != "neither":
                continue
            key = f"{group}/{index}"
            flagged = [k for k, v in votes.items() if key in v]
            if flagged:
                other[row["tag"]] += 1
            if row["tag"] == "D":
                different[key] = flagged
    return {"additional": dict(other), "examples": different}


def check_order(data):
    ledger = read(RESEARCH / "2026-12-28-order.json")
    base = read(RESEARCH / "2026-12-28-llama.json")
    report = data["order"]
    singles = joint_review(data["audit"], ledger, ("individual",))["individual"]
    assert singles == data["individualReview"]
    assert combined_models(data["audit"], base, ledger) == data["unionReview"]
    assert [r["lang"] for r in ledger["ui"]] == ["ru", "en"]
    assert report["demo"] == [[r["lang"], r["verdicts"][1][1], r["individual"]] for r in ledger["ui"]]
    for mode, n, length in (("individual", 234, 1), ("reverse", 115, 2)):
        records = [entry for entry in ledger["measurements"] if entry["mode"] == mode]
        assert len(records) == report[mode]["requests"] == n
        assert sum(s["ms"] for s in records) == report[mode]["ms"]
        assert sum(bool(s.get("error")) for s in records) == report[mode]["errors"]
        assert all(len(r["ids"]) == length for r in records)
        assert all(set(r) <= {"mode", "code", "ids", "ms", "verdicts", "error"} for r in records)
        assert len({i for r in records for i in r["ids"]}) == n * length
        before = [r for r in base["measurements"] if r["mode"] in ("paired", "follow")
                  and r["code"].split("-")[0] in ("film", "holdout", "follow")]
        reference = {i: v for r in before for i, v in zip(r["ids"], r.get("verdicts", []))}
        if mode == "reverse":
            assert [r["ids"] for r in records] == [r["ids"][::-1] for r in before if len(r["ids"]) == 2]
        else:
            assert [r["ids"][0] for r in records] == [i for r in before for i in r["ids"]]
            identical = {r["ids"][0]: r["verdicts"][0] for r in before if len(r["ids"]) == 1}
            repeated = {r["ids"][0]: r["verdicts"][0] for r in records if r["ids"][0] in identical}
            assert len(identical) == 4 and identical == repeated
        choices = [(reference[i], v) for r in records for i, v in zip(r["ids"], r.get("verdicts", [])) if i in reference]
        change = report[mode]["comparison"]
        assert change["n"] == n * length and change["valid"] == len(choices)
        assert change["changed"] == sum((a == "check") != (b == "check") for a, b in choices)
    assert len(ledger["measurements"]) == 349
    for tag in "ADENU":
        assert report["individual"]["fresh"][tag]["check"] == singles["all"]["model"].get(tag, 0)
    print("Single-line review, 234 individual requests and 115 reversed groups verified")


def check_platforms(data):
    p = data["platformChecks"]
    assert p["tests"] == {"cli": 4, "desktop": 19, "node": 61}
    browsers = {"chrome", "firefox", "webkit"}
    scenarios = {"tight", "text-browser", "connectors", "text-review", "plan-ui", "walkthrough",
                 "example", "priority", "coverage", "prefix", "modes", "channels", "codecs",
                 "edge", "navigation", "recheck", "formats"}
    basic = {"launched", "wav-interruption", "mp4-interruption"}
    assert sorted(p["mac"]) == sorted(basic | {f"{b}-{t}" for b in browsers for t in scenarios})
    expected = {"text-review", "connectors", "plan-ui", "walkthrough", "example"}
    assert p["windowsNative"] is False and p["liveHosted"] is False
    assert p["guest"] == {name: sorted(expected) for name in ("linux-arm64", "linux-x64", "windows-x64")}
    assert len(p["guestInputs"]) == 45
    for platform in p["guest"]:
        key = platform + "/Cueproof" + (".exe" if platform.startswith("windows") else "")
        [package] = [r for r in data["packages"] if platform in r["name"]]
        assert p["guestInputs"][key] == package["executable"]
        for name, sha in p["common"].items():
            if not name.startswith("licenses/"):
                assert p["guestInputs"][platform + "/resources/" + name] == sha
    assert p["common"]["licenses/text-models.md"] == data["sourceFiles"]["desktop/TEXT-MODELS.md"]
    assert p["common"]["licenses/samples.md"] == data["sourceFiles"]["desktop/examples/README.md"]
    assert {r["family"] for r in p["text"]} == browsers and len(p["text"]) == 3
    for row in p["text"]:
        assert row["groups"] == [8, 8, 8, 1] and row["additional"] == 45 and not row["requests"]
        assert row["digest"] == data["stress"]["wordHash"]
        assert row["first"]["ms"] > 0 and row["rest"]["ms"] > 0
    print("54 Mac scenarios and 15 guest scenarios, including Wine, no native Windows or live hosted run")


def check_movie(data):
    previous = read(RESEARCH / "2026-12-28-precision.json")
    run = data["stress"]
    assert run["wordHash"] == previous["fixture"]["wordHash"]
    assert run["physicalBytes"] >= run["size"] > 10_000_000_000 and run["duration"] > 18000
    assert run["startOnKey"] and run["markers"] == [1, 921, 1842]
    assert "Сначала важное 337" in run["filters"] and "Слова 1631" in run["filters"]
    assert run["requests"] > 0 and not run["newRequests"]
    assert len(run["warm"]) == 11 and run["warmMedian"] == median(run["warm"])
    assert run["workerMedian"] == median(run["workerMs"][1:])
    first = data["mainPlayback"]
    assert first["rows"] == 337 and first["clips"] == 392
    assert first["audioSeconds"] == previous["review"]["film"]["playback"]["focusSeconds"]
    assert first["elapsedMs"] > 1000 * first["playedSeconds"] > 1000 * first["audioSeconds"]
    assert -.65 < first["startOffset"][0] <= first["startOffset"][1] < .65
    assert -.12 < first["endOffset"][0] <= first["endOffset"][1] < 1.1
    extra = data["extraPlayback"]
    assert (extra["rows"], extra["clips"], extra["words"]) == (45, 65, 64)
    assert extra["elapsedMs"] > data["clips"]["film-en"]["after"] * 1000
    for entry in (first, extra):
        assert entry["rate"] == 1 and not entry["requests"]
    print(f"5 h film {run['elapsedMs']/1000:g} s, {run['duration']*1000/run['elapsedMs']:.1f}x, "
          f"SRT median {run['warmMedian']} ms. Playback {first['elapsedMs']/1000:g} + {extra['elapsedMs']/1000:g} s")


def replay(data):
    env = os.environ.copy()
    for name in ("CHECKS", "SPEECH", "CONTROL", "GUI", "BEFORE", "ALIGNMENT", "TIMING_RULE",
                 "LOCAL_MODEL", "LABEL", "LOCAL_PORT", "BATCH_SIZE", "VARIANT", "SAMPLE"):
        env.pop(name, None)

    def node(command, *args):
        return subprocess.check_output(["node", f"research/{command}.cjs", *args], env=env)

    assert json.loads(node("connector-score")) == data["inference"]
    assert json.loads(node("connector-compare-score")) == data["independent"]
    assert json.loads(node("connector-order")) == data["order"]
    assert json.loads(node("text-paired")) == data["paired"]
    for script, output, field, args in (
            ("text-ranker", "trained", "trained", ["--retrain"]),
            ("text-quality", "quality", "quality", []),
            ("text-audit", "audit", "audit", []),
            ("text-clips", "clip-coverage", "clips", [])):
        node(script, *args)
        assert read(WORK / (output + ".json")) == data[field], script
    assert json.loads(node("text-sensitivity")) == data["sensitivity"]
    assert json.loads(node("text-contribution")) == data["contribution"]
    assert json.loads(node("text-ablation")) == data["ablation"]
    assert json.loads(node("text-requests")) == data["requestCounts"]
    for browser, trial in data["continuous"].items():
        assert read(WORK / f"{browser}-continuous.json") == trial["edits"]
        assert read(WORK / f"{browser}-media.json") == trial["inputs"]
        assert read(WORK / f"{browser}-scale.json") == data["scale"][browser]
    built = subprocess.check_output(["node", "-e", "console.log(JSON.stringify(require('./research/text-scale.cjs').build().stats))"], env=env)
    for k, v in json.loads(built).items():
        assert all(stats[k] == v for stats in data["scale"].values())
    assert read(TRIAGE / "latest-ui.json") == data["stress"]
    assert digest(TRIAGE / "latest-speech.json") == data["speechFileSha256"]
    for name, path, at, index in (
            ("mainPlayback", TRIAGE / "latestplay-times.json", "at", "index"),
            ("extraPlayback", WORK / "extra-times.json", "order", "i")):
        result = data[name]
        assert digest(path) == result["timingsSha256"]
        shots = read(path)
        assert [r[at] for r in shots] == list(range(1, result["clips"] + 1))
        assert sorted({r[index] for r in shots}) == list(range(result["rows"]))
        assert all(r["start"] < r["end"] and r["total"] == result["clips"] for r in shots)
        if "playedSeconds" in result:
            assert abs(sum(r["end"] - r["start"] for r in shots) - result["playedSeconds"]) < .001
            assert all(a["stop"] < b["wall"] for a, b in zip(shots, shots[1:]))
    print("Exact retraining and local replay passed. No external model or account used.")


def main():
    if not __debug__:
        raise SystemExit("Run without -O so that result checks are active")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, help="Check the four archives and their contents")
    parser.add_argument("--replay", action="store_true", help="Use the local benchmark caches")
    parser.add_argument("--snapshot", type=Path, help="Check frozen inputs in place of the working tree")
    args = parser.parse_args()
    data = read(RECEIPT)
    assert data["version"] == "0.4.0-dev"
    if args.snapshot:
        snapshot(data, args.snapshot)
        for name in ("precision", "text-listening", "contribution-listening", "llama", "order"):
            path = f"research/2026-12-28-{name}.json"
            assert digest(Path(path)) == data["researchSources"][path]
        if args.replay:
            check_sources(data)
    else:
        check_sources(data)
    check_text(data)
    check_contribution(data)
    check_continuous(data)
    check_scale(data)
    check_models(data)
    check_independent(data)
    check_order(data)
    check_platforms(data)
    check_movie(data)
    if args.dist:
        check_archives(data, args.dist)
        check_common(data, args.dist)
    if args.replay:
        replay(data)


if __name__ == "__main__":
    main()
