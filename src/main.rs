use serde_json::{Value as V, json};
use std::{collections::BTreeSet, env, fs, path::Path, process::ExitCode};

mod report;
const HELP: &str = "cueproof [options] <pairs-folder> | <reference.json|reference.srt> <export.srt> | <originals-folder> <exports-folder>
--tolerance-ms N  Flag changes above N ms (default 250)
--human           Print review notes on stderr alongside JSONL on stdout
--redact          Replace names with sorted positions in both streams
Exit 0: checked, 1: review or incomplete, 2: usage or directory error.";

fn read(p: &Path) -> Result<String, &'static str> {
    let meta = fs::symlink_metadata(p).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "missing"
        } else {
            "unreadable"
        }
    })?;
    if !meta.is_file() {
        return Err("unsupported_file");
    }
    fs::read_to_string(p).map_err(|_| "unreadable")
}
fn audit(
    a: &Path,
    b: &Path,
    limit: i64,
    flags: &mut Vec<V>,
) -> Result<V, (&'static str, &'static str)> {
    let is_json = a.extension().is_some_and(|e| e == "json");
    let raw = read(a).map_err(|e| {
        ("reference", {
            if e == "missing" {
                if is_json {
                    "missing_json"
                } else {
                    "missing_srt"
                }
            } else {
                e
            }
        })
    })?;
    let export = read(b).map_err(|e| ("export", if e == "missing" { "missing_srt" } else { e }))?;
    cueproof::check(&raw, &export, is_json, limit, flags)
}
fn run() -> Result<u8, &'static str> {
    let mut args = env::args_os().skip(1);
    let mut paths = Vec::new();
    let mut redact = false;
    let mut limit = 250;
    let mut human = false;
    while let Some(arg) = args.next() {
        match arg.to_str().ok_or("Expected UTF-8 arguments")? {
            "--human" => human = true,
            "--redact" => redact = true,
            "--tolerance-ms" => {
                limit = args
                    .next()
                    .and_then(|n| n.to_str()?.parse::<u32>().ok())
                    .ok_or(HELP)? as i64;
            }
            "--help" | "-h" => {
                println!("{HELP}");
                return Ok(0);
            }
            "--version" => {
                println!("cueproof {}", env!("CARGO_PKG_VERSION"));
                return Ok(0);
            }
            s if s.starts_with('-') => return Err(HELP),
            s => paths.push(std::path::PathBuf::from(s)),
        }
    }
    let mut pairs = Vec::new();
    let mut root = None;
    match paths.as_slice() {
        [dir] => {
            let mut stems = BTreeSet::new();
            for file in fs::read_dir(dir).map_err(|_| "Cannot list folder")? {
                let path = file.map_err(|_| "Cannot read folder entry")?.path();
                if matches!(
                    path.extension().and_then(|s| s.to_str()),
                    Some("srt" | "json")
                ) {
                    stems.insert(
                        path.file_stem()
                            .and_then(|s| s.to_str())
                            .ok_or("Invalid filename")?
                            .to_owned(),
                    );
                }
            }
            for stem in stems {
                pairs.push((
                    dir.join(format!("{stem}.json")),
                    dir.join(format!("{stem}.srt")),
                ))
            }
        }
        [a, b] if a.is_dir() && b.is_dir() => {
            root = Some(a);
            let mut names = BTreeSet::new();
            for base in [a, b] {
                let mut todo = vec![std::path::PathBuf::new()];
                while let Some(dir) = todo.pop() {
                    for entry in fs::read_dir(base.join(&dir)).map_err(|_| "Cannot list folder")? {
                        let entry = entry.map_err(|_| "Cannot read entry")?;
                        let name = dir.join(entry.file_name());
                        let kind = entry.file_type().map_err(|_| "Cannot read type")?;
                        if kind.is_symlink() {
                            return Err("Symlinks unsupported");
                        }
                        if kind.is_dir() {
                            todo.push(name)
                        } else if name.extension().is_some_and(|e| e == "srt") {
                            name.to_str().ok_or("Invalid filename")?;
                            names.insert(name);
                        }
                    }
                }
            }
            for name in names {
                pairs.push((a.join(&name), b.join(name)))
            }
        }
        [a, b]
            if matches!(a.extension().and_then(|s| s.to_str()), Some("srt" | "json"))
                && b.extension().is_some_and(|e| e == "srt") =>
        {
            pairs.push((a.clone(), b.clone()))
        }
        _ => return Err(HELP),
    }
    if pairs.is_empty() {
        return Err("No JSON or SRT inputs");
    }
    let mut reviews = 0;
    for (i, (a, b)) in pairs.iter().enumerate() {
        let mut flags = vec![];
        let coverage = match audit(a, b, limit, &mut flags) {
            Ok(v) => v,
            Err((side, code)) => {
                flags.push(json!({"code":code,"side":side}));
                V::Null
            }
        };
        if !flags.is_empty() {
            reviews += 1;
        }
        let file = if redact {
            json!(i + 1)
        } else if let Some(base) = root {
            json!(a.strip_prefix(base).unwrap())
        } else {
            json!(a.file_stem().and_then(|s| s.to_str()))
        };
        if human {
            report::show(&file, &flags, &coverage);
        }
        println!(
            "{}",
            json!({"file":file,"issues":flags,"timing":coverage,"tolerance_ms":limit})
        );
    }
    if human {
        eprintln!(
            "Pairs checked: {}. Review: {reviews}. Tolerance: {limit} ms.",
            pairs.len()
        );
    }
    Ok(u8::from(reviews > 0))
}
fn main() -> ExitCode {
    match run() {
        Ok(n) => n.into(),
        Err(e) => {
            eprintln!("{e}");
            2.into()
        }
    }
}
