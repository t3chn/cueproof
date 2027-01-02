# Ear vs Subs · Ухо против титров

[Play in English](https://cueproof.heurema.dev/?lang=en) · [Сыграть на русском](https://cueproof.heurema.dev/?lang=ru) · [Web guide](../web/guide.md) · [Web на русском](../web/guide.ru.md)

[Download the game / Скачать игру](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Duel.html) · [Desktop guide](../desktop/README.md) · [Инструкция](../desktop/README.ru.md)

Open the saved HTML file in a modern browser. Switch **EN / RU** to play a different set of three recordings. Pick the subtitle you hear. After the last round, listen to a missed line, save your score or send a copy of the game to a friend. **Get Cueproof** takes you straight to the download picker. Mac defaults to Web. Windows x64 and Linux offer Desktop first. You can switch editions before downloading.

Откройте скачанный HTML двойным щелчком. Нажмите **RU** или **EN** и выберите, какие субтитры совпадают с голосом. В каждом языке свои три раунда. Нажмите **Скачать Cueproof**, чтобы сразу перейти к программе. На Mac основной вариант — Web. В меню можно выбрать и Desktop. Внизу есть пример с записью и двумя файлами SRT.

[![English game with three rounds of real recorded speech](ear-vs-subs.png)](https://github.com/t3chn/cueproof/releases/download/web-v0.5.0-beta.1/Cueproof-Duel.html)

The page needs no server. It uses embedded fonts, audio and artwork. It reads the browser language and platform to suggest a download. An explicit language choice is stored locally when available. A challenge file contains the original game, the chosen language and a score from zero to three. It contains no recording from the user. The sample is prepared in advance. Opening either guide or downloading the application connects to GitHub. The small timecode beside **Voices & credits** reveals a website address on hover or keyboard focus. Touch screens show the address directly. Only activating the link opens the site in a new tab. The link carries no score or page address.

## Rebuild and check

Use Python 3.11 or newer from the repository root. The complete page is written to `target/Cueproof-Duel.html`. The source template alone is incomplete.

```sh
python3 -B landing/build.py
```

Desktop archive sizes come from [archives.json](archives.json) and version from [desktop/Cargo.toml](../desktop/Cargo.toml). Web uses its [release manifest](../web/release.json). The quiz distributed with the Web beta has a different hash and different links from the one shipped with Desktop 0.4.2. Use the matching checksums.

```sh
cp web/releases/0.5.0-beta.1.sha256 target/SHA256SUMS
python3 -B landing/build.py --check --output target/Cueproof-Duel.html
npm install --prefix target/desktop/pw-new --ignore-scripts --no-audit --no-fund playwright-core@1.66.1
PW_CURRENT=1 node landing/check.cjs target/Cueproof-Duel.html
```

Use a fresh output directory if those paths are occupied. The offline test exercises both sets of spoken rounds, all five targets, the example audio, both SRTs, score card and challenge. The timecode link is intercepted locally. Platform profiles only check selection. The [live-site workflow](../.github/workflows/web-downloads.yml) clicks the actual buttons on native hosts, verifies checksums and opens the files. The hosted page adds optional feedback and reporting controls to the game, so its own expected digest is separate from the offline file.

## Credits

- [Recording list](assets/recordings.txt) from [Google FLEURS](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd), Conneau et al., *FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech* (2022), FLORES-101, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Cropped to short excerpts, peak-normalized and faded at the edges. The three English excerpts include a short silent tail. The incorrect choices are fictional. No endorsement is implied.
- The separate example uses the [English and Russian readings in Desktop](../desktop/examples/README.md). Each pair of SRT files shows the sample before and after correction.
- [Golos Text](assets/golostext-OFL.txt), [Oswald](assets/oswald-OFL.txt) and [Unbounded](assets/unbounded-OFL.txt) use the SIL Open Font License. The notices are in the page.
