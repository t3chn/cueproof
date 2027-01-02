//! Bounded audio windows shared by the desktop interface and the streaming CLI.
use crate::{
    Result,
    speech::{Language, Output, Pass, RATE, Word},
};
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, f64::consts::PI};

pub const SECONDS: usize = 28;
pub const RU_SECONDS: usize = 16;
pub const EN_SECONDS: usize = 22;
pub fn seconds(pass: Pass, language: Language) -> usize {
    match (pass, language) {
        (Pass::Verify, _) => SECONDS,
        (Pass::Scan, Language::Ru) => RU_SECONDS,
        (Pass::Scan, Language::En) => EN_SECONDS,
    }
}
pub const MAX_RATE: usize = 192_000;
pub const MAX_BYTES: usize = SECONDS * MAX_RATE * 4;

#[derive(Debug, Copy, Clone, Deserialize)]
pub struct Request {
    pub rate: usize,
    pub skip: usize,
    pub last: bool,
    pub language: Language,
    pub pass: Pass,
}

#[derive(Serialize)]
pub struct Block {
    #[serde(flatten)]
    pub result: Output,
    /// Input frames to discard. The rest begins with left context.
    pub advance: usize,
    /// Input frames at the start of the next request already accounted for.
    pub skip: usize,
}

impl Request {
    pub fn valid(self, n: usize) -> bool {
        (8000..=MAX_RATE).contains(&self.rate)
            && n > self.skip
            && self.skip <= self.rate
            && n <= self.rate * seconds(self.pass, self.language)
            && (self.last || n == self.rate * seconds(self.pass, self.language))
    }
    /// Keep the cut and voice boundaries across synchronous or asynchronous inference.
    pub fn prepare(self, input: &[f32]) -> Result<(Cow<'_, [f32]>, Window)> {
        if !self.valid(input.len()) || !input.iter().all(|v| v.is_finite() && v.abs() <= 16.0) {
            return Err("invalid audio window".into());
        }
        let rate = self.rate;
        let (cut, pad) = if self.last {
            (input.len(), 0)
        } else {
            boundary(input, rate)
        };
        let slice = &input[..(cut + pad).min(input.len())];
        let pcm = if rate == RATE {
            Cow::Borrowed(slice)
        } else {
            Cow::Owned(resample(slice, rate))
        };
        let margin = match (self.pass, self.language) {
            (Pass::Verify, _) => 0,
            (Pass::Scan, Language::Ru) => RATE * 24 / 100,
            (Pass::Scan, Language::En) => RATE / 5,
        };
        let left = self.skip as f64 / rate as f64;
        let right = cut as f64 / rate as f64;
        let quiet = pcm.len() < RATE / 10 || pcm.iter().all(|v| v.abs() < 0.00001);
        let spans = if self.pass == Pass::Scan && !quiet {
            let first = ((left * RATE as f64).round() as usize).min(pcm.len());
            let end = ((right * RATE as f64).round() as usize).min(pcm.len());
            voiced_spans(&pcm[first..end], left)
        } else {
            Vec::new()
        };
        let samples = if quiet {
            Cow::Borrowed(&[][..])
        } else if margin > 0 {
            Cow::Owned(surround(&pcm, margin))
        } else {
            pcm
        };
        Ok((
            samples,
            Window {
                cut,
                pad,
                margin,
                left,
                right,
                spans,
            },
        ))
    }
}

pub struct Window {
    cut: usize,
    pad: usize,
    margin: usize,
    left: f64,
    right: f64,
    spans: Vec<(f64, f64)>,
}

impl Window {
    pub fn advance(&self) -> usize {
        self.cut - self.pad
    }

    pub fn skip(&self) -> usize {
        self.pad
    }

