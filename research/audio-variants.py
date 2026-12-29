"""Print a research-only audio.rs variant. Never edit the product in place."""
import argparse
from pathlib import Path

cli = argparse.ArgumentParser(description=__doc__)
cli.add_argument('variant', choices=['gain', 'weight', 'soft', 'envelope', 'careful'])
args = cli.parse_args()
original = Path('desktop/src/audio.rs').read_text()
baseline = '''// Silence gives the recognizer context at the outer edges. Only boost
// extremely quiet clips, and preserve relative levels within the window.
fn surround(samples: &[f32], margin: usize) -> Vec<f32> {
    let peak = samples.iter().fold(0f32, |peak, x| peak.max(x.abs()));
    let gain = (0.25 / peak.max(1e-5)).clamp(1., 32.);
    let mut out = vec![0.; samples.len() + 2 * margin];
    for (s, dst) in samples.iter().zip(&mut out[margin..]) {
        *dst = *s * gain;
    }
    out
}'''
envelope = '''// The recognizer can lose a much quieter voice that follows a loud one.
// Keep the waveform, timing analysis and playback unchanged, riding the gain
// only on the inference copy. A 480 ms lookahead avoids amplifying plosives.
fn surround(samples: &[f32], margin: usize) -> Vec<f32> {
    const STEP: usize = RATE / 25;
    let peaks = samples.chunks(STEP).map(|row|
        row.iter().fold(0f32, |peak, x| peak.max(x.abs()))
    ).collect::<Vec<_>>();
    let peak = peaks.iter().copied().fold(0_f32, f32::max);
    let gain = (0.25 / peak.max(1e-5)).clamp(1., 32.);
    let target = (peak * 0.125).min(0.025);
    let mut out = vec![0.; samples.len() + 2 * margin];
    let mut previous = 1.;
    let body = &mut out[margin..margin+samples.len()];
    for (i,(source,dest)) in samples.chunks(STEP).zip(body.chunks_mut(STEP)).enumerate() {
        let around = &peaks[i.saturating_sub(12)..(i+13).min(peaks.len())];
        let local = around.iter().copied().fold(0_f32, f32::max);
        let level = (target / local.max(0.0001)).clamp(1., 16.);
        if level == 1. && previous == 1. {
            for (x,y) in source.iter().zip(dest) {
                *y = *x * gain;
            }
        } else {
            let step = (level - previous) / source.len() as f32;
            for (j,(x,y)) in source.iter().zip(dest).enumerate() {
                *y = *x * gain * (previous + step * j as f32);
            }
        }
        previous = level;
    }
    out
}'''
weight = '''    let hi = energy.iter().fold(0_f32, |top, x| top.max(*x));
    // Keep a tie-breaker from overpowering real pauses at low volume.
    let tilt = 1e-10 * (hi * 4096.).clamp(0.001, 1.);
    let mut best = f32::INFINITY;'''
soft = '''    // The full range of the time preference is comparable to very
    // quiet speech. Fade it with signal power only if the whole window
    // is below -50 dBFS peak. Ordinary recordings short-circuit early.
    let mut scale = 0_f32;
    for sample in x {
        let power = sample * sample * 100_000.;
        if power >= 1. {
            scale = 1.;
            break;
        }
        scale = scale.max(power);
    }
    let tilt = 1e-10 * scale.max(0.001);
    let mut best = f32::INFINITY;'''


def replace(text, old, new):
    if text.count(old) != 1:
        raise SystemExit('Unexpected source version. Check the measurement manifest.')
    return text.replace(old, new)


if args.variant == 'gain':
    audio = replace(original, baseline, baseline.replace('1., 32.', '1., 1024.'))
elif args.variant in ('weight', 'soft'):
    audio = replace(original, '    let mut best = f32::INFINITY;', weight if args.variant == 'weight' else soft)
    audio = replace(audio, '(energy.len() - i) as f32 * 1e-10;', '(energy.len() - i) as f32 * tilt;')
else:
    if args.variant == 'careful':
        envelope = replace(envelope, '.min(0.025)', '.min(0.00625)')
    audio = replace(original, baseline, envelope)
print(audio, end='')
