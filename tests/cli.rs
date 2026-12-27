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
    run(&args, 0);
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