    pub fn finish(self, mut result: Output) -> Block {
        let advance = self.advance();
        let skip = self.skip();
        let Self {
            cut: _,
            pad,
            margin,
            left,
            right,
            spans,
        } = self;
        for words in [&mut result.words, &mut result.formatted] {
            for word in &mut *words {
                word.start -= margin as f64 / RATE as f64;
                word.end -= margin as f64 / RATE as f64;
                // A CTC symbol can fire in the synthetic margin, especially on
                // quiet English recordings. Nothing outside the physical window
                // was heard, so assign these emissions to its nearest edge.
                if left == 0. && word.start < 0. {
                    word.start = 0.;
                    word.end = word.end.max(0.04);
                }
                if pad == 0 && word.end > right {
                    word.end = right;
                    word.start = word.start.min(right - 0.04);
                }
            }
            retain_window(words, left, right);
        }
        if !result.fallback && !result.words.is_empty() && !spans.is_empty() {
            refine_edges(&mut result.words, &spans);
            refine_edges(&mut result.formatted, &spans);
        }
        Block {
            result,
            advance,
            skip,
        }
    }
}

// Silence gives the recognizer context at the outer edges. Only boost
// extremely quiet clips, and preserve relative levels within the window.
fn surround(samples: &[f32], margin: usize) -> Vec<f32> {
    let peak = samples.iter().fold(0f32, |peak, x| peak.max(x.abs()));
    let gain = (0.25 / peak.max(1e-5)).clamp(1., 32.);
    let mut out = vec![0.; samples.len() + 2 * margin];
    for (s, dst) in samples.iter().zip(&mut out[margin..]) {
        *dst = *s * gain;
    }
    out
}

fn retain_window(words: &mut Vec<Word>, left: f64, right: f64) {
    words.retain_mut(|word| {
        let center = (word.start + word.end) * 0.5;
        word.start = word.start.max(left);
        word.end = word.end.min(right);
        center >= left && center < right && word.end > word.start
    })
}

// The acoustic model sometimes stretches a word across a quiet gap. Estimate
// the local noise floor using 20 ms frames. Dense or noisy recordings without
// enough dynamic range keep the model clock. No caption times enter this pass.
fn voiced_spans(samples: &[f32], base: f64) -> Vec<(f64, f64)> {
    let energy: Vec<f32> = samples
        .as_chunks::<{ RATE / 50 }>()
        .0
        .iter()
        .map(|frame| frame.iter().map(|x| x * x).sum::<f32>() / frame.len() as f32)
        .collect();
    let n = energy.len();
    if n < 15 {
        return vec![];
    }
    let mut sorted = energy.clone();
    sorted.sort_unstable_by(f32::total_cmp);
    let lo = sorted[(n - 1) / 10];
    let hi = sorted[(n - 1) * 95 / 100];
    // Require 24 dB between the local floor and loud speech. On a noisy
    // recording a quieter speaker can sit just above that floor. Pulling
    // their words back to the previous speaker is worse than the CTC clock.
    if hi < 1e-9 || lo * 256. > hi {
        return vec![];
    }
    let threshold = (lo * 6.).max(hi * 0.001).min(hi * 0.025);
    let active = (0..n).filter(|&i| {
        energy[i.saturating_sub(2)..n.min(i + 3)]
            .iter()
            .filter(|&&p| p > threshold)
            .count()
            >= 3
    });
    let mut spans = vec![];
    let mut start = None;
    let mut last = 0;
    let mut emit = |first: usize, end: usize| {
        if end - first >= 10 {
            spans.push((
                base + first.saturating_sub(3) as f64 * 0.02,
                base + (end + 5) as f64 * 0.02,
            ));
        }
    };
    for frame in active {
        if let Some(first) = start
            && frame - last > 20
        {
            emit(first, last);
            start = None;
        }
        start.get_or_insert(frame);
        last = frame;
    }
    if let Some(first) = start {
        emit(first, last)
    }
    spans
}

