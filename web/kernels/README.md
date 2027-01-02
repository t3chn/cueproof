# CPU kernels for the offline speech pass

The preview runs the pinned GigaAM v4 INT8 graph. The model, resampling, window boundaries, CTC decoding, word timing and subtitle builder are shared across all CPU choices. The choice changes how two ONNX Runtime CPU loops execute.

## Selection

The HTML contains the original ONNX Runtime Web 1.23.2 WebAssembly binary and four small patches. Each worker checks the runtime digest before patching a fresh buffer. A numerical test uses signed weights at both extremes and checks every result against scalar integer arithmetic. The test covers the main tile and the tail. A browser with basic SIMD can run the 16-bit kernel even when the two Relaxed SIMD kernels fail validation.

The first worker times the eligible routines on a small synthetic matrix in alternating order. The test compares all eligible kernels with the original MLAS multiplication. A measured advantage below 10% favors MLAS. The timing probe for MLAS extracts the verified loop with its own memory, a fixed scratch pointer and a null callback. It has no imports. In actual recognition the MLAS option leaves the whole original matrix routine intact. Later workers reuse the name in this tab, repeat the exactness test and verify the resulting module digest and WebAssembly structure. The app never requests a CPU identifier or sends benchmark data. The original runtime remains available if the optional routines fail validation. A failed integrity check of the base runtime stops loading.

| Kernel | Output tile | Inner step | Column block | Method |
| --- | ---: | ---: | ---: | --- |
| `mlas` | — | — | — | Original ONNX Runtime multiplication with optimized Gather |
| `gemm` | 5 × 16 | 4 | 256 | 8-bit products, twenty vector accumulators |
| `narrow` | 2 × 16 | 4 | 256 | The same arithmetic with eight accumulators |
| `wide` | 2 × 16 | 2 | 128 | Exact 16-bit products, standard SIMD |

## Why the integer products agree

For an unsigned activation `A`, its zero point `za`, a signed weight `B` and a zero weight zero point, the target is the sum of `(A - za) * B`. The 16-bit path widens each operand, accumulates into 32-bit lanes and subtracts `za * sum(B)` for each column.

The 8-bit paths use `x = A - 128` and `v = (B + 64) mod 128`, with `v` in 0 through 127. Write `B = v - 64 + 128 * q`, where `q` is −1 for weights below −64, +1 above 63, and zero otherwise. The accumulated expression is exact.

```text
sum(x * v) - 64 * sum(x) + (128 - za) * sum(B) + 128 * sum(q * x)
```

Only the last term needs sparse corrections. No weight is clipped. Every second operand of a relaxed dot is nonnegative and below 128. A signed pair sum is between −32,512 and 32,258, so even a backend that saturates pair sums cannot lose information. The bound on the inner dimension keeps the final and intermediate values in signed 32-bit range.

## Runtime contract

The narrow dispatch is specific to the exact binary pinned in [link.py](link.py). It checks the complete SHA-256, section counts, signatures, function-body hashes and unique dispatch sites. Existing function indices stay fixed. Each added function is a standalone leaf with no calls, global references, imports, data segments, relocations or memory growth. An ABI or compiler change requires another disassembly review.

* For MLAS function 6136, dispatch is after stack and thread scratch setup. Scratch is 36,928 bytes. The 8-bit panel and corrections need at most 33,792 bytes. The 16-bit path needs 33,280 bytes. Inputs must be unpacked unsigned activations and signed weights with zero weight offsets. The inner dimension must be a positive multiple of 128 up to 4,096. The column count must be a positive multiple of 16. Shape, flag, range, stride and offset checks precede any write. Rejected shapes continue through the original routine. On success the existing output processor still runs and the original stack pointer is restored.
* For the 64-bit-index Gather loop in function 6062, ONNX Runtime validates every index before dispatch. The leaf copies four-byte non-string entries in contiguous row spans and resolves negative indices. Other element widths, incompatible strides or unaligned arrays use the original path. The pinned graph and runtime own these buffers. This is an internal ABI, unsuitable for arbitrary model files or caller-supplied pointers.

## Recheck

From the project root, set `ORT_WEB` to the verified npm tarball and use the same Rust toolchain as the Web build.

```sh
python3 -B web/kernels/build.py
node web/tests/kernels.cjs target/web-kernels
python3 -B web/tests/runtime.py "$ORT_WEB" target/web-kernels
```

The scalar checks exercise extreme values, tails, multiple panels, nonzero subranges, per-column offsets, repeated writes, rejected cases and guard bytes. The runtime test checks two consecutive 180 × 512 outputs against the isolated MLAS reference and tries broken probes, edits, output digests and a damaged input. For the user-facing result also compare the actual offline browser exports, raw and formatted words, and timestamps against both the previous Web build and the packaged Desktop reference. A successful microbenchmark alone says nothing about those results.

## Sources

* [ONNX Runtime 1.23.2 MLAS dispatch](https://github.com/microsoft/onnxruntime/blob/v1.23.2/onnxruntime/core/mlas/lib/qgemm.cpp) and [structures](https://github.com/microsoft/onnxruntime/blob/v1.23.2/onnxruntime/core/mlas/inc/mlas.h)
* [ONNX Runtime CPU Gather](https://github.com/microsoft/onnxruntime/blob/v1.23.2/onnxruntime/core/providers/cpu/tensor/gather.cc)
* [WebAssembly Relaxed SIMD semantics](https://github.com/WebAssembly/relaxed-simd/blob/main/proposals/relaxed-simd/Overview.md)

The preview includes the upstream MIT license and the notice file for this exact Web runtime. The Rust kernels and link code are local modifications.
