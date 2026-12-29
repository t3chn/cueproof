//! Local ASR. All times are seconds relative to the start of this window.
use ort::{
    environment::Environment,
    logging::LogLevel,
    session::Session,
    value::{Tensor, TensorRef},
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Instant,
};
use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
};

use crate::Result;

pub const RATE: usize = 16_000;
#[cfg(target_os = "macos")]
const RUNTIME: &str = "libonnxruntime.dylib";
#[cfg(target_os = "linux")]
const RUNTIME: &str = "libonnxruntime.so";
#[cfg(target_os = "windows")]
const RUNTIME: &str = "onnxruntime.dll";

#[derive(Clone, Copy, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Ru,
    En,
}
#[derive(Clone, Copy, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Pass {
    Scan,
    Verify,
}

#[derive(Serialize, Debug, Default, Clone)]
pub struct Word {
    pub word: String,
    pub start: f64,
    pub end: f64,
    pub conf: f32,
}

#[derive(Serialize, Default)]
pub struct Output {
    pub words: Vec<Word>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub formatted: Vec<Word>,
    pub elapsed_ms: u64,
    pub fallback: bool,
}

struct Ctc {
    prep: Session,
    net: Session,
    raw: Vec<char>,
    formatted: Vec<char>,
}

fn vocabulary(path: &Path, classes: usize) -> Result<Vec<char>> {
    let data = fs::read_to_string(path)?;
    let mut result = Vec::new();
    for line in data.lines() {
        let (symbol, n) = line.split_once(' ').ok_or("invalid vocabulary")?;
        if n.parse::<usize>()? != result.len() {
            return Err("invalid vocabulary index".into());
        }
        match symbol {
            "▁" => result.push(' '),
            "<blk>" => result.push('\0'),
            t if t.chars().count() == 1 => result.push(t.chars().next().unwrap()),
            _ => return Err("invalid vocabulary token".into()),
        }
    }
    if result.len() != classes || result.last() != Some(&'\0') {
        return Err("unexpected class count".into());
    }
    Ok(result)
}

impl Ctc {
    fn new(data: &Path, threads: usize) -> Result<Self> {
        let env = ort::init_from(data.join(RUNTIME))?
            .with_telemetry(false)
            .build()?;
        fn session(env: &Environment, path: &Path, n: usize) -> Result<Session> {
            let mut builder = Session::builder(env)?
                .with_auto_device(ort::session::builder::AutoDevicePolicy::PreferCPU)?
                .with_log_level(LogLevel::Error)?
                .with_intra_threads(n)?
                .with_inter_threads(1)?
                .with_intra_op_spinning(false)?;
            Ok(builder.commit_from_file(path)?)
        }
        Ok(Self {
            prep: session(&env, &data.join("prep.onnx"), 1)?,
            net: session(&env, &data.join("v4_ctc.int8.onnx"), threads)?,
            raw: vocabulary(&data.join("v4_ctc_vocab.txt"), 61)?,
            formatted: vocabulary(&data.join("v4_ctc_e2e_vocab.txt"), 146)?,
        })
    }
    fn scan(&mut self, audio: &[f32]) -> Result<Output> {
        let samples = TensorRef::from_array_view(([1usize, audio.len()], audio))?;
        let lens = Tensor::from_array(([1usize], vec![audio.len() as i64]))?;
        let features = self.prep.run(ort::inputs![samples, lens])?;
        let scores = self.net.run(ort::inputs![
            &features["features"],
            &features["features_lens"]
        ])?;
        let (_, raw) = scores["raw_log_probs"].try_extract_tensor::<f32>()?;
        let (_, fmt) = scores["e2e_log_probs"].try_extract_tensor::<f32>()?;
        Ok(Output {
            words: decode(raw, &self.raw),
            formatted: decode(fmt, &self.formatted),
            ..Default::default()
        })
    }
}

// Collapse adjacent CTC repeats before removing blanks. Timestamps come from
// the first and last emitted characters, never the following space after a pause.
fn decode(scores: &[f32], vocab: &[char]) -> Vec<Word> {
    let mut words = Vec::new();
    let mut word = Word::default();
    let mut prev = None;
    let mut prob = 0.;
    let mut count = 0;
    let flush = |w: &mut Word, sum: f32, len: usize, out: &mut Vec<Word>| {
        if len > 0 && w.word.chars().any(char::is_alphanumeric) {
            w.conf = ((sum / len as f32) * 1000.).round() / 1000.;
            out.push(std::mem::take(w));
        } else {
            *w = Word::default();
        }
    };
    for (frame, row) in scores.chunks_exact(vocab.len()).enumerate() {
        let blank = row.len() - 1;
        let mut best = 0;
        for i in 1..blank {
            if row[i] > row[best] {
                best = i
            }
        }
        // A small log-probability penalty on the CTC blank reduces dropped
        // characters on both languages. Confidence still uses the original score.
        if row[blank] - 0.6 > row[best] {
            best = blank;
        }
        if prev.replace(best) == Some(best) {
            continue;
        }
        match vocab[best] {
            '\0' => (),
            ' ' => {
                flush(&mut word, prob, count, &mut words);
                count = 0;
                prob = 0.;
            }
            ch => {
                if count == 0 {
                    word.start = (frame * 40) as f64 / 1000.
                }
                word.word.push(ch);
                // Punctuation may fire far into the pause following a phrase.
                // Keep it in the written version without extending its clock.
                if count == 0 || ch.is_alphanumeric() || "%€$£₽".contains(ch) {
                    word.end = ((frame + 1) * 40) as f64 / 1000.;
                }
                prob += row[best].exp().clamp(0., 1.);
                count += 1;
            }
        }
    }
    flush(&mut word, prob, count, &mut words);
    words
}

