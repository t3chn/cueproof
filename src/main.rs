use serde_json::{Value as V, json};
use std::{collections::BTreeSet, env, fs, path::Path, process::ExitCode};
use unicode_normalization::UnicodeNormalization;

const HELP: &str = "cueproof [--redact] [--tolerance-ms N] <folder>\ncueproof [--redact] [--tolerance-ms N] <reference.json|reference.srt> <export.srt>\nCompare matching JSON/SRT files in a folder or a single pair. JSON Lines on stdout.\nExit 0: clean, 1: review, 2: usage or input directory error.";

type Span = (i64, i64);
#[derive(Default)]
struct Track {
    text: String,
    rows: Vec<(usize, usize, Span)>,
}
fn clean(s: &str) -> String {
    s.nfc().filter(|c| !c.is_whitespace()).collect()
}
impl Track {
    fn push(&mut self, text: &str, t: Span) {
        let start = self.text.len();
        self.text.push_str(text);
        self.rows.push((start, self.text.len(), t));
    }
}
fn stamp(s: &str) -> Option<i64> {
    let parts: Vec<_> = s.trim().split([':', ',']).collect();
    if parts.len() != 4
        || parts[0].len() < 2
        || parts[0].len() > 8
        || parts[1].len() != 2
        || parts[2].len() != 2
        || parts[3].len() != 3
        || !parts.iter().all(|x| x.bytes().all(|c| c.is_ascii_digit()))
        || !s.trim().ends_with(&format!(",{}", parts[3]))
        || s.matches(':').count() != 2
    {
        return None;
    }
    let h = parts[0].parse::<i64>().ok()?;
    let m = parts[1].parse::<i64>().ok()?;
    let sec = parts[2].parse::<i64>().ok()?;
    let ms = parts[3].parse::<i64>().ok()?;
    (m < 60 && sec < 60).then_some(((h * 60 + m) * 60 + sec) * 1000 + ms)
}
fn srt(raw: &str, flags: &mut Vec<V>, side: &str) -> Option<Track> {
    let mut track = Track::default();
    let lines: Vec<_> = raw.lines().collect();
    for block in lines
        .split(|s| s.trim().is_empty())
        .filter(|b| !b.is_empty())
    {
        if block.len() < 3
            || block[0].trim().parse::<u64>().is_err()
            || block[2..].iter().any(|s| s.contains("-->"))
        {
            return None;
        }
        let (a, b) = block[1].split_once("-->")?;
        let (a, b) = (stamp(a)?, stamp(b)?);
        let i = track.rows.len() + 1;
        if a >= b {
            flags.push(json!({"code":"cue_time","side":side,"cue":i}));
        }
        if let Some((_, _, (_, prev))) = track.rows.last()
            && a < *prev
        {
            flags.push(json!({"code":"overlap_review","side":side,"cue":i}));
        }
        track.push(&clean(&block[2..].concat()), (a, b));
    }
    (!track.rows.is_empty()).then_some(track)
}
fn bounds(v: &V) -> Option<Span> {
    let (a, b) = (v["start"].as_f64()?, v["end"].as_f64()?);
    if a < 0.0 || b > 360_000_000_000.0 {
        return None;
    }
    let t = ((a * 1000.).round() as i64, (b * 1000.).round() as i64);
    (t.0 < t.1).then_some(t)
}
fn word(w: &V) -> Option<(String, Option<Span>)> {
    Some((clean(w["word"].as_str()?), bounds(w)))
}
fn transcript(raw: &str, flags: &mut Vec<V>) -> Option<Track> {
    let obj: V = serde_json::from_str(raw).ok()?;
    let mut track = Track::default();
    let mut flat = Vec::new();
    for (idx, s) in obj["segments"].as_array()?.iter().enumerate() {
        let i = idx + 1;
        let text = clean(s["text"].as_str()?);
        let t = bounds(s);
        if t.is_none() {
            flags.push(json!({"code":"segment_time","segment":i}));
        }
        track.push(&text, t.unwrap_or_default());
        let ws: &[V] = match s.get("words") {
            None => &[],
            Some(v) => v.as_array()?,
        };
        let mut joined = String::new();
        for (j, w) in ws.iter().enumerate() {
            let (token, wt) = word(w)?;
            if wt.is_none() {
                flags.push(json!({"code":"word_time","segment":i,"word":j+1}));
            } else if let (Some((a, b)), Some((c, d))) = (wt, t)
                && (a >= d || b <= c)
            {
                flags.push(json!({"code":"word_disjoint","segment":i,"word":j+1}));
            }
            joined.push_str(&token);
            flat.push((token, wt));
        }
        if text != joined {
            flags.push(json!({"code":if ws.is_empty(){"no_words"}else{"word_text"},"segment":i}));
        }
    }
    if let Some(words) = obj.get("word_segments")
        && words
            .as_array()?
            .iter()
            .map(word)
            .collect::<Option<Vec<_>>>()?
            != flat
    {
        flags.push(json!({"code":"flat_index"}));
    }
    (!track.text.is_empty()).then_some(track)
}
fn compare(a: Track, b: Track, limit: Option<i64>, flags: &mut Vec<V>) {
    if a.text != b.text {
        let pos = a
            .text
            .bytes()
            .zip(b.text.bytes())
            .take_while(|(x, y)| x == y)
            .count();
        let idx = a.rows.partition_point(|(_, end, _)| *end <= pos);
        flags.push(json!({"code":"export_text","segment":(idx+1).min(a.rows.len()),"delta_chars":b.text.chars().count() as i64-a.text.chars().count() as i64}));
        return;
    }
    let mut j = 0;
    for (i, (lo, hi, (start, end))) in a.rows.into_iter().enumerate() {
        if lo == hi || end <= start {
            continue;
        }
        while b.rows[j].1 <= lo {
            j += 1
        }
        let first = j;
        while b.rows[j].1 < hi {
            j += 1
        }
        let from = b.rows[first].2.0;
        let to = b.rows[j].2.1;
        let exact = b.rows[first].0 == lo && b.rows[j].1 == hi;
        let code = if to <= start || from >= end {
            "disjoint_time"
        } else if exact && limit.is_some_and(|n| (from - start).abs().max((to - end).abs()) > n) {
            "drift"
        } else {
            continue;
        };
        flags.push(json!({"code":code,"segment":i+1,"cue":first+1,"start_delta_s":(from-start) as f64/1000.0,"end_delta_s":(to-end) as f64/1000.0}));
    }
}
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
fn audit(a: &Path, b: &Path, limit: Option<i64>, flags: &mut Vec<V>) -> Result<(), &'static str> {
    let is_json = a.extension().is_some_and(|e| e == "json");
    let raw = read(a).map_err(|e| {
        if e == "missing" {
            if is_json {
                "missing_json"
            } else {
                "missing_srt"
            }
        } else {
            e
        }
    })?;
    let raw = raw.trim_start_matches('\u{feff}');
    let src = if is_json {
        transcript(raw, flags).ok_or("invalid_json")?
    } else {
        srt(raw, flags, "reference").ok_or("invalid_reference_srt")?
    };
    let raw = read(b).map_err(|e| if e == "missing" { "missing_srt" } else { e })?;
    let dst = srt(raw.trim_start_matches('\u{feff}'), flags, "export").ok_or("invalid_srt")?;
    compare(src, dst, limit, flags);
    Ok(())
}
fn run() -> Result<u8, &'static str> {
    let mut args = env::args_os().skip(1);
    let mut paths = Vec::new();
    let mut redact = false;
    let mut limit = None;
    while let Some(arg) = args.next() {
        match arg.to_str().ok_or("Expected UTF-8 arguments")? {
            "--redact" => redact = true,
            "--tolerance-ms" => {
                limit = Some(
                    args.next()
                        .and_then(|n| n.to_str()?.parse::<u32>().ok())
                        .ok_or(HELP)? as i64,
                )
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
    let mut status = 0;
    for (i, (a, b)) in pairs.iter().enumerate() {
        let mut flags = Vec::new();
        if let Err(code) = audit(a, b, limit, &mut flags) {
            flags.push(json!({"code":code}));
        }
        if !flags.is_empty() {
            status = 1;
        }
        let file = if redact {
            json!(i + 1)
        } else {
            json!(a.file_stem().and_then(|s| s.to_str()))
        };
        println!("{}", json!({"file":file,"issues":flags}));
    }
    Ok(status)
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
