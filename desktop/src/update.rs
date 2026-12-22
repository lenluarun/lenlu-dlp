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
    if !v.split('.').all(|p| {
        (1..=5).contains(&p.len())
            && (p == "0" || !p.starts_with('0'))
            && p.bytes().all(|b| b.is_ascii_digit())
    }) {
        return Err("Invalid version.".into());
    }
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
pub fn check(progress: impl FnMut(u64, u64)) -> Result<Option<Update>> {
    if !cfg!(any(
        target_arch = "x86_64",
        all(target_os = "macos", target_arch = "aarch64")
    )) {
        return Err("Updates are unavailable for this architecture.".into());
    }
    let endpoint = format!("{ENDPOINT}/{}", platform());
    let Some(manifest) = available(platform())? else {
        return Ok(None);
    };
    let v = manifest["version"].as_str().ok_or("Missing version.")?;
    let size = manifest["size"].as_u64().ok_or("Missing size.")?;
    let hash = manifest["sha256"].as_str().ok_or("Missing hash.")?;
    download(endpoint, v, size, hash, progress)
}

fn available(channel: &str) -> Result<Option<serde_json::Value>> {
    let endpoint = format!("{ENDPOINT}/{channel}");
    let client = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(15))
        .build();
    let response = client.get(&endpoint).call()?;
    if response.status() != 200 {
        return Err("Update unavailable.".into());
    }
    let manifest = signed(&serde_json::from_str(&response.into_string()?)?)?;
    let v = manifest["version"].as_str().ok_or("Missing version.")?;
    if manifest["kind"] != "lenlu-dlp-update-v1"
        || manifest["platform"] != channel
        || !v.chars().all(|c| c.is_ascii_digit() || c == '.')
    {
        return Err("Unexpected update.".into());
    }
    if version(v)? <= version(VERSION)? {
        return Ok(None);
    }
    manifest["size"]
        .as_u64()
        .filter(|n| *n > 0 && *n <= 1 << 31)
        .ok_or("Invalid update size.")?;
    manifest["sha256"]
        .as_str()
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("Missing digest.")?;
    Ok(Some(manifest))
}

#[cfg(feature = "classic-windows")]
pub fn classic_version() -> Result<Option<String>> {
    Ok(available("winclassic")?.and_then(|m| m["version"].as_str().map(str::to_owned)))
}

fn download(
    endpoint: String,
    v: &str,
    size: u64,
    hash: &str,
    progress: impl FnMut(u64, u64),
) -> Result<Option<Update>> {
    let file = tempfile::Builder::new()
        .prefix("lenlu-update-")
        .suffix(if cfg!(windows) { ".exe" } else { ".archive" })
        .tempfile()?;
    let response = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(1800))
        .build()
        .get(&format!("{endpoint}/{v}"))
        .call()?;
    if response.status() != 200 {
        return Err("Update unavailable.".into());
    }
    receive(response.into_reader(), file.as_file(), size, hash, progress)?;
    file.as_file().sync_all()?;
    Ok(Some(Update {
        version: v.into(),
        file: file.into_temp_path(),
        hash: hash.into(),
    }))
}
fn receive(
    mut body: impl Read,
    mut file: impl Write,
    size: u64,
    hash: &str,
    mut progress: impl FnMut(u64, u64),
) -> Result<()> {
    let mut digest = Sha256::new();
    let mut received = 0u64;
    let mut buf = [0; 65536];
    let mut percent = None;
    loop {
        let n = body.read(&mut buf)?;
        if n == 0 {
            break;
        }
        received += n as u64;
        if received > size {
            return Err("Oversized update.".into());
        }
        file.write_all(&buf[..n])?;
        digest.update(&buf[..n]);
        let next = received * 100 / size;
        if percent != Some(next) && received < size {
            progress(received, size);
            percent = Some(next);
        }
    }
    if received != size || format!("{:x}", digest.finalize()) != hash {
        return Err("Invalid update checksum.".into());
    }
    progress(size, size);
    Ok(())
}

