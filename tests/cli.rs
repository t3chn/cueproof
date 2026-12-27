use serde_json::Value;
use std::{fs, process::Command};

fn run(args: &[&str], code: i32) -> Value {
    let out = Command::new(env!("CARGO_BIN_EXE_cueproof"))
        .args(args)
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(code), "{out:?}");
    if code == 2 {
        return Value::Null;
    }
    serde_json::from_slice(&out.stdout).unwrap()
}
#[test]
fn handles_both_references() {
    for src in ["examples/reference.srt", "examples/reference.json"] {
        let r = run(
            &[
                "--redact",
                "--tolerance-ms",
                "449",
                src,
                "examples/shifted.srt",
            ],
            1,
        );
        assert_eq!(r["file"], 1);
        assert_eq!(r["issues"][0]["start_delta_s"], 0.45);
        assert_eq!(r["issues"][0]["segment"], 2);
        assert_eq!(r["issues"][0]["code"], "drift");
        run(&["--tolerance-ms", "450", src, "examples/shifted.srt"], 0);
    }
}
#[test]
fn rejects_bad_arguments() {
    run(&["--tolerance-ms", "-1", "."], 2);
    run(&[], 2);
}
#[test]
fn folder_workflow() {
    let dir = std::env::temp_dir().join(format!("cueproof-{}-fixtures", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let args = [dir.to_str().unwrap()];
    run(&args, 2);
    let sub = dir.join("demo.01.srt");
    let src = dir.join("demo.01.json");
    let check = |code: &str| {
        let r = run(&args, 1);
        assert_eq!(r["file"], "demo.01");
        assert_eq!(r["issues"][0]["code"], code);
        assert!(!r.to_string().contains("ferry"));
    };
    fs::copy("examples/reference.json", &src).unwrap();
    check("missing_srt");
    let original = fs::read_to_string("examples/reference.srt")
        .unwrap()
        .replace("\r\n", "\n");
    fs::write(&sub, original.replace("ferry", "bus")).unwrap();
    check("export_text");
    fs::write(
        &sub,
        original
            .replace("03,000", "13,000")
            .replace("05,000", "15,000"),
    )
    .unwrap();
    check("disjoint_time");
    fs::write(&sub, original.replace("03,000", "01,900")).unwrap();
    check("overlap_review");
    fs::write(&sub, original.replace("\n\n", "\n")).unwrap();
    check("invalid_srt");
    fs::write(
        &sub,
        "1\r\n00:00:01,000 --> 00:00:05,000\r\nFirst light\r\nThe ferry leaves.",
    )
    .unwrap();
    check("internal_unchecked");
    fs::write(
        &src,
        r#"{"segments":[{"text":"abc","start":1,"end":2,"words":[]}]}"#,
    )
    .unwrap();
    check("no_words");
    fs::write(&src,r#"{"segments":[{"text":"abc","start":1,"end":2,"words":[{"word":"abc","start":99,"end":100}]}]}"#).unwrap();
    check("word_disjoint");
    fs::write(&src, "{").unwrap();
    check("invalid_json");
    fs::remove_file(src).unwrap();
    check("missing_json");
    fs::remove_file(sub).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn checks_partial_alignment_and_batches() {
    let root = std::env::temp_dir().join(format!("cueproof-batch-{}", std::process::id()));
    let a = root.join("original");
    let b = root.join("export");
    for p in [&a, &b] {
        fs::create_dir_all(p.join("private")).unwrap();
    }
    let src = a.join("private/talk.srt");
    let dst = b.join("private/talk.srt");
    let text = fs::read_to_string("examples/reference.srt")
        .unwrap()
        .replace("\r\n", "\n");
    fs::write(&src, &text).unwrap();
    let compare = |s: &str, status| {
        fs::write(&dst, s).unwrap();
        run(&[src.to_str().unwrap(), dst.to_str().unwrap()], status)
    };
    compare(&text.replace("First light", "First\nlight"), 0);
    let m = compare(
        "1\n00:00:01,500 --> 00:00:05,500\nFirst light The ferry leaves.",
        1,
    );
    assert_eq!(m["timing"]["unchecked_edges"], 2);
    assert_eq!(m["issues"][1]["end_delta_s"], 0.5);
    let split = run(&[dst.to_str().unwrap(), src.to_str().unwrap()], 1);
    assert_eq!(split["issues"][1]["start_delta_s"], -0.5);
    let edited = compare(
        &text
            .replace("First light", "Firstlight")
            .replace("ferry", "boat"),
        1,
    );
    assert_eq!(edited["issues"].as_array().unwrap().len(), 2);
    let shifted = fs::read_to_string("examples/shifted.srt").unwrap();
    let mixed = compare(&shifted.replace("First", "Last"), 1);
    assert_eq!(mixed["issues"][0]["code"], "export_text");
    assert_eq!(mixed["issues"][1]["cue"], 2);
    let all = compare(
        &shifted
            .replace("01,000", "01,450")
            .replace("02,000", "02,450"),
        1,
    );
    assert_eq!(all["timing"]["track_shift_ms"], 450);
    fs::write(a.join("missing.srt"), &text).unwrap();
    fs::write(b.join("extra.srt"), &text).unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_cueproof"))
        .args(["--redact", "--human"])
        .arg(&a)
        .arg(&b)
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(1));
    for stream in [&out.stdout, &out.stderr] {
        let s = String::from_utf8_lossy(stream);
        assert!(!s.contains("private") && !s.contains("talk") && !s.contains("ferry"));
    }
    let rows: Vec<Value> = String::from_utf8(out.stdout)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0]["issues"][0]["side"], "reference");
    assert_eq!(rows[1]["issues"][0]["side"], "export");
    assert!(
        String::from_utf8(out.stderr)
            .unwrap()
            .contains("Whole track +450 ms")
    );
    fs::remove_dir_all(root).unwrap();
}
