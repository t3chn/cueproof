# Release fixtures

The two WebM videos contain the [credited Google FLEURS speech samples](../../examples/README.md) under CC BY 4.0. Each uses the original language, a simple test picture and Opus encoding. They contain no subtitle track. The silent MP4 carries the original text from [inside.srt](inside.srt) as timed text. No audio is present.

To generate fresh examples in a clean destination, run `python3 -B scripts/release-fixtures.py` from the repository root with FFmpeg 7.1. The script refuses to overwrite existing media.
