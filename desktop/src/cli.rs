use crate::{
    Result,
    audio::{Request, seconds},
    engine::{Engine, Language, Pass, RATE},
};
use serde_json::json;
use std::io::{self, Read, Write};

pub fn transcribe(mut engine: Engine, language: Language, pass: Pass, events: bool) -> Result<()> {
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut buffer = vec![0u8; RATE * 2 * seconds(pass, language)];
    let (mut used, mut skip, mut offset) = (0, 0, 0u64);
    let mut first = true;
    if !events {
        write!(output, "{{\"segments\":[")?
    }
    loop {
        while used < buffer.len() {
            let n = input.read(&mut buffer[used..])?;
            if n == 0 {
                break;
            }
            used += n;
        }
        if used % 2 != 0 {
            return Err("incomplete PCM sample".into());
        }
        if used <= skip * 2 {
            break;
        }
        let last = used < buffer.len();
        let pcm = buffer[..used]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes(*b) as f32 / 32768.)
            .collect::<Vec<_>>();
        let mut block = Request {
            rate: RATE,
            skip,
            last,
            language,
            pass,
        }
        .run(&mut engine, &pcm)?;
        for words in [&mut block.result.words, &mut block.result.formatted] {
            for word in words {
                word.start = (word.start * 1000. + offset as f64 / 16.).round() / 1000.;
                word.end = (word.end * 1000. + offset as f64 / 16.).round() / 1000.;
            }
        }
        let end = (offset + (block.advance + block.skip) as u64) as f64 / RATE as f64;
        if events {
            serde_json::to_writer(&mut output, &json!({"through":end,"result":block.result}))?;
            writeln!(output)?;
            output.flush()?;
        } else {
            let words = &block.result.words;
            if let (Some(a), Some(b)) = (words.first(), words.last()) {
                if !first {
                    write!(output, ",")?
                }
                first = false;
                let text = words
                    .iter()
                    .map(|w| w.word.as_str())
                    .collect::<Vec<_>>()
                    .join(" ");
                serde_json::to_writer(
                    &mut output,
                    &json!({"text":text,"start":a.start,"end":b.end,"words":words}),
                )?;
            }
        }
        if last {
            break;
        }
        offset += block.advance as u64;
        skip = block.skip;
        buffer.copy_within(block.advance * 2..used, 0);
        used -= block.advance * 2;
    }
    if !events {
        writeln!(output, "]}}")?;
        if first {
            return Err("no speech recognized".into());
        }
    }
    Ok(())
}
