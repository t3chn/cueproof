# Earlier browser experiment

This page documents the Vosk prototype. For the current single-file browser app, use [Cueproof Web](../web/guide.md). For current offline speech recognition, listening suggestions and Codex, use [Cueproof Desktop](../desktop/README.md). [Инструкция на русском](../desktop/README.ru.md). The file below is a local build output.

## Cueproof Video preview

After building it, open `target/Cueproof-Video.html` in desktop Chrome. Choose a video, an existing UTF-8 SRT and the spoken language. Use the timestamps to listen before changing anything. Save a new SRT and open it again to verify the edits. Files stay on the device. The published comparison tool and CLI do not include speech recognition.

The preview decodes the primary audio track with Mediabunny and WebCodecs, then passes mono samples to Vosk in a worker. The models are embedded. Only the selected model is unpacked. Recognition runs once per file and language until the page is cleared or closed. Word voting within a 12-second window estimates which speech belongs to each subtitle. Exact word matches allow a timing comparison. The other findings are suggestions for human review. Translations, paraphrases, repeated words, background noise and large shifts can produce incorrect matches. Audio must be decodable by the browser and at least 16 kHz.

## Local build

Run in the project root with Python 3.11+, Node, npm, Rust and the wasm32-unknown-unknown target available. Downloads are needed during the build only. The bundler verifies both model archives by SHA-256. The generated archive timestamps can vary between builds.

```sh
cargo build --release --lib --locked --target wasm32-unknown-unknown
python3 scripts/gui.py
mkdir -p target/speech
cp speech/package*.json target/speech/
npm ci --prefix target/speech --include=dev --ignore-scripts --no-audit --no-fund
for model in ru-0.22 en-us-0.15
do
  curl -fL "https://alphacephei.com/vosk/models/vosk-model-small-$model.zip" -o "target/$model.zip"
done
python3 scripts/speech.py
```

## Offline browser checks on macOS

Use installed Chrome and the Milena and Samantha voices. Voice versions can change recognition and timestamps. The scripts replace generated test files under target.

```sh
npm install --prefix target/gui-tools --ignore-scripts --no-audit --no-fund playwright-core@1.56.1
python3 -m pip install --target target/qa-tools imageio-ffmpeg==0.6.0
curl -fL https://raw.githubusercontent.com/alphacep/vosk-api/master/python/example/test.wav -o target/vosk-test.wav
echo "dcfea5712c43a43ba7ae8083afb39d36993e5a69c46e88b68aaa72b65cb615bb  target/vosk-test.wav" | shasum -a 256 -c -
python3 scripts/video-fixtures.py
node scripts/video-full.cjs
node scripts/video-long.cjs
```
