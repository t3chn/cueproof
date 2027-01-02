//! Model-independent CTC decoding shared by Desktop and the browser.
use crate::Result;
use serde::{Deserialize, Serialize};

pub const RATE: usize = 16_000;
#[derive(Clone, Copy, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Ru,
    En,
}
#[derive(Clone, Copy, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Pass {
    Scan,
    Verify,
}

#[derive(Serialize, Debug, Default, Clone)]
pub struct Word {
    pub word: String,
    pub start: f64,
    pub end: f64,
    pub conf: f32,
}

#[derive(Serialize, Default)]
pub struct Output {
    pub words: Vec<Word>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub formatted: Vec<Word>,
    pub elapsed_ms: u64,
    pub fallback: bool,
}

pub fn vocabulary(data: &str, classes: usize) -> Result<Vec<char>> {
    let mut result = Vec::new();
    for line in data.lines() {
        let (symbol, n) = line.split_once(' ').ok_or("invalid vocabulary")?;
        if n.parse::<usize>()? != result.len() {
            return Err("invalid vocabulary index".into());
        }
        match symbol {
            "▁" => result.push(' '),
            "<blk>" => result.push('\0'),
            t if t.chars().count() == 1 => result.push(t.chars().next().unwrap()),
            _ => return Err("invalid vocabulary token".into()),
        }
    }
    if result.len() != classes || result.last() != Some(&'\0') {
        return Err("unexpected class count".into());
    }
    Ok(result)
}

// Collapse adjacent CTC repeats before removing blanks. Timestamps come from
// the first and last emitted characters, never the following space after a pause.
pub fn decode(scores: &[f32], vocab: &[char]) -> Vec<Word> {
    let mut words = Vec::new();
    let mut word = Word::default();
    let mut prev = None;
    let mut prob = 0.;
    let mut count = 0;
    let flush = |w: &mut Word, sum: f32, len: usize, out: &mut Vec<Word>| {
        if len > 0 && w.word.chars().any(char::is_alphanumeric) {
            w.conf = ((sum / len as f32) * 1000.).round() / 1000.;
            out.push(std::mem::take(w));
        } else {
            *w = Word::default();
        }
    };
    for (frame, row) in scores.chunks_exact(vocab.len()).enumerate() {
        let blank = row.len() - 1;
        let mut best = 0;
        for i in 1..blank {
            if row[i] > row[best] {
                best = i
            }
        }
        // A small log-probability penalty on the CTC blank reduces dropped
        // characters on both languages. Confidence still uses the original score.
        if row[blank] - 0.6 > row[best] {
            best = blank;
        }
        if prev.replace(best) == Some(best) {
            continue;
        }
        match vocab[best] {
            '\0' => (),
            ' ' => {
                flush(&mut word, prob, count, &mut words);
                count = 0;
                prob = 0.;
            }
            ch => {
                if count == 0 {
                    word.start = (frame * 40) as f64 / 1000.
                }
                word.word.push(ch);
                // Punctuation may fire far into the pause following a phrase.
                // Keep it in the written version without extending its clock.
                if count == 0 || ch.is_alphanumeric() || "%€$£₽".contains(ch) {
                    word.end = ((frame + 1) * 40) as f64 / 1000.;
                }
                prob += row[best].exp().clamp(0., 1.);
                count += 1;
            }
        }
    }
    flush(&mut word, prob, count, &mut words);
    words
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn punctuation_in_a_pause_does_not_delay_the_last_word() {
        let scores = [1, 3, 3, 3, 3, 3, 2]
            .into_iter()
            .flat_map(|winner| (0..4).map(move |v| if v == winner { 0. } else { -20. }))
            .collect::<Vec<_>>();
        let words = decode(&scores, &[' ', 'a', '.', '\0']);
        assert_eq!(words[0].word, "a.");
        assert_eq!(words[0].end, 0.04);
    }
    #[test]
    fn collapse_repeats_keep_doubles_and_skip_pause() {
        let probs = [1, 1, 2, 1, 2, 2, 2, 2, 0, 1]
            .into_iter()
            .flat_map(|k| (0..3).map(move |i| if k == i { 0. } else { -10. }))
            .collect::<Vec<_>>();
        let words = decode(&probs, &[' ', 'а', '\0']);
        assert_eq!(words.len(), 2);
        assert_eq!(words[0].word, "аа");
        assert_eq!(words[0].end, 0.16);
        assert_eq!(words[1].start, 0.36);
    }
}