// A pause may move the outer edge inward by at most 1.1 seconds. Blend that
// change into a short neighbourhood while retaining word order and duration.
// Never trim an entire word, fill silence, or change the transcription here.
fn refine_edges(words: &mut [Word], spans: &[(f64, f64)]) {
    let mut i = 0;
    for (k, &(lo, hi)) in spans.iter().enumerate() {
        let mid = spans.get(k + 1).map_or(f64::INFINITY, |s| (hi + s.0) * 0.5);
        let mut j = i;
        while j < words.len() && (words[j].start + words[j].end) * 0.5 < mid {
            j += 1
        }
        if j == i {
            continue;
        }
        let first = words[i].start;
        let last = words[j - 1].end;
        let length = last - first;
        let adjust = |d: f64| if d > 0.08 && d < 1.1 { d } else { 0. };
        let a = adjust(lo - first);
        let b = adjust(last - hi);
        if a + b > 0. && length - a - b > 0.25_f64.max(length * 0.45) {
            let window = length.min(2_f64.max(2. * (a + b)));
            let refine = |t: f64| {
                t + a * (1. - (t - first) / window).max(0.) - b * (1. - (last - t) / window).max(0.)
            };
            for w in &mut words[i..j] {
                w.start = refine(w.start);
                w.end = refine(w.end);
            }
        }
        i = j;
    }
}

// Aim for a natural pause, never an unbounded wait for silence. If the voice
// continues across the seam each side gets a second of extra acoustic context.
fn boundary(x: &[f32], rate: usize) -> (usize, usize) {
    let slice = rate / 50;
    let from = rate * ((x.len() / rate) * 63 / 100);
    let to = x.len() - rate;
    let energy: Vec<f32> = x[from..to]
        .chunks_exact(slice)
        .map(|w| w.iter().map(|s| s * s).sum::<f32>() / slice as f32)
        .collect();
    let mut best = f32::INFINITY;
    let mut index = 0;
    for (i, frames) in energy.windows(14).enumerate() {
        let avg = frames.iter().sum::<f32>() / frames.len() as f32;
        // Small tie-breaker favours later cuts in truly quiet regions.
        let score = avg + (energy.len() - i) as f32 * 1e-10;
        if score < best {
            best = score;
            index = i + 7
        }
    }
    let pad = if best < 0.0001 { 0 } else { rate };
    (from + index * slice, pad)
}

