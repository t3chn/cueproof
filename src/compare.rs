use super::{Findings, Shift};
use super::{Track, V, json};
use std::collections::HashMap;
use std::ops::Range;

fn unique(t: &Track) -> HashMap<&str, Option<usize>> {
    let mut map = HashMap::new();
    for (i, &(lo, hi, _)) in t.rows.iter().enumerate() {
        map.entry(&t.text[lo..hi])
            .and_modify(|v| *v = None)
            .or_insert(Some(i));
    }
    map
}

struct Audit<'a> {
    a: &'a Track,
    b: &'a Track,
    limit: i64,
    flags: &'a mut dyn Findings,
    checked: usize,
    skipped: usize,
    offset: Option<i64>,
}
impl Audit<'_> {
    fn group(&mut self, x: Range<usize>, y: Range<usize>) {
        let (start, end) = (self.a.rows[x.start].2.0, self.a.rows[x.end - 1].2.1);
        let (from, to) = (self.b.rows[y.start].2.0, self.b.rows[y.end - 1].2.1);
        let (ds, de) = (from - start, to - end);
        let location = || {
            let mut loc = json!({"segment":x.start+1,"cue":y.start+1,"at_ms":from});
            if x.len() > 1 || y.len() > 1 {
                loc["segment_end"] = json!(x.end);
                loc["cue_end"] = json!(y.end);
            }
            loc
        };
        if x.len() > 1 || y.len() > 1 {
            self.skipped += 2 * (x.len() + y.len() - 2);
            self.offset = None;
            let mut loc = location();
            loc["code"] = json!("internal_unchecked");
            self.flags.push(loc);
        }
        if start >= end || from >= to {
            self.skipped += 2;
            self.offset = None;
            let mut loc = location();
            loc["code"] = json!("invalid_time_unchecked");
            self.flags.push(loc);
            return;
        }
        self.checked += 2;
        if self.offset != Some(ds) || ds != de {
            self.offset = None;
        }
        let code = if to <= start || from >= end {
            "disjoint_time"
        } else if ds.abs().max(de.abs()) > self.limit {
            "drift"
        } else {
            return;
        };
        if x.len() == 1 && y.len() == 1 {
            self.flags.shift(Shift {
                segment: x.start + 1,
                cue: y.start + 1,
                at_ms: from,
                #[cfg(target_arch = "wasm32")]
                until_ms: to,
                start: ds,
                end: de,
                code,
            });
            return;
        }
        let mut loc = location();
        loc["code"] = json!(code);
        loc["start_delta_s"] = json!(ds as f64 / 1000.);
        loc["end_delta_s"] = json!(de as f64 / 1000.);
        self.flags.push(loc);
    }
    fn gap(&mut self, x: Range<usize>, y: Range<usize>) {
        if x.is_empty() && y.is_empty() {
            return;
        }
        self.offset = None;
        self.skipped += 2 * x.len().max(y.len());
        // Equal-length gaps give candidate positions only, never timing anchors.
        let n = if x.len() == y.len() { x.len() } else { 1 };
        for k in 0..n {
            let i = x.start + k;
            let j = y.start + k;
            let m = if n == 1 { x.end } else { i + 1 };
            let p = if n == 1 { y.end } else { j + 1 };
            let count = |t: &Track, l: usize, r: usize| {
                if l == r {
                    0
                } else {
                    t.text[t.rows[l].0..t.rows[r - 1].1].chars().count() as i64
                }
            };
            let repeated = i < m
                && j < p
                && self.a.text[self.a.rows[i].0..self.a.rows[m - 1].1]
                    == self.b.text[self.b.rows[j].0..self.b.rows[p - 1].1];
            self.flags.push(json!({"code":if repeated{"ambiguous_unchecked"}else{"export_text"},"segment":(i<m).then_some(i+1),"segment_end":(i<m).then_some(m),"cue":(j<p).then_some(j+1),"cue_end":(j<p).then_some(p),"at_ms":if j<p {self.b.rows.get(j)}else{self.a.rows.get(i)}.map(|r|r.2.0),"delta_chars":count(self.b,j,p)-count(self.a,i,m),"timing":"unchecked"}));
        }
    }
}

pub fn compare(a: Track, b: Track, limit: i64, flags: &mut dyn Findings) -> V {
    let mut audit = Audit {
        a: &a,
        b: &b,
        limit,
        flags,
        checked: 0,
        skipped: 0,
        offset: Some(b.rows[0].2.0 - a.rows[0].2.0),
    };
    if a.text == b.text {
        let (mut i, mut j) = (0, 0);
        while i < a.rows.len() {
            let (mut u, mut v) = (i, j);
            while a.rows[u].1 != b.rows[v].1 {
                if a.rows[u].1 < b.rows[v].1 {
                    u += 1
                } else {
                    v += 1
                }
            }
            audit.group(i..u + 1, j..v + 1);
            i = u + 1;
            j = v + 1;
        }
    } else {
        let (left, right) = (unique(&a), unique(&b));
        let (mut i, mut j) = (0, 0);
        for (u, &(lo, hi, _)) in a.rows.iter().enumerate() {
            let key = &a.text[lo..hi];
            if let (Some(Some(_)), Some(Some(&v))) =
                (left.get(key), right.get(key).map(Option::as_ref))
                && v >= j
            {
                audit.gap(i..u, j..v);
                audit.group(u..u + 1, v..v + 1);
                i = u + 1;
                j = v + 1;
            }
        }
        audit.gap(i..a.rows.len(), j..b.rows.len());
    }
    json!({"checked_edges":audit.checked,"unchecked_edges":audit.skipped,"track_shift_ms":audit.offset.filter(|d|*d!=0&&a.rows.len()>1)})
}
