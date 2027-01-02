#![no_std]
use core::arch::wasm32::*;
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

// The same checked entry point supports three register arrangements.
// The two 8-bit variants use different numbers of accumulators.
// The 16-bit variant needs ordinary SIMD only and uses a narrower panel.
const WIDE: bool = cfg!(wide);
const MR: usize = if cfg!(narrow) || WIDE { 2 } else { 5 };
const KC: usize = 128;
const NC: usize = if WIDE { 128 } else { 256 };
const PAIRS: usize = if WIDE { 2 } else { 4 };
const STRIDE: usize = 64 * KC / PAIRS;
const _: () = assert!(NC * (STRIDE / 16 + 4) <= 36928 && NC % 16 == 0);

// Relaxed-SIMD is exact here. Every lane of the second operand is in
// 0..=127, so no signed pair can overflow i16 on saturating machines.
#[inline(always)]
unsafe fn dot(x: v128, y: v128, z: v128) -> v128 {
    if WIDE {
        i32x4_add(i32x4_dot_i16x8(x, y), z)
    } else {
        i32x4_relaxed_dot_i8x16_i7x16_add(x, y, z)
    }
}
#[inline(always)]
unsafe fn load(p: *const u8) -> v128 {
    v128_load(p.cast())
}
#[inline(always)]
unsafe fn store(p: *mut u8, v: v128) {
    v128_store(p.cast(), v);
}
#[inline(always)]
unsafe fn splat(p: *const u8) -> v128 {
    if WIDE {
        i16x8_extend_low_u8x16(v128_load16_splat(p.cast()))
    } else {
        v128_xor(v128_load32_splat(p.cast()), i8x16_splat(-128))
    }
}

#[inline(always)]
unsafe fn prior(p: *const u8, bias: *const u8, block: usize) -> v128 {
    if WIDE && block == 0 {
        load(bias)
    } else {
        i32x4_add(load(p), load(bias))
    }
}

