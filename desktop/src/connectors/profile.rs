//! Only the host ID, issued client IDs and a digest of the verified subjects
//! survive a restart. Never persist a key, access/refresh/ID token or email.
use super::{Error, Result, random};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Serialize, Deserialize, Clone)]
pub struct Registration {
    pub client: String,
    pub subject: String,
    pub welcomed: bool,
}

#[derive(Serialize, Deserialize)]
pub struct Profiles {
    pub host: String,
    pub accounts: Vec<Registration>,
}

pub fn location() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let root = PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support");
    #[cfg(windows)]
    let root = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    #[cfg(not(any(target_os = "macos", windows)))]
    let root = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|d| d.is_absolute())
        .or_else(|| Some(PathBuf::from(std::env::var_os("HOME")?).join(".config")))?;
    root.is_absolute().then(|| root.join("Cueproof"))
}

fn host_id() -> Result<String> {
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| Error::Storage)?;
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Ok(format!(
        "urn:uuid:{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
        u32::from_be_bytes(bytes[0..4].try_into().unwrap()),
        u16::from_be_bytes(bytes[4..6].try_into().unwrap()),
        u16::from_be_bytes(bytes[6..8].try_into().unwrap()),
        u16::from_be_bytes(bytes[8..10].try_into().unwrap()),
        u64::from_be_bytes(bytes[8..16].try_into().unwrap()) & 0x0000ffffffffffff_u64
    ))
}
fn options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
}

fn read(path: &Path) -> Result<Option<Profiles>> {
    if !path.try_exists().map_err(|_| Error::Storage)? {
        return Ok(None);
    }
    let meta = path.symlink_metadata().map_err(|_| Error::Storage)?;
    if !meta.is_file() || meta.len() > 128 * 1024 {
        return Err(Error::Storage);
    }
    let bytes = fs::read(path).map_err(|_| Error::Storage)?;
    let file: Profiles = serde_json::from_slice(&bytes).map_err(|_| Error::Storage)?;
    if file.host.len() != 45 || !file.host.starts_with("urn:uuid:") {
        return Err(Error::Storage);
    }
    Ok(Some(file))
}

pub fn count(root: Option<&Path>) -> Result<usize> {
    match root {
        Some(d) => Ok(read(&d.join("chatgpt.json"))?.map_or(0, |p| p.accounts.len())),
        None => Ok(0),
    }
}

// Lock across read, modify and atomic rename, including the initial host ID.
pub fn update<T>(root: &Path, edit: impl FnOnce(&mut Profiles) -> Result<T>) -> Result<T> {
    let mut dir = fs::DirBuilder::new();
    dir.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        dir.mode(0o700);
    }
    dir.create(root).map_err(|_| Error::Storage)?;
    if !root
        .symlink_metadata()
        .map_err(|_| Error::Storage)?
        .is_dir()
    {
        return Err(Error::Storage);
    }
    let lock = options()
        .create(true)
        .truncate(false)
        .open(root.join("chatgpt.lock"))
        .map_err(|_| Error::Storage)?;
    lock.try_lock().map_err(|_| Error::Busy)?;
    let file = root.join("chatgpt.json");
    let mut data = match read(&file)? {
        Some(p) => p,
        None => Profiles {
            host: host_id()?,
            accounts: vec![],
        },
    };
    let result = edit(&mut data)?;
    let bytes = serde_json::to_vec(&data).map_err(|_| Error::Storage)?;
    if bytes.len() > 128 * 1024 {
        return Err(Error::Storage);
    }
    let temp = root.join(format!("{}.tmp", random()?));
    let mut writer = options()
        .create_new(true)
        .open(&temp)
        .map_err(|_| Error::Storage)?;
    let save = writer.write_all(&bytes).and_then(|_| writer.sync_all());
    drop(writer);
    if save.and_then(|_| fs::rename(&temp, &file)).is_err() {
        let _ = fs::remove_file(temp);
        return Err(Error::Storage);
    }
    Ok(result)
}
