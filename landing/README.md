# Ear vs Subs · Ухо против титров

[Download the game / Скачать игру](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.1/Cueproof-Duel.html) · [Desktop guide](../desktop/README.md) · [Инструкция](../desktop/README.ru.md)

Open the saved HTML file in a modern browser. Switch **EN / RU** to play a different set of three recordings. Pick the subtitle you hear. After the last round, listen to a missed line, save your score or send a copy of the game to a friend. **Get Cueproof** takes you straight to the two Desktop workflows.

Откройте скачанный HTML двойным щелчком. Нажмите **RU** или **EN** и выберите, какие субтитры совпадают с голосом. В каждом языке свои три раунда. Нажмите **Скачать Cueproof**, чтобы сразу перейти к программе. Внизу есть пример с записью и двумя файлами SRT.

[![English game with three rounds of real recorded speech](ear-vs-subs.png)](https://github.com/t3chn/cueproof/releases/download/desktop-v0.4.1/Cueproof-Duel.html)

The page needs no server. It uses embedded fonts, audio and artwork. It reads the browser language and platform to suggest a download. An explicit language choice is stored locally when available. A challenge file contains the original game, the chosen language and a score from zero to three. It contains no recording from the user. The sample is prepared in advance. Opening the Desktop guide or downloading the application connects to GitHub. The small timecode beside **Voices & credits** reveals a website address on hover or keyboard focus. Touch screens show the address directly. Only activating the link opens the site in a new tab. The link carries no score or page address.

## Rebuild and check

Use Python 3.11 or newer from the repository root. The complete page is written to `target/Cueproof-Duel.html`. The source template alone is incomplete.

```sh
python3 -B landing/build.py
```

For a release, update the byte sizes in [archives.json](archives.json) from the verified native packages. The filenames and links follow the version in [desktop/Cargo.toml](../desktop/Cargo.toml). Keep the SHA-256 of the resulting HTML with the four native archive hashes. To compare an actual download with the source, put the public `SHA256SUMS` beside the game and run the following with the browser tools from [Desktop setup](../desktop/BUILD.md).

```sh
python3 -B landing/build.py --check --output target/desktop/downloaded/Cueproof-Duel.html
node landing/check.cjs target/desktop/downloaded/Cueproof-Duel.html
```

The browser test opens the file offline and blocks external requests. It checks the exact recordings, switching languages during a round, both sets of instructions, four archive URLs, WAV and SRT downloads, the score card, a second playable copy with the challenge score and the platform picker. It also tests the timecode by intercepting the new tab locally. Platform profiles test the picker only. [Check Desktop downloads](../.github/workflows/desktop-downloads.yml) also launches the downloaded applications on native runners.

## Credits

- [Recording list](assets/recordings.txt) from [Google FLEURS](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd), Conneau et al., *FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech* (2022), FLORES-101, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Cropped to short excerpts, peak-normalized and faded at the edges. The three English excerpts include a short silent tail. The incorrect choices are fictional. No endorsement is implied.
- The separate example uses the [English and Russian readings in Desktop](../desktop/examples/README.md). Each pair of SRT files shows the sample before and after correction.
- [Golos Text](assets/golostext-OFL.txt), [Oswald](assets/oswald-OFL.txt) and [Unbounded](assets/unbounded-OFL.txt) use the SIL Open Font License. The notices are in the page.
