use crate::{license, Result};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
pub fn open(target: &str) -> Result<()> {
    let cmd = if cfg!(windows) {
        "explorer.exe"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    Command::new(cmd).arg(target).spawn()?;
    Ok(())
}

fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str().ok_or_else(|| format!("Missing {k}.").into())
}
pub fn config() -> Result<Value> {
    let p = license::state_dir()?.join("settings.json");
    if p.exists() {
        let bytes = fs::read(&p)?;
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(settings) if settings.is_object() && settings["outtmpl"].is_string() => {
                return Ok(settings)
            }
            _ => {
                fs::rename(
                    &p,
                    p.with_extension(format!("invalid-{}", rand::random::<u64>())),
                )?;
            }
        }
    }
    let dir = dirs::download_dir()
        .or_else(dirs::home_dir)
        .ok_or("Profile unavailable.")?
        .join("LENLU DLP");
    Ok(json!({"outtmpl":dir.join("%(title)s.%(ext)s"),"format":"best","embedmetadata":true}))
}
pub fn folder(value: &Value) -> Result<PathBuf> {
    let p = Path::new(text(value, "outtmpl")?)
        .parent()
        .filter(|p| p.is_absolute() && p.parent().is_some())
        .ok_or("Select an absolute download folder.")?;
    fs::create_dir_all(p)?;
    Ok(p.canonicalize()?)
}
pub fn media_file(dir: &Path, name: &str) -> Result<PathBuf> {
    let file = dir.join(name);
    if Path::new(name).file_name() != Some(name.as_ref())
        || !file.symlink_metadata()?.is_file()
        || file.canonicalize()?.parent() != Some(dir)
        || !valid(name)
    {
        return Err("Invalid media file.".into());
    }
    Ok(file)
}
pub fn valid(name: &str) -> bool {
    !name.starts_with('.')
        && matches!(
            name.rsplit('.')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str(),
            "mp4"
                | "m4v"
                | "mov"
                | "mp3"
                | "aac"
                | "m4a"
                | "webm"
                | "mkv"
                | "flac"
                | "wav"
                | "opus"
                | "ogg"
                | "avi"
                | "mka"
                | "mpg"
                | "srt"
                | "vtt"
                | "jpg"
                | "jpeg"
                | "png"
                | "webp"
                | "ts"
                | "3gp"
                | "mpga"
                | "oga"
                | "ogv"
                | "flv"
        )
}
pub fn library(dir: &Path) -> Result<Value> {
    let mut files = vec![];
    for item in fs::read_dir(dir)?.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        if !valid(&name) || !item.file_type()?.is_file() {
            continue;
        }
        let Ok(data) = item.metadata() else { continue };
        files.push(json!({"name":name,"size":data.len(),"modified":data.modified()?.duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()}));
    }
    files.sort_by_key(|v| std::cmp::Reverse(v["modified"].as_u64()));
    Ok(json!(files))
}

pub fn lock_profile() -> Result<(PathBuf, fs::File)> {
    use std::{
        thread,
        time::{Duration, Instant},
    };
    let root = license::state_dir()?;
    fs::create_dir_all(&root)?;
    let lock = fs::File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join("instance.lock"))?;
    // An upgraded process can start before its predecessor has released the profile.
    if std::env::args().nth(1).as_deref() == Some("--after-upgrade") {
        let start = Instant::now();
        loop {
            if lock.try_lock().is_ok() {
                break;
            }
            if start.elapsed() > Duration::from_secs(12) {
                return Err("Close the previous window and reopen LENLU DLP.".into());
            }
            thread::sleep(Duration::from_millis(100));
        }
    } else if lock.try_lock().is_err() {
        return Err("LENLU DLP is already running.".into());
    }
    Ok((root, lock))
}
