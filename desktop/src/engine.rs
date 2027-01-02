//! Local ASR. All times are seconds relative to the start of this window.
pub use crate::speech::{Language, Pass, RATE};
use crate::speech::{Output, Word, decode, vocabulary};
use ort::{
    environment::Environment,
    logging::LogLevel,
    session::Session,
    value::{Tensor, TensorRef},
};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Instant,
};
use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
};

use crate::Result;

#[cfg(target_os = "macos")]
const RUNTIME: &str = "libonnxruntime.dylib";
#[cfg(target_os = "linux")]
const RUNTIME: &str = "libonnxruntime.so";
#[cfg(target_os = "windows")]
const RUNTIME: &str = "onnxruntime.dll";

struct Ctc {
    prep: Session,
    net: Session,
    raw: Vec<char>,
    formatted: Vec<char>,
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
            raw: vocabulary(&fs::read_to_string(data.join("v4_ctc_vocab.txt"))?, 61)?,
            formatted: vocabulary(&fs::read_to_string(data.join("v4_ctc_e2e_vocab.txt"))?, 146)?,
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

impl crate::audio::Request {
    pub fn run(self, engine: &mut Engine, input: &[f32]) -> Result<crate::audio::Block> {
        let (samples, window) = self.prepare(input)?;
        let result = if samples.is_empty() {
            Output::default()
        } else {
            engine.run(&samples, self.pass, self.language)?
        };
        Ok(window.finish(result))
    }
}