struct SecondPass {
    state: WhisperState,
    eot: i32,
}
impl SecondPass {
    fn new(path: &Path) -> Result<Self> {
        whisper_rs::install_logging_hooks();
        let load = |gpu: bool| -> Result<Self> {
            let mut params = WhisperContextParameters::default();
            params.use_gpu(gpu);
            let model = path.join("small-q5_1.bin");
            // MinGW's narrow file API can fail in non-ASCII user directories.
            // Let Rust open those paths through the wide Windows API instead.
            let ctx = if cfg!(all(windows, target_env = "gnu")) && !model.as_os_str().is_ascii() {
                let bytes = fs::read(&model)?;
                WhisperContext::new_from_buffer_with_params(&bytes, params)?
            } else {
                WhisperContext::new_with_params(&model, params)?
            };
            Ok(Self {
                state: ctx.create_state()?,
                eot: ctx.token_eot(),
            })
        };
        if cfg!(target_os = "macos")
            && let Ok(model) = load(true)
        {
            return Ok(model);
        }
        load(false)
    }
    fn scan(&mut self, audio: &[f32], lang: Language, threads: usize) -> Result<Output> {
        let mut cfg = FullParams::new(SamplingStrategy::BeamSearch {
            beam_size: 5,
            patience: -1.,
        });
        cfg.set_n_threads(threads as i32);
        cfg.set_language(Some(if lang == Language::Ru { "ru" } else { "en" }));
        cfg.set_no_context(true);
        cfg.set_print_progress(false);
        cfg.set_print_realtime(false);
        cfg.set_print_special(false);
        cfg.set_print_timestamps(false);
        cfg.set_token_timestamps(true);
        cfg.set_split_on_word(true);
        cfg.set_max_len(1);
        cfg.set_suppress_nst(true);
        self.state.full(cfg, audio)?;
        let mut out = Output::default();
        let mut annotation = false;
        for seg in self.state.as_iter() {
            let text = seg.to_str_lossy()?;
            let text = text.trim();
            if text.starts_with(['(', '[']) {
                annotation = true
            }
            if annotation {
                if text.contains([')', ']']) {
                    annotation = false
                }
                continue;
            }
            if !text.chars().any(char::is_alphanumeric) {
                continue;
            }
            let mut conf = 0.;
            let mut count = 0;
            for i in 0..seg.n_tokens() {
                if let Some(t) = seg.get_token(i)
                    && t.token_id() < self.eot
                {
                    conf += t.token_probability();
                    count += 1;
                }
            }
            out.words.push(Word {
                word: text.to_string(),
                start: seg.start_timestamp() as f64 / 100.,
                end: seg.end_timestamp() as f64 / 100.,
                conf: conf / count.max(1) as f32,
            });
        }
        Ok(out)
    }
}

pub struct Engine {
    path: PathBuf,
    threads: usize,
    fast: Option<Ctc>,
    fallback: bool,
    second: Option<SecondPass>,
}
impl Engine {
    pub fn new(path: PathBuf) -> Self {
        let cores = std::thread::available_parallelism().map_or(4, usize::from);
        let threads = std::env::var("CUEPROOF_THREADS")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&n| (1..=16).contains(&n))
            .unwrap_or_else(|| cores.saturating_sub(2).clamp(2, 6))
            .min(cores);
        Self {
            path,
            threads,
            fast: None,
            fallback: false,
            second: None,
        }
    }
    pub fn run(&mut self, audio: &[f32], pass: Pass, lang: Language) -> Result<Output> {
        let now = Instant::now();
        if pass == Pass::Scan && self.fast.is_none() && !self.fallback {
            match Ctc::new(&self.path, self.threads) {
                Ok(model) => self.fast = Some(model),
                Err(error) => {
                    // The optional runtime can be missing on a clean Windows
                    // machine. Whisper is statically linked into the app.
                    eprintln!(
                        "Fast recognizer unavailable ({error}). Using Whisper. Timing is approximate."
                    );
                    self.fallback = true;
                }
            }
        }
        let mut out = if pass == Pass::Scan && !self.fallback {
            self.fast.as_mut().unwrap().scan(audio)?
        } else {
            if self.second.is_none() {
                self.second = Some(SecondPass::new(&self.path)?);
            }
            self.second
                .as_mut()
                .unwrap()
                .scan(audio, lang, self.threads)?
        };
        out.fallback = self.fallback && pass == Pass::Scan;
        out.elapsed_ms = now.elapsed().as_millis() as u64;
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn punctuation_in_a_pause_does_not_delay_the_last_word() {
        let scores = [1, 3, 3, 3, 3, 3, 2]
            .into_iter()
            .flat_map(|winner| (0..4).map(move |v| if v == winner { 0. } else { -20. }))
            .collect::<Vec<_>>();
        let words = decode(&scores, &[' ', 'a', '.', '\0']);
        assert_eq!(words[0].word, "a.");
        assert_eq!(words[0].end, 0.04);
    }
    #[test]
    fn collapse_repeats_keep_doubles_and_skip_pause() {
        let probs = [1, 1, 2, 1, 2, 2, 2, 2, 0, 1]
            .into_iter()
            .flat_map(|k| (0..3).map(move |i| if k == i { 0. } else { -10. }))
            .collect::<Vec<_>>();
        let words = decode(&probs, &[' ', 'а', '\0']);
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].word, "аа");
        assert_eq!(words[0].end, 0.16);
        assert_eq!(words[1].start, 0.36);
    }
}