/// Compute C = (A - za) * B for MLAS' unpacked u8/s8, zero-B path.
/// Return zero before writing if any precondition fails. ORT owns all
/// arguments and the per-thread scratch area. See kernels/README.md.
///
/// # Safety
/// Only called at the verified MLAS dispatch point with valid matrix
/// ranges, non-overlapping buffers and 36,928 bytes of aligned scratch.
#[no_mangle]
pub unsafe extern "C" fn gemm(
    shape: *const usize,
    data: *const usize,
    r: usize,
    m: usize,
    s: usize,
    n: usize,
    tmp: *mut u8,
) -> i32 {
    let k = *shape.add(2);
    if k == 0
        || k > 4096
        || k % KC != 0
        || n == 0
        || n % 16 != 0
        || m == 0
        || m > (*shape).saturating_sub(r)
        || n > (*shape.add(1)).saturating_sub(s)
        || *data.add(1) < k
        || *data.add(4) < *shape.add(1)
        || *data.add(8) < *shape.add(1)
        || tmp.is_null()
        || *shape.cast::<u8>().add(12) != 0
        || *shape.cast::<u8>().add(13) != 1
        || *shape.cast::<u8>().add(14) != 0
        || *data.cast::<u8>().add(24) != 0
    {
        return 0;
    }
    let zb = *data.add(5) as *const u8;
    if zb.is_null() {
        return 0;
    }
    if *data.cast::<u8>().add(25) != 0 {
        for j in 0..n {
            if *zb.add(s + j) != 0 {
                return 0;
            }
        }
    } else if *zb != 0 {
        return 0;
    }
    let lda = *data.add(1);
    let ldb = *data.add(4);
    let ldc = *data.add(8);
    let a = (*data as *const u8).add(r * lda);
    let b = (*data.add(3) as *const u8).add(s);
    let c = (*data.add(7) as *mut i32).add(r * ldc + s);

    let za = *data.cast::<u8>().add(8) as i32;
    let alpha = if WIDE { -za } else { 128 - za };
    let ones = if WIDE { i16x8_splat(1) } else { i8x16_splat(1) };
    let zeros = i32x4_splat(0);
    if !WIDE {
        // x = A - 128, v = (B + 64) mod 128. Initialize each output with
        // -64 * sum(x). The inner loop adds x*v and (128-za)*sum(B).
        // For outliers only, restore the missing +128*x or -128*x below.
        for i in 0..m {
            let mut sa = zeros;
            for g in 0..k / 16 {
                let shifted = v128_xor(load(a.add(i * lda + g * 16)), i8x16_splat(-128));
                sa = dot(shifted, ones, sa);
            }
            let sum = i32x4_extract_lane::<0>(sa)
                + i32x4_extract_lane::<1>(sa)
                + i32x4_extract_lane::<2>(sa)
                + i32x4_extract_lane::<3>(sa);
            let bias = i32x4_splat(-64 * sum);
            for j in 0..n / 4 {
                v128_store(c.add(i * ldc + j * 4).cast(), bias);
            }
        }
    }
    let adj = tmp.add(STRIDE * (NC / 16));
    for ke in 0..k / KC {
        let ko = ke * KC;
        let mut no = 0;
        while no < n {
            let width = (n - no).min(NC);
            // Interleave four consecutive weight rows into sixteen dot
            // products per panel. Reuse this panel across all audio frames.
            for t in 0..width / 16 {
                let j = no + t * 16;
                let mut z0 = zeros;
                let mut z1 = zeros;
                let mut z2 = zeros;
                let mut z3 = zeros;

                if WIDE {
                    // Extend the signed weights before multiplication.
                    // The unsigned inputs need no offset or outlier pass.
                    for g in 0..KC / 2 {
                        let h = ko + g * 2;
                        let bp = b.add(h * ldb + j);
                        let d0 = load(bp);
                        let d1 = load(bp.add(ldb));
                        let x0 = i8x16_shuffle::<
                            0,
                            16,
                            1,
                            17,
                            2,
                            18,
                            3,
                            19,
                            4,
                            20,
                            5,
                            21,
                            6,
                            22,
                            7,
                            23,
                        >(d0, d1);
                        let x1 = i8x16_shuffle::<
                            8,
                            24,
                            9,
                            25,
                            10,
                            26,
                            11,
                            27,
                            12,
                            28,
                            13,
                            29,
                            14,
                            30,
                            15,
                            31,
                        >(d0, d1);
                        let pp = tmp.add(t * STRIDE + g * 64);
                        macro_rules! pack {
                            ($v:expr,$q:expr,$z:ident) => {{
                                let w = $v;
                                $z = i32x4_add($z, i32x4_dot_i16x8(w, ones));
                                store(pp.add($q * 16), w);
                            }};
                        }
                        pack!(i16x8_extend_low_i8x16(x0), 0, z0);
                        pack!(i16x8_extend_high_i8x16(x0), 1, z1);
                        pack!(i16x8_extend_low_i8x16(x1), 2, z2);
                        pack!(i16x8_extend_high_i8x16(x1), 3, z3);
                    }
                } else {
                    for g in 0..KC / 4 {
                        let h = ko + g * 4;
                        let bp = b.add(h * ldb + j);
                        let w0 = load(bp);
                        let w1 = load(bp.add(ldb));
                        let w2 = load(bp.add(2 * ldb));
                        let w3 = load(bp.add(3 * ldb));
                        let x0 = i8x16_shuffle::<
                            0,
                            16,
                            1,
                            17,
                            2,
                            18,
                            3,
                            19,
                            4,
                            20,
                            5,
                            21,
                            6,
                            22,
                            7,
                            23,
                        >(w0, w1);
                        let x1 = i8x16_shuffle::<
                            8,
                            24,
                            9,
                            25,
                            10,
                            26,
                            11,
                            27,
                            12,
                            28,
                            13,
                            29,
                            14,
                            30,
                            15,
                            31,
                        >(w0, w1);
                        let y0 = i8x16_shuffle::<
                            0,
                            16,
                            1,
                            17,
                            2,
                            18,
                            3,
                            19,
                            4,
                            20,
                            5,
                            21,
                            6,
                            22,
                            7,
                            23,
                        >(w2, w3);
                        let y1 = i8x16_shuffle::<
                            8,
                            24,
                            9,
                            25,
                            10,
                            26,
                            11,
                            27,
                            12,
                            28,
                            13,
                            29,
                            14,
                            30,
                            15,
                            31,
                        >(w2, w3);
                        let pp = tmp.add(t * STRIDE + g * 64);
                        macro_rules! pack {
                            ($v:expr,$q:expr,$z:ident) => {
                                let w = $v;
                                $z = dot(w, ones, $z);
                                let dst = pp.add($q * 16);
                                {
                                    let u = i8x16_add(w, i8x16_splat(64));
                                    let mut mask = i8x16_bitmask(u) as u32;
                                    while mask != 0 {
                                        let p = mask.trailing_zeros() as usize;
                                        mask &= mask - 1;
                                        let col = j + $q * 4 + p / 4;
                                        let row = h + p % 4;
                                        let sign = if (*b.add(row * ldb + col) as i8) < 0 {
                                            -128i32
                                        } else {
                                            128
                                        };
                                        for idx in 0..m {
                                            *c.add(idx * ldc + col) +=
                                                sign * (*a.add(idx * lda + row) as i32 - 128);
                                        }
                                    }
                                    store(dst, v128_and(u, i8x16_splat(127)));
                                }
                            };
                        }
                        pack!(i16x8_shuffle::<0, 8, 1, 9, 2, 10, 3, 11>(x0, y0), 0, z0);
                        pack!(i16x8_shuffle::<4, 12, 5, 13, 6, 14, 7, 15>(x0, y0), 1, z1);
                        pack!(i16x8_shuffle::<0, 8, 1, 9, 2, 10, 3, 11>(x1, y1), 2, z2);
                        pack!(i16x8_shuffle::<4, 12, 5, 13, 6, 14, 7, 15>(x1, y1), 3, z3);
                    }
                }
                let u = adj.add(t * 64);
                store(u, i32x4_mul(z0, i32x4_splat(alpha)));
                store(u.add(16), i32x4_mul(z1, i32x4_splat(alpha)));
                store(u.add(32), i32x4_mul(z2, i32x4_splat(alpha)));
                store(u.add(48), i32x4_mul(z3, i32x4_splat(alpha)));
            }
            let mut i = 0;
            while i < m {
                let mut t = 0;
                while t < width / 16 {
                    let j = no + t * 16;
                    let u = adj.add(t * 64);
                    let start = tmp.add(t * STRIDE);
                    // Use single rows for the tail.
                    macro_rules! tile{
                        ($(($row:expr,$ar:ident,$cr:ident,$d0:ident,$d1:ident,$d2:ident,$d3:ident)),*)=>{{
                            $(
                                let $ar=a.add((i+$row)*lda+ko);
                                let $cr=c.add((i+$row)*ldc+j).cast::<u8>();
                                let mut $d0=prior($cr,u,ke);
                                let mut $d1=prior($cr.add(16),u.add(16),ke);
                                let mut $d2=prior($cr.add(32),u.add(32),ke);
                                let mut $d3=prior($cr.add(48),u.add(48),ke);
                            )*
                            for h in 0..KC/PAIRS {
                                let p=start.add(h*64);
                                let b0=load(p);
                                let b1=load(p.add(16));
                                let b2=load(p.add(32));
                                let b3=load(p.add(48));
                                $(
                                    let av=splat($ar.add(h*PAIRS));
                                    $d0=dot(av,b0,$d0);
                                    $d1=dot(av,b1,$d1);
                                    $d2=dot(av,b2,$d2);
                                    $d3=dot(av,b3,$d3);
                                )*
                            }
                            $(
                                store($cr,$d0);
                                store($cr.add(16),$d1);
                                store($cr.add(32),$d2);
                                store($cr.add(48),$d3);
                            )*
                        }}
                    }
                    if i + MR > m {
                        tile!((0, a0, c0, d00, d01, d02, d03));
                    } else if MR == 2 {
                        tile!(
                            (0, a0, c0, d00, d01, d02, d03),
                            (1, a1, c1, d10, d11, d12, d13)
                        );
                    } else {
                        tile!(
                            (0, a0, c0, d00, d01, d02, d03),
                            (1, a1, c1, d10, d11, d12, d13),
                            (2, a2, c2, d20, d21, d22, d23),
                            (3, a3, c3, d30, d31, d32, d33),
                            (4, a4, c4, d40, d41, d42, d43)
                        );
                    }
                    t += 1;
                }
                i += if i + MR <= m { MR } else { 1 };
            }
            no += width;
        }
    }
    1
}
