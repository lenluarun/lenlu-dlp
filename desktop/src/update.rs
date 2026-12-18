use crate::{license::signed, platform, Result, VERSION};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

const ENDPOINT: &str = "https://ogd.lenlu.me/api/dlp/updates";

fn version(v: &str) -> Result<[u32; 3]> {
    let parts: Vec<u32> = v
        .split('.')
        .map(str::parse)
        .collect::<std::result::Result<_, _>>()?;
    Ok(parts.try_into().map_err(|_| "Invalid version.")?)
}

pub struct Update {
    pub version: String,
    file: tempfile::TempPath,
    hash: String,
}
pub fn check() -> Result<Option<Update>> {
    let endpoint = format!("{ENDPOINT}/{}", platform());
    let client = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(15))
        .build();
    let response = client.get(&endpoint).call()?;
    let manifest = signed(&serde_json::from_str(&response.into_string()?)?)?;
    let v = manifest["version"].as_str().ok_or("Missing version.")?;
    if manifest["kind"] != "lenlu-dlp-update-v1"
        || manifest["platform"] != platform()
        || !v.chars().all(|c| c.is_ascii_digit() || c == '.')
    {
        return Err("Unexpected update.".into());
    }
    if version(v)? <= version(VERSION)? {
        return Ok(None);
    }
    let size = manifest["size"]
        .as_u64()
        .filter(|n| *n > 0 && *n <= 1 << 31)
        .ok_or("Invalid update size.")?;
    let hash = manifest["sha256"].as_str().ok_or("Missing digest.")?;
    let mut file = tempfile::Builder::new()
        .prefix("lenlu-update-")
        .suffix(if cfg!(windows) { ".exe" } else { ".archive" })
        .tempfile()?;
    let mut body = ureq::get(&format!("{endpoint}/{v}"))
        .timeout(Duration::from_secs(1800))
        .call()?
        .into_reader()
        .take(size + 1);
    let mut digest = Sha256::new();
    let mut buf = [0; 65536];
    loop {
        let len = body.read(&mut buf)?;
        if len == 0 {
            break;
        }
        digest.update(&buf[..len]);
        file.write_all(&buf[..len])?;
    }
    file.as_file().sync_all()?;
    if size != file.as_file().metadata()?.len() || format!("{:x}", digest.finalize()) != hash {
        return Err("Invalid update checksum.".into());
    }
    Ok(Some(Update {
        version: v.into(),
        file: file.into_temp_path(),
        hash: hash.into(),
    }))
}
impl Update {
    pub fn install(&self) -> Result<()> {
        let file: &Path = self.file.as_ref();
        let mut digest = Sha256::new();
        std::io::copy(&mut fs::File::open(file)?, &mut digest)?;
        if format!("{:x}", digest.finalize()) != self.hash {
            return Err("Update changed.".into());
        }
        if cfg!(windows) {
            Command::new(file)
                .args(["/VERYSILENT", "/NORESTART", "/SP-", "/LENLURESTART=1"])
                .spawn()?;
            return Ok(());
        }
        let mac = cfg!(target_os = "macos");
        let exe = std::env::current_exe()?;
        let root = exe
            .ancestors()
            .nth(if mac { 3 } else { 1 })
            .ok_or("Unknown installation directory.")?;
        let parent = root.parent().ok_or("Unknown installation parent.")?;
        let marker = if mac {
            "Contents/Resources/app/package.json"
        } else {
            "resources/app/package.json"
        };
        if !root.join(marker).is_file()
            || !root.ends_with(if mac {
                "Lenlu-DLP.app"
            } else {
                "Lenlu-DLP-linux-x64"
            })
        {
            return Err("Install through OGD to enable automatic upgrades in this folder.".into());
        }
        let stage = tempfile::Builder::new()
            .prefix(".dlp-update-")
            .tempdir_in(parent)?;
        let (payload, ok): (PathBuf, _) = if mac {
            (
                stage.path().join("Lenlu-DLP.app"),
                Command::new("/usr/bin/ditto")
                    .args(["-x", "-k"])
                    .arg(file)
                    .arg(stage.path())
                    .status()?,
            )
        } else {
            let dir = stage.path().join("app");
            fs::create_dir(&dir)?;
            let ok = Command::new("tar")
                .arg("-xzf")
                .arg(file)
                .arg("-C")
                .arg(&dir)
                .status()?;
            (dir, ok)
        };
        let relative = exe.strip_prefix(root)?;
        if !ok.success() || !payload.join(relative).is_file() || !payload.join(marker).is_file() {
            return Err("Incomplete upgrade.".into());
        }
        let backup = parent.join(format!("Lenlu-DLP-backup-{}", rand::random::<u64>()));
        fs::rename(root, &backup)?;
        if let Err(e) = fs::rename(&payload, root) {
            fs::rename(&backup, root)?;
            return Err(e.into());
        }
        if let Err(e) = Command::new(&exe).current_dir(root).spawn() {
            fs::rename(root, &payload)?;
            fs::rename(&backup, root)?;
            return Err(e.into());
        }
        Ok(())
    }
}
#[test]
fn ordered() {
    assert!(version("4.10.0").unwrap() > version("4.9.3").unwrap());
    assert!(version("4.7.0/..").is_err());
}
