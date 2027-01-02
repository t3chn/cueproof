//! Bounded buffers for one Web Worker. JavaScript owns inference, Rust owns
//! resampling, window cuts, CTC decoding and word timing on both platforms.
#[path = "../../desktop/src/audio.rs"]
pub mod audio;
#[path = "../../desktop/src/speech.rs"]
pub mod speech;

use audio::{Request, Window};
use speech::{Language, Output, Pass, decode, vocabulary};
use std::cell::RefCell;
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

const RAW: &str = include_str!(concat!(env!("CUEPROOF_ASSETS"), "/v4_ctc_vocab.txt"));
const DISPLAY: &str = include_str!(concat!(env!("CUEPROOF_ASSETS"), "/v4_ctc_e2e_vocab.txt"));
const MAX_FRAMES: usize = (audio::SECONDS + 1) * 25;

struct State {
    pcm: Vec<f32>,
    input: Vec<f32>,
    pending: Option<Window>,
    raw: Vec<f32>,
    formatted: Vec<f32>,
    labels: [Vec<char>; 2],
    result: Vec<u8>,
}

impl State {
    fn new() -> Self {
        Self {
            pcm: Vec::new(),
            input: Vec::new(),
            pending: None,
            raw: Vec::new(),
            formatted: Vec::new(),
            labels: [
                vocabulary(RAW, 61).unwrap(),
                vocabulary(DISPLAY, 146).unwrap(),
            ],
            result: Vec::new(),
        }
    }
    fn reserve(&mut self, kind: u32, count: usize) -> *mut f32 {
        let buf = match kind {
            0 if count <= audio::MAX_BYTES / 4 => &mut self.pcm,
            1 if count <= MAX_FRAMES * 61 => &mut self.raw,
            2 if count <= MAX_FRAMES * 146 => &mut self.formatted,
            _ => return std::ptr::null_mut(),
        };
        buf.resize(count, 0.);
        buf.as_mut_ptr()
    }
    fn prepare(&mut self, req: Request) -> Result<usize> {
        self.pending = None;
        self.raw.clear();
        self.formatted.clear();
        self.result.clear();
        let (input, ctx) = req.prepare(&self.pcm)?;
        self.input = input.into_owned();
        self.pending = Some(ctx);
        Ok(self.input.len())
    }
    fn finish(&mut self) -> Result<usize> {
        let window = self.pending.take().ok_or("missing window")?;
        let out = if self.input.is_empty() {
            Output::default()
        } else {
            let [a, b] = &self.labels;
            if self.raw.is_empty()
                || !self.raw.len().is_multiple_of(a.len())
                || self.raw.len() / a.len() * b.len() != self.formatted.len()
                || self.raw.iter().chain(&self.formatted).any(|x| x.is_nan())
            {
                return Err("invalid CTC output".into());
            }
            Output {
                words: decode(&self.raw, a),
                formatted: decode(&self.formatted, b),
                ..Default::default()
            }
        };
        serde_json::to_writer(&mut self.result, &window.finish(out))?;
        Ok(self.result.len())
    }
}
thread_local! { static STATE: RefCell<State> = RefCell::new(State::new()); }

/// Returned views are valid only until the next allocating WASM call.
#[unsafe(no_mangle)]
pub extern "C" fn reserve(kind: u32, count: usize) -> *mut f32 {
    STATE.with_borrow_mut(|s| s.reserve(kind, count))
}
#[unsafe(no_mangle)]
pub extern "C" fn prepare(rate: usize, skip: usize, last: u32, english: u32) -> i32 {
    let req = Request {
        rate,
        skip,
        last: last != 0,
        language: if english == 0 {
            Language::Ru
        } else {
            Language::En
        },
        pass: Pass::Scan,
    };
    STATE.with_borrow_mut(|s| s.prepare(req).map_or(-1, |size| size as i32))
}
#[unsafe(no_mangle)]
pub extern "C" fn advance() -> usize {
    STATE.with_borrow(|s| s.pending.as_ref().map_or(0, Window::advance))
}
#[unsafe(no_mangle)]
pub extern "C" fn overlap() -> usize {
    STATE.with_borrow(|s| s.pending.as_ref().map_or(0, Window::skip))
}
#[unsafe(no_mangle)]
pub extern "C" fn signal() -> *const f32 {
    STATE.with_borrow(|s| s.input.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn finish() -> usize {
    STATE.with_borrow_mut(|s| s.finish().unwrap_or_default())
}
#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u8 {
    STATE.with_borrow(|s| s.result.as_ptr())
}