// Windowed sinc interpolation, with cached phases for common 48 and 44.1 kHz
// sources. Decimating by dropping samples would alias high frequencies into speech.
fn resample(x: &[f32], rate: usize) -> Vec<f32> {
    // A 48 kHz window overflows 32-bit sample products after 5.59 seconds.
    let count = ((x.len() as u64 * RATE as u64 + rate as u64 / 2) / rate as u64) as usize;
    let cutoff = (RATE as f64 / rate as f64).min(1.) * 0.92;
    let radius = (8. / cutoff).ceil() as usize;
    let mut divisor = RATE;
    let mut b = rate;
    while b != 0 {
        (divisor, b) = (b, divisor % b)
    }
    let phases = (RATE / divisor).min(1024);
    let mut table = Vec::with_capacity(2 * radius * phases);
    for phase in 0..phases {
        let mut sum = 0.;
        let base = table.len();
        for tap in 0..radius * 2 {
            let dx = tap as f64 - radius as f64 + 1. - phase as f64 / phases as f64;
            let a = dx * PI * cutoff;
            let sinc = if a.abs() < 1e-8 { 1. } else { a.sin() / a };
            let k = (sinc * (0.5 + 0.5 * (PI * dx / radius as f64).cos())) as f32;
            table.push(k);
            sum += k;
        }
        for k in &mut table[base..] {
            *k /= sum
        }
    }
    let mut buf = vec![0.; radius - 1];
    buf.extend_from_slice(x);
    buf.resize(buf.len() + radius * 2, 0.);
    let mut out = Vec::with_capacity(count);
    for n in 0..count {
        let offset = n as u64 * rate as u64;
        let phase = (offset % RATE as u64) as usize * phases / RATE;
        let k = &table[phase * radius * 2..(phase + 1) * radius * 2];
        let samples = &buf[(offset / RATE as u64) as usize..][..k.len()];
        let mut lanes = [0f32; 4];
        for (i, (&s, &a)) in samples.iter().zip(k).enumerate() {
            lanes[i % 4] += s * a
        }
        out.push(lanes.iter().sum());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resampling_preserves_voice_and_rejects_ultrasonic_aliases() {
        for rate in [8000, 11025, 22050, 44100, 48000, 96000, 192000] {
            for hz in [1200, 12000] {
                if hz >= rate / 2 {
                    continue;
                }
                let x = (0..rate)
                    .map(|i| (i as f64 * 2. * PI * hz as f64 / rate as f64).sin() as f32)
                    .collect::<Vec<_>>();
                let y = resample(&x, rate);
                assert_eq!(y.len(), RATE);
                let rms = (y[100..y.len() - 100].iter().map(|v| v * v).sum::<f32>()
                    / (y.len() - 200) as f32)
                    .sqrt();
                if hz == 1200 {
                    assert!((0.68..0.73).contains(&rms))
                } else {
                    assert!(rms < 0.01)
                }
            }
        }
    }
    #[test]
    fn cuts_in_quiet_region_otherwise_keeps_context() {
        let mut x = vec![0.3; RATE * SECONDS];
        assert_eq!(boundary(&x, RATE).1, RATE);
        x[23 * RATE..24 * RATE].fill(0.);
        let (cut, pad) = boundary(&x, RATE);
        assert!((23 * RATE..24 * RATE).contains(&cut));
        assert_eq!(pad, 0);
    }
    #[test]
    fn pause_refinement_moves_edges_only_and_preserves_order() {
        let mut audio = vec![0.; 5 * RATE];
        audio[RATE..2 * RATE].fill(0.18);
        audio[3 * RATE..4 * RATE].fill(-0.12);
        audio[RATE / 4] = 0.8; // An isolated click cannot move the boundary.
        let spans = voiced_spans(&audio, 0.);
        assert_eq!(spans.len(), 2);
        let mut words: Vec<_> = [(0.4, 0.9), (0.94, 2.5), (2.6, 3.8), (4., 4.7)]
            .into_iter()
            .enumerate()
            .map(|(i, (start, end))| Word {
                word: i.to_string(),
                start,
                end,
                ..Word::default()
            })
            .collect();
        refine_edges(&mut words, &spans);
        assert!(words[0].start >= 0.9 && words[1].end <= 2.15);
        assert!(words[2].start >= 2.9 && words[3].end <= 4.15);
        assert!(words.iter().all(|w| w.end > w.start));
        assert!(words.windows(2).all(|pair| pair[0].end <= pair[1].start));
        assert_eq!(words[2].word, "2");
        assert!(voiced_spans(&vec![0.2; RATE], 0.).is_empty());
    }

    #[test]
    fn preserve_short_replies_under_a_high_background_floor() {
        let mut audio = vec![0.009; RATE * 8];
        audio[RATE..RATE * 4].fill(0.10);
        audio[RATE * 4 + RATE / 3..RATE * 4 + RATE / 2].fill(0.014);
        assert!(voiced_spans(&audio, 0.).is_empty());
        audio[..RATE].fill(0.);
        audio[RATE * 5..].fill(0.);
        assert!(!voiced_spans(&audio, 0.).is_empty());
    }
    #[test]
    fn exact_boundary_is_owned_by_the_next_block() {
        let mut a = vec![Word {
            start: 0.8,
            end: 1.2,
            ..Word::default()
        }];
        let mut b = a.clone();
        retain_window(&mut a, 0., 1.);
        retain_window(&mut b, 1., 2.);
        assert!(a.is_empty());
        assert_eq!(b[0].start, 1.);
    }
}