// Require a trusted OS signature and continuity with the running publisher
// in addition to the signed manifest. Paths never enter shell source text.
#[cfg(windows)]
fn verify_windows(file: &Path) -> Result<()> {
    let shell = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Missing system directory.")?)
        .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let status=crate::media::command(&shell)
        .env("LENLU_CURRENT_EXE",std::env::current_exe()?)
        .env("LENLU_NEXT_EXE",file)
        .args(["-NoLogo","-NoProfile","-NonInteractive","-Command",r#"
            $ErrorActionPreference = 'Stop'
            $current = Get-AuthenticodeSignature -LiteralPath $env:LENLU_CURRENT_EXE
            $next = Get-AuthenticodeSignature -LiteralPath $env:LENLU_NEXT_EXE
            if ($current.Status -ne 'Valid' -or $next.Status -ne 'Valid' -or
                -not $current.TimeStamperCertificate -or -not $next.TimeStamperCertificate -or
                $current.SignerCertificate.Thumbprint -ne $next.SignerCertificate.Thumbprint) { exit 1 }
        "#]).status()?;
    if !status.success() {
        return Err("Could not verify the publisher of this update.".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn verify_mac(current: &Path, payload: &Path) -> Result<()> {
    let info = Command::new("/usr/bin/codesign")
        .args(["-dv", "--verbose=4"])
        .arg(current)
        .output()?;
    let details = String::from_utf8(info.stderr)?;
    let team = details
        .lines()
        .find_map(|l| l.strip_prefix("TeamIdentifier="))
        .filter(|s| {
            s.len() == 10
                && s.bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        })
        .ok_or("This installation has no verified developer team.")?;
    let requirement = format!(
        r#"anchor apple generic and identifier "com.lenlu.dlp" and certificate leaf[subject.OU] = "{team}""#
    );
    for app in [current, payload] {
        if !Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict", "-R", &requirement])
            .arg(app)
            .status()?
            .success()
        {
            return Err("Unexpected app signing identity.".into());
        }
    }
    if !Command::new("/usr/sbin/spctl")
        .args(["--assess", "--type", "execute"])
        .arg(payload)
        .status()?
        .success()
    {
        return Err("macOS did not approve the update.".into());
    }
    Ok(())
}

fn staged_version(binary: &Path, expected: &str) -> Result<bool> {
    let output = crate::media::command(binary).arg("--version").output()?;
    Ok(output.status.success()
        && std::str::from_utf8(&output.stdout)?.trim() == format!("LENLU DLP {expected}"))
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
            #[cfg(windows)]
            verify_windows(file)?;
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
        #[cfg(target_os = "macos")]
        verify_mac(root, &payload)?;
        let binary = payload.join(relative);
        for path in [&binary, &payload.join(marker)] {
            if !path.symlink_metadata()?.is_file()
                || !path.canonicalize()?.starts_with(payload.canonicalize()?)
            {
                return Err("Invalid package layout.".into());
            }
        }
        let meta: serde_json::Value = serde_json::from_slice(&fs::read(payload.join(marker))?)?;
        if meta["name"] != "lenlu-dlp"
            || meta["version"] != self.version
            || !staged_version(&binary, &self.version)?
            || !crate::media::command(&binary)
                .arg("--check-tools")
                .status()?
                .success()
        {
            return Err(
                "The staged upgrade failed validation. Your installation was left intact.".into(),
            );
        }
        replace(root, &payload, || {
            Command::new(&exe)
                .arg("--after-upgrade")
                .current_dir(root)
                .spawn()
                .map(|_| ())
        })
    }
}
fn replace(
    root: &Path,
    payload: &Path,
    launch: impl FnOnce() -> std::io::Result<()>,
) -> Result<()> {
    let parent = root.parent().ok_or("Missing installation parent.")?;
    let backup = parent.join(format!("Lenlu-DLP-backup-{}", rand::random::<u64>()));
    fs::rename(root, &backup)?;
    if let Err(e) = fs::rename(payload, root) {
        fs::rename(&backup, root)?;
        return Err(e.into());
    }
    if let Err(e) = launch() {
        fs::rename(root, payload)?;
        fs::rename(&backup, root)?;
        return Err(e.into());
    }
    Ok(())
}
#[test]
fn failed_restart_rolls_back_and_preserves_data() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let root = dir.path().join("app");
    let next = dir.path().join("next");
    for (path, version) in [(&root, "old"), (&next, "new")] {
        fs::create_dir(path)?;
        fs::write(path.join("payload"), version)?;
    }
    let data = dir.path().join("library.mp4");
    fs::write(&data, "keep")?;
    assert!(replace(&root, &next, || Err(std::io::Error::other(
        "launch refused"
    )))
    .is_err());
    assert_eq!(fs::read(root.join("payload"))?, b"old");
    replace(&root, &next, || Ok(()))?;
    assert_eq!(fs::read(root.join("payload"))?, b"new");
    assert_eq!(fs::read(data)?, b"keep");
    Ok(())
}

#[test]
fn ordered() {
    assert!(version("4.10.0").unwrap() > version("4.9.3").unwrap());
    for bad in ["4.7.0/..", "4.07.0", "4.7", "4.+7.0", "4.7.100000"] {
        assert!(version(bad).is_err());
    }
}

#[test]
fn streamed_update_requires_exact_bytes_before_completion() {
    let input = vec![42u8; 175000];
    let hash = format!("{:x}", Sha256::digest(&input));
    let mut output = vec![];
    let mut history = vec![];
    receive(&input[..], &mut output, 175000, &hash, |n, _| {
        history.push(n)
    })
    .unwrap();
    assert_eq!(output, input);
    assert_eq!(history, [65536, 131072, 175000]);
    for (size, digest) in [(175001, &*hash), (174999, &*hash), (175000, "bad")] {
        assert!(
            receive(&input[..], std::io::sink(), size, digest, |n, _| assert!(
                n < size
            ))
            .is_err()
        );
    }
}

#[cfg(all(test, unix))]
#[test]
fn staged_executable_must_report_the_signed_version() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir()?;
    let app = dir.path().join("Lenlu-DLP");
    fs::write(
        &app,
        "#!/bin/sh\n[ \"$1\" = --version ] || exit 1\necho 'LENLU DLP 4.6.1'\n",
    )?;
    fs::set_permissions(&app, fs::Permissions::from_mode(0o700))?;
    assert!(staged_version(&app, "4.6.1")?);
    assert!(!staged_version(&app, "4.6.2")?);
    fs::write(&app, "#!/bin/sh\necho 'LENLU DLP 4.6.1'\nexit 1\n")?;
    assert!(!staged_version(&app, "4.6.1")?);
    Ok(())
}
