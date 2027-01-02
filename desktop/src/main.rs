#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
mod audio;
mod cli;
mod connectors;
mod engine;
mod server;
mod speech;
use engine::{Engine, Language, Pass};
use std::path::PathBuf;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn resources() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let dir = exe.parent().ok_or("missing program directory")?;
    if cfg!(target_os = "macos") && dir.ends_with("MacOS") {
        Ok(dir.join("../Resources").canonicalize()?)
    } else {
        Ok(dir.join("resources").canonicalize()?)
    }
}

fn main() -> Result<()> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    match args.first().map(String::as_str) {
        Some("--version") => println!("Cueproof Desktop {}", env!("CARGO_PKG_VERSION")),
        Some("--help") => println!(
            "Cueproof Desktop\n  No arguments: open local interface\n  --listen: print private loopback URL instead\n  --transcribe ru|en [--verify] [--events]: read mono s16le 16 kHz PCM from stdin, emit JSON"
        ),
        Some("--transcribe") => {
            let lang = match args.get(1).map(String::as_str) {
                Some("ru") => Language::Ru,
                Some("en") => Language::En,
                _ => return Err("choose ru or en".into()),
            };
            if args[2..]
                .iter()
                .any(|a| !matches!(&a[..], "--events" | "--verify"))
            {
                return Err("unknown argument".into());
            }
            let pass = if args.iter().any(|x| x == "--verify") {
                Pass::Verify
            } else {
                Pass::Scan
            };
            cli::transcribe(
                Engine::new(resources()?),
                lang,
                pass,
                args.iter().any(|x| x == "--events"),
            )?
        }
        None => server::start(resources()?, true)?,
        Some("--listen") if args.len() == 1 => server::start(resources()?, false)?,
        _ => return Err("see --help".into()),
    };
    Ok(())
}
