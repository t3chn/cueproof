use super::{Findings, Shift, V, inspect, json};
use std::cell::RefCell;

// One worker owns one module. The host fills the input before calling compare_files.
thread_local! {
    static ISSUES: RefCell<Vec<Entry>> = const { RefCell::new(Vec::new()) };
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}
#[unsafe(no_mangle)]
pub extern "C" fn reserve_bytes(size: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|buf| {
        buf.resize(size, 0);
        buf.as_mut_ptr()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn compare_files(split: usize, is_json: bool, limit: u32) -> usize {
    BUFFER.with_borrow_mut(|buf| {
        let (a, b) = buf.split_at(split);
        let mut issues = Vec::<Entry>::new();
        let result = match (std::str::from_utf8(a), std::str::from_utf8(b)) {
            (Ok(a), Ok(b)) => match inspect(a, b, is_json, limit.into(), &mut issues) {
                Ok(timing) => {
                    let count = issues.len();
                    ISSUES.set(issues);
                    json!({"count":count,"timing":timing,"tolerance_ms":limit})
                }
                Err((side, code)) => json!({"side":side,"error":code}),
            },
            (Err(_), _) => json!({"side":"reference","error":"encoding"}),
            _ => json!({"side":"export","error":"encoding"}),
        };
        *buf = serde_json::to_vec(&result).unwrap();
        buf.len()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn result_ptr() -> *const u8 {
    BUFFER.with_borrow(|buf| buf.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn page(start: usize) -> usize {
    ISSUES.with_borrow(|issues| {
        BUFFER.with_borrow_mut(|buf| {
            let slice =
                &issues[start.min(issues.len())..start.saturating_add(40).min(issues.len())];
            *buf = serde_json::to_vec(
                &slice
                    .iter()
                    .map(|e| match e {
                        Entry::Shift(d) => {
                            let mut v = d.value();
                            v["until_ms"] = json!(d.until_ms);
                            v
                        }
                        Entry::Other(v) => v.clone(),
                    })
                    .collect::<Vec<_>>(),
            )
            .unwrap();
            buf.len()
        })
    })
}

// Materialize JSON only for the visible page of timing changes.
enum Entry {
    Shift(Shift),
    Other(V),
}
impl Findings for Vec<Entry> {
    fn push(&mut self, value: V) {
        Vec::push(self, Entry::Other(value))
    }
    fn shift(&mut self, change: Shift) {
        Vec::push(self, Entry::Shift(change))
    }
}
