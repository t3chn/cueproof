# Offline text review in Cueproof Desktop

The optional offline check ranks differences between a subtitle and an automatic transcript. The speech recognizers and timing analysis run separately. No network connection or account is required. Only the user can edit a subtitle.

## Attribution

The two sets of coefficients were fitted locally using the English and Russian speech and transcripts in [Google FLEURS](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd), revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd`, distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See Conneau et al., *FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech*, 2022. The text is based on the FLORES-101 parallel corpus. No endorsement is implied.

## Changes and limitations

We decoded recordings from the development and test splits locally, normalized text, aligned lines, and generated substitutions, omissions and insertions. Both splits count as training inputs for this feature. The data includes readings of the short demo, so the demo is a functionality check. An unedited reference can still differ from the recording. An artificial change can be harmless. These training labels approximate the task.

A regularized logistic regression for each language uses 25 numbers describing differences in spelling, position, length and surrounding text. The English training set includes changes at varying positions in already disputed lines. The Russian set uses changes on lines that originally matched. The resulting coefficient lists contain no strings from the training corpus. Separate checks handle numbers, negations, names, dates, missing phrases and other changes. The rules can override the score.

A suggestion is advisory. It cannot identify the speaker's intent, confirm what was said or prove the file is correct. Check the audio, especially for amounts, names and missing words. No third-party language model or hosted account is included with the text feature.

The source tree includes `research/text-ranker.cjs`, `gui/text-weights.js`, `gui/text-review.js` and `research/text-quality.cjs`. The application also includes two attributed FLEURS audio samples. See the separate speech sample notice.
