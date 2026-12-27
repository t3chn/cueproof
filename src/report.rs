use super::V;
pub fn show(file: &V, flags: &[V], coverage: &V) {
    let shift = coverage["track_shift_ms"].as_i64();
    if let Some(d) = shift {
        eprintln!("{file}  Whole track {d:+} ms. Check the export offset.");
    }
    for f in flags {
        let code = f["code"].as_str().unwrap_or("unknown");
        if shift.is_some() && matches!(code, "drift" | "disjoint_time") {
            continue;
        }
        eprint!("{file}  ");
        if let Some(t) = f["at_ms"].as_i64() {
            eprint!(
                "{:02}:{:02}:{:02}.{:03}  ",
                t / 3600000,
                t / 60000 % 60,
                t / 1000 % 60,
                t % 1000
            );
        }
        if let Some(side) = f["side"].as_str() {
            eprint!("{side} ");
        }
        for key in ["segment", "cue", "word"] {
            if let Some(n) = f[key].as_u64() {
                eprint!("{key} {n}");
                if let Some(m) = f[format!("{key}_end")].as_u64()
                    && n != m
                {
                    eprint!("-{m}");
                }
                eprint!(" ");
            }
        }
        match code {
            "drift" | "disjoint_time" => eprintln!(
                "Start {:+.0} ms, end {:+.0} ms. Check sync.",
                f["start_delta_s"].as_f64().unwrap() * 1000.,
                f["end_delta_s"].as_f64().unwrap() * 1000.
            ),
            "ambiguous_unchecked" => {
                eprintln!("Repeated or reordered text. Check timing manually.")
            }
            "export_text" => eprintln!("Check wording or missing cues. Timing unchecked."),
            "internal_unchecked" => {
                eprintln!("Split or merge. Check internal boundaries manually.")
            }
            "overlap_review" => eprintln!("Check overlapping speakers."),
            _ => eprintln!("{code}. Inspect input and timing."),
        }
    }
}
