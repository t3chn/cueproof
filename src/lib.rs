use serde_json::{Value as V, json};
use unicode_normalization::UnicodeNormalization;
#[cfg(target_arch = "wasm32")]
mod browser;
mod compare;

type Span = (i64, i64);
#[derive(Default)]
struct Track {
    text: String,
    rows: Vec<(usize, usize, Span)>,
}
fn normalized(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .nfc()
        .collect()
}
fn clean(s: &str) -> String {
    s.nfc().filter(|c| !c.is_whitespace()).collect()
}
impl Track {
    fn push(&mut self, text: &str, t: Span) {
        let start = self.text.len();
        if start > 0 {
            self.text.push(' ');
        }
        self.text.push_str(text);
        self.rows
            .push((start + usize::from(start > 0), self.text.len(), t));
    }
}
fn stamp(s: &str) -> Option<i64> {
    let bytes = s.trim().as_bytes();
    if !(12..=18).contains(&bytes.len()) {
        return None;
    }
    let (hours, rest) = bytes.split_at(bytes.len() - 10);
    if rest[0] != b':' || rest[3] != b':' || rest[6] != b',' {
        return None;
    }
    fn num(bytes: &[u8]) -> Option<i64> {
        bytes.iter().try_fold(0, |v, b| {
            b.is_ascii_digit().then(|| v * 10 + i64::from(b - b'0'))
        })
    }
    let m = num(&rest[1..3])?;
    let sec = num(&rest[4..6])?;
    if m >= 60 || sec >= 60 {
        return None;
    }
    Some(((num(hours)? * 60 + m) * 60 + sec) * 1000 + num(&rest[7..])?)
}
fn srt(raw: &str, flags: &mut dyn Findings, side: &str) -> Option<Track> {
    let mut track = Track::default();
    let mut lines = raw.lines();
    let mut text = String::new();
    while let Some(index) = lines.find(|s| !s.trim().is_empty()) {
        index.trim().parse::<u64>().ok()?;
        let (a, b) = lines.next()?.split_once("-->")?;
        text.clear();
        for line in lines.by_ref() {
            if line.trim().is_empty() {
                break;
            }
            if line.contains("-->") {
                return None;
            }
            for token in line.split_whitespace() {
                if !text.is_empty() {
                    text.push(' ')
                }
                text.push_str(token);
            }
        }
        if text.is_empty() {
            return None;
        }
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
        if text.is_ascii()
            || unicode_normalization::is_nfc_quick(text.chars())
                == unicode_normalization::IsNormalized::Yes
        {
            track.push(&text, (a, b));
        } else {
            track.push(&text.nfc().collect::<String>(), (a, b));
        }
    }
    (!track.rows.is_empty()).then_some(track)
}
#[derive(serde::Deserialize)]
struct Transcript {
    segments: Vec<Segment>,
    #[serde(default, deserialize_with = "present_words")]
    word_segments: Option<Vec<Word>>,
}
fn present_words<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Vec<Word>>, D::Error> {
    serde::Deserialize::deserialize(d).map(Some)
}
#[derive(serde::Deserialize)]
struct Segment {
    text: String,
    start: Option<f64>,
    end: Option<f64>,
    #[serde(default)]
    words: Vec<Word>,
}
#[derive(serde::Deserialize)]
struct Word {
    word: String,
    start: Option<f64>,
    end: Option<f64>,
}
fn bounds(start: Option<f64>, end: Option<f64>) -> Option<Span> {
    let (a, b) = (start?, end?);
    if a < 0.0 || b > 360_000_000_000.0 {
        return None;
    }
    let t = ((a * 1000.).round() as i64, (b * 1000.).round() as i64);
    (t.0 < t.1).then_some(t)
}
fn transcript(raw: &str, flags: &mut dyn Findings) -> Option<Track> {
    if !raw.trim_start().starts_with('{') {
        return None;
    }
    let obj: Transcript = serde_json::from_str(raw).ok()?;
    let mut track = Track::default();
    let mut flat = obj.word_segments.map(Vec::into_iter);
    let mut mismatch = false;
    for (idx, s) in obj.segments.into_iter().enumerate() {
        let i = idx + 1;
        let text = normalized(&s.text);
        if text.is_empty() {
            return None;
        }
        let t = bounds(s.start, s.end);
        if t.is_none() {
            flags.push(json!({"code":"segment_time","segment":i}));
        }
        track.push(&text, t.unwrap_or_default());
        let ws = s.words;
        let mut prev = None;
        let mut joined = String::new();
        for (j, w) in ws.iter().enumerate() {
            let (token, wt) = (clean(&w.word), bounds(w.start, w.end));
            if wt.is_none() {
                flags.push(json!({"code":"word_time","segment":i,"word":j+1}));
            } else if let (Some((a, b)), Some((c, d))) = (wt, t)
                && (a >= d || b <= c)
            {
                flags.push(json!({"code":"word_disjoint","segment":i,"word":j+1}));
            }
            if let Some((a, b)) = wt {
                if prev.is_some_and(|x| a < x) {
                    flags.push(json!({"code":"word_order","segment":i,"word":j+1}));
                }
                if let Some((c, d)) = t
                    && a < d
                    && b > c
                    && (a < c - 250 || b > d + 250)
                {
                    flags.push(json!({"code":"word_bounds","segment":i,"word":j+1}));
                }
                prev = Some(a);
            }
            joined.push_str(&token);
            if let Some(words) = flat.as_mut() {
                mismatch |= !words.next().is_some_and(|item| {
                    clean(&item.word) == token && bounds(item.start, item.end) == wt
                });
            }
        }
        if clean(&text) != joined {
            flags.push(json!({"code":if ws.is_empty(){"no_words"}else{"word_text"},"segment":i}));
        }
    }
    if mismatch || flat.is_some_and(|words| words.len() > 0) {
        flags.push(json!({"code":"flat_index"}));
    }
    (!track.text.is_empty()).then_some(track)
}

pub fn check(
    original: &str,
    export: &str,
    is_json: bool,
    limit: i64,
    flags: &mut Vec<V>,
) -> Result<V, (&'static str, &'static str)> {
    inspect(original, export, is_json, limit, flags)
}

struct Shift {
    segment: usize,
    cue: usize,
    at_ms: i64,
    #[cfg(target_arch = "wasm32")]
    until_ms: i64,
    start: i64,
    end: i64,
    code: &'static str,
}
impl Shift {
    fn value(&self) -> V {
        json!({"segment":self.segment,"cue":self.cue,"at_ms":self.at_ms,"code":self.code,
 "start_delta_s":self.start as f64/1000.,"end_delta_s":self.end as f64/1000.})
    }
}
trait Findings {
    fn push(&mut self, value: V);
    fn shift(&mut self, change: Shift) {
        self.push(change.value())
    }
}
impl Findings for Vec<V> {
    fn push(&mut self, value: V) {
        Vec::push(self, value)
    }
}
fn inspect(
    original: &str,
    export: &str,
    is_json: bool,
    limit: i64,
    flags: &mut dyn Findings,
) -> Result<V, (&'static str, &'static str)> {
    let raw = original.trim_start_matches('\u{feff}');
    let src = if is_json {
        transcript(raw, flags).ok_or(("reference", "invalid_json"))?
    } else {
        srt(raw, flags, "reference").ok_or(("reference", "invalid_reference_srt"))?
    };
    let dst = srt(export.trim_start_matches('\u{feff}'), flags, "export")
        .ok_or(("export", "invalid_srt"))?;
    Ok(compare::compare(src, dst, limit, flags))
}
