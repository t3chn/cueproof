#![no_std]
use core::arch::wasm32::unreachable;
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

#[inline(always)]
unsafe fn word(x: usize, p: usize) -> usize {
    *((x as *const usize).add(p))
}
#[inline(always)]
unsafe fn wide(x: usize, p: usize) -> i64 {
    *(word(x, p) as *const i64)
}

/// Fast path for contiguous numeric elements in ORT Gather. The pinned
/// caller validates all indices before dispatch. Bound the inner loop by
/// the current row to avoid a divide and a memory.copy call per element.
///
/// # Safety
/// The caller must supply the exact v1.23.2 closure ABI and validated
/// non-overlapping source and destination arrays. See kernels/README.md.
#[no_mangle]
pub unsafe extern "C" fn gather(state: usize, first: usize, limit: usize) -> i32 {
    let begin = word(first, 0);
    let end = word(limit, 0);
    if begin >= end || end > i32::MAX as usize {
        return 0;
    }
    let a = word(state, 1);
    if *(word(a, 6) as *const u8) != 0 || wide(a, 5) != 4 {
        return 0;
    }
    let inner = wide(a, 0);
    let src_step = wide(a, 1);
    let dst_step = wide(a, 2);
    let cols = wide(a, 4);
    if cols <= 0
        || cols > i32::MAX as i64
        || inner <= 0
        || inner > i32::MAX as i64
        || src_step <= 0
        || src_step > u32::MAX as i64
        || dst_step <= 0
        || dst_step > u32::MAX as i64
        || src_step < 4 * cols
        || dst_step < 4 * inner
        || src_step % 4 != 0
        || dst_step % 4 != 0
    {
        return 0;
    }
    let src_step = (src_step / 4) as usize;
    let dst_step = (dst_step / 4) as usize;
    let Some(inner) = core::num::NonZeroUsize::new(inner as usize) else {
        return 0;
    };
    let order = word(word(a, 3), 0) as *const i64;
    let src = word(word(a, 9), 0) as *const u32;
    let dst = word(word(a, 7), 0) as *mut u32;
    if !src.is_aligned() || !dst.is_aligned() || !order.is_aligned() {
        return 0;
    }
    let mut i = begin;
    while i < end {
        let group = i / inner;
        let lo = i % inner;
        let count = (end - i).min(inner.get() - lo);
        let from = src.add(group * src_step);
        let to = dst.add(group * dst_step + lo);
        for j in 0..count {
            let idx = *order.add(lo + j);
            let resolved = if idx < 0 { idx + cols } else { idx };
            *to.add(j) = *from.add(resolved as usize);
        }
        i += count;
    }
    1
}
