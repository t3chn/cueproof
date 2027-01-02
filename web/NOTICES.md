# Cueproof Web 0.5.0-beta.1

The HTML includes licenses under the credits. The accompanying
`Cueproof-Web-sources.zip` contains notices, codec libraries and their sources.
You only need the HTML to run Cueproof. Cueproof's own code is MIT licensed.
Its source, including the WebAssembly kernels and the packaging transformations,
is at https://github.com/t3chn/cueproof/tree/web-v0.5.0-beta.1.

## Audio, speech and text

* GigaAM v4 CTC INT8 and the vocabularies come from istupakov/gigaam-v4-onnx
  (base model ai-sage/GigaAM-v4). The preprocessor comes from onnx-asr 0.13.0.
  See `desktop/assets.json` and `scripts/desktop_assets.py` for exact sources.
* ONNX Runtime Web 1.23.2 is from npm. The Web build adapts the worker URL,
  uses a local model and optional WebAssembly kernels, and does not upload files.
  See `web/package.py`, `web/kernels` and the matching third-party notices.
* The editor uses Cueproof's v0.3.1 comparison module. Rust notices cover
  both lockfiles. The spoken examples are described in `samples.md`.

## Decoder sources and replacement

Mediabunny 1.66.8, @mediabunny/ac3 and @mediabunny/dts 1.66.8 use MPL 2.0.
The archive includes the Mediabunny sources and both original plugin packages.
The build uses the plugin worker entry points inside the local audio worker.
The replacement code is in `web/package.py` and `web/codecs.js`.

The plugins include FFmpeg (LGPL 2.1 or later), revision
`60a2818f76dcd1fee3155b1791304af104a0fc1b`. The archive includes its source,
build instructions, C bridges and the AC-3 build patch. You may replace the
libraries and debug your changes, including by reverse engineering as permitted
by the LGPL.

1. Unpack the plugin tarballs into separate directories. Follow the included
   `ac3-build.md` or `dts-build.md` with the supplied FFmpeg sources.
2. Rebuild the corresponding JavaScript package with the replacement library.
   Preserve the package paths, including the worker entry point and bundle.
   Put the resulting tarball at `target/desktop/downloads/mediabunny-ac3.tgz`
   or `target/desktop/downloads/mediabunny-dts.tgz` in your own checkout.
3. In your copy, set the matching input digest in `desktop/assets.json` to
   the new tarball's SHA-256. For changes to Mediabunny itself, rebuild the
   package in `target/speech/node_modules/mediabunny`. See the Web build guide
   in `web/README.md` and use the local packaging step to produce a new HTML.
   Modified builds will have different checksums from the official distribution.
