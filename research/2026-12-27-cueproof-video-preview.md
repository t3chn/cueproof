# Offline video review, 2026-12-27

Local working tree based on b298ccc591990ab751038bfa7daf36784e0fcd92. No new release. Tested target/Cueproof-Video.html SHA-256 d55782a61e4dab47882694eaaca524a65adfb6e220e2e6e1f393bc282b8fb31e in headless Chrome on macOS via Playwright offline mode and a file URL. See ../speech/README.md for build and replay steps.

- Russian synthetic 15 s H.264/AAC. Found an intentional one-second delay (+1010/+1000 ms), omitted speech (5970–7440 ms) and a short wrong line (32 characters/s). Navigated to the second finding, applied timing and insertion, downloaded a separate SRT and reopened it without the timing warning. The model confused улице with улицы.
- English synthetic speech. Found passport vs ticket, also misheard in as and.
- Vosk public test.wav with two reference lines. Located the omitted middle utterance at 3930 ms. Its recognized text was unreliable. The outer lines matched.
- No audio track and silent track showed distinct warnings. Cancelled an active check and restarted. Repeated Russian sample, 120 seconds and 24 correct captions, took 20.432 seconds from second click to report. 16 matched. The same inflection error recurred eight times and was flagged as uncertain. This is a repeated sample, not an accuracy benchmark.
- Checked narrow layout at 375 px and the comparison demo with a 450 ms delay. Inspected target/video-report.png.

No Windows, Linux, very large video, multi-hour media, independent acceptance or production verification for this preview. No evidence for unsupervised text replacement.
