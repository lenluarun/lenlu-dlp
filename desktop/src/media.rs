use crate::Result;
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

fn bin() -> Result<PathBuf> {
    #[cfg(test)]
    if let Some(dir) = std::env::var_os("LENLU_TEST_BIN") {
        return Ok(dir.into());
    }
    let exe = std::env::current_exe()?;
    let root = exe.parent().ok_or("Missing installation directory.")?;
    Ok(root.join(if cfg!(target_os = "macos") {
        "../Resources/app/bin"
    } else {
        "resources/app/bin"
    }))
}
pub fn tool(name: &str) -> Result<PathBuf> {
    let path = bin()?.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    if !path.is_file() {
        return Err(format!("Missing bundled tool {name}. Reinstall LENLU DLP.").into());
    }
    Ok(path)
}
pub fn command(path: &Path) -> Command {
    let mut cmd = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.stdin(Stdio::null());
    cmd
}
pub fn verify() -> Result<()> {
    for (toolname, arg) in [
        ("yt-dlp", "--version"),
        ("node", "--version"),
        ("ffmpeg", "-version"),
        ("ffprobe", "-version"),
    ] {
        if !command(&tool(toolname)?)
            .arg(arg)
            .stdout(Stdio::null())
            .status()?
            .success()
        {
            return Err(format!("Cannot run {toolname}").into());
        }
    }
    Ok(())
}
pub fn target(input: &str) -> Result<String> {
    let s = input.trim();
    if s.is_empty() || s.len() > 8192 || s.chars().any(char::is_control) {
        return Err("Enter a link or search phrase.".into());
    }
    if s.starts_with("http://") || s.starts_with("https://") {
        let u = url::Url::parse(s)?;
        if !u.has_host() || !u.username().is_empty() || u.password().is_some() {
            return Err("Use an HTTP(S) link without embedded credentials.".into());
        }
        return Ok(u.into());
    }
    if s.contains("://") {
        return Err("Use HTTP or HTTPS links.".into());
    }
    if [
        "youtube.com/",
        "www.youtube.com/",
        "youtu.be/",
        "m.youtube.com/",
    ]
    .iter()
    .any(|prefix| s.starts_with(prefix))
    {
        return Ok(format!("https://{s}"));
    }
    Ok(format!("ytsearch1:{s}"))
}
#[cfg(test)]
pub fn run(
    input: &str,
    format: Option<&str>,
    dir: &Path,
    stop: Arc<AtomicBool>,
    progress: impl Fn(String) + Send + 'static,
) -> Result<Value> {
    process(
        input,
        format,
        dir,
        stop,
        progress,
        &Value::Null,
        &Value::Null,
    )
}
pub fn process(
    input: &str,
    format: Option<&str>,
    dir: &Path,
    stop: Arc<AtomicBool>,
    progress: impl Fn(String) + Send + 'static,
    request: &Value,
    settings: &Value,
) -> Result<Value> {
    let mut cmd = command(&tool("yt-dlp")?);
    cmd.args([
        "--ignore-config",
        "--no-playlist",
        "--socket-timeout",
        "15",
        "--retries",
        "2",
        "--no-js-runtimes",
        "--js-runtimes",
        &format!("node:{}", tool("node")?.display()),
        "--ffmpeg-location",
    ])
    .arg(bin()?);
    // Honor a system administrator's explicit CA bundle instead of replacing it
    // with the extractor's embedded certifi list. TLS verification stays on.
    if std::env::var_os("SSL_CERT_FILE")
        .map(PathBuf::from)
        .is_some_and(|file| file.is_absolute() && file.is_file())
    {
        cmd.args(["--compat-options", "no-certifi"]);
    }
    for (k, flag) in [
        ("cookiefile", "--cookies"),
        ("cookiesfrombrowser", "--cookies-from-browser"),
        ("proxy", "--proxy"),
    ] {
        if let Some(v) = settings[k]
            .as_str()
            .filter(|v| !v.is_empty() && !v.starts_with('-'))
        {
            cmd.args([flag, v]);
        }
    }
    // --skip-download writes sidecars without firing yt-dlp's after_move
    // hook. Keep each thumbnail separate from concurrent and previous jobs.
    let mut thumbnail = None;
    if let Some(f) = format {
        std::fs::create_dir_all(dir)?;
        if f == "thumbnail" {
            thumbnail = Some(
                tempfile::Builder::new()
                    .prefix(".lenlu-cover-")
                    .tempdir_in(dir)?,
            );
        }
        cmd.args([
            "--newline",
            "--progress",
            "--progress-delta", "0.2",
            "--progress-template", "download:LENLU|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.elapsed)s|%(progress.status)s|%(info.vcodec)s|%(info.acodec)s",
            "--progress-template", "postprocess:STAGE|%(progress.postprocessor)s",
            "--no-simulate",
            "--no-colors",
            "--no-overwrites",
            "-P",
        ])
        .arg(thumbnail.as_ref().map_or(dir, |d| d.path()))
        .args([
            "-o",
            "%(title).110B [%(id).32B] [%(format_id).24B].%(ext)s",
            "--print",
            "after_move:%(filepath)s",
        ]);
        if let Some(limit) = request["ratelimit"]
            .as_str()
            .filter(|v| *v != "none")
            .or(settings["ratelimit"].as_str())
        {
            if limit
                .bytes()
                .all(|b| b.is_ascii_digit() || b"KM.".contains(&b))
            {
                cmd.args(["-r", limit]);
            }
        }
        if f == "thumbnail" {
            cmd.args([
                "--skip-download",
                "--write-thumbnail",
                "--convert-thumbnails",
                "jpg",
            ]);
        } else {
            if settings["embedmetadata"] == true {
                cmd.arg("--embed-metadata");
            }
            if settings["writethumbnail"] == true {
                cmd.arg("--embed-thumbnail");
            }
            if settings["sponsorblock_remove"].is_array() {
                cmd.args(["--sponsorblock-remove", "sponsor"]);
            }
            if request["writesubtitles"] == true || request["embedsubtitles"] == true {
                cmd.args(["--write-subs", "--write-auto-subs"]);
            }
            if request["embedsubtitles"] == true {
                cmd.arg("--embed-subs");
            }
            match f {
                "mp3" | "flac" | "wav" | "m4a" | "opus" | "aac" | "ogg" => {
                    cmd.args([
                        "-f",
                        "ba/b",
                        "-x",
                        "--audio-format",
                        if f == "ogg" { "vorbis" } else { f },
                        "--audio-quality",
                        if f == "mp3" && request["audio_quality"] == 320 {
                            "320K"
                        } else if f == "mp3" {
                            "192K"
                        } else {
                            "0"
                        },
                    ]);
                }
                "best" | "bestvideo+bestaudio/best" => {
                    cmd.args(["-f", "bv*+ba/b", "--merge-output-format", "mp4"]);
                }
                "mp4" => {
                    cmd.args([
                        "-f",
                        "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
                        "--merge-output-format",
                        "mp4",
                    ]);
                }
                _ if f.len() <= 300 && !f.starts_with('-') && !f.contains(['\n', '\r']) => {
                    cmd.args(["-f", f]);
                }
                _ => return Err("Invalid format.".into()),
            }
        }
    } else {
        cmd.args(["-J", "--extractor-retries", "1"]);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd
        .arg("--")
        .arg(target(input)?)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let progress = Arc::new(std::sync::Mutex::new(progress));
    let events = progress.clone();
    let download = format.is_some();
    let out = thread::spawn(move || {
        let mut text = String::new();
        if download {
            // --print routes progress to stdout on current yt-dlp versions.
            for line in BufReader::new(stdout).lines() {
                let line = line?;
                if line.starts_with("LENLU|") || line.starts_with("STAGE|") {
                    if let Ok(report) = events.lock() {
                        report(line)
                    }
                } else if !line.trim().is_empty() {
                    text = line;
                }
            }
            return Ok(text);
        }
        stdout.read_to_string(&mut text).map(|_| text)
    });
    let err = thread::spawn(move || {
        let mut error = String::new();
        for line in BufReader::new(stderr)
            .lines()
            .map_while(std::result::Result::ok)
        {
            if line.starts_with("LENLU|")
                || line.starts_with("STAGE|")
                || line.starts_with("[download]")
                || line.starts_with("[ExtractAudio]")
                || line.starts_with("[Merger]")
            {
                if let Ok(report) = progress.lock() {
                    report(line)
                }
            } else if line.contains("ERROR:") {
                error = if line.contains("Unsupported URL") {
                    "Unsupported media link."
                } else if line.contains("HTTP Error 403") {
                    "The source denied access. Check permissions or refresh the link."
                } else if line.contains("HTTP Error 404") {
                    "This media is no longer available."
                } else if line.contains("No space") {
                    "Storage is full."
                } else if line.contains("Requested format") {
                    "That format is unavailable. Refresh the format list."
                } else {
                    "Media unavailable. Check the connection and access permissions."
                }
                .into();
            }
        }
        error
    });
    let start = std::time::Instant::now();
    while child.try_wait()?.is_none() {
        if stop.load(Ordering::Relaxed) || (format.is_none() && start.elapsed().as_secs() > 75) {
            #[cfg(unix)]
            // The child is still un-reaped and was placed in its own process group.
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            #[cfg(windows)]
            let _ = command(Path::new("taskkill.exe"))
                .args(["/T", "/F", "/PID", &child.id().to_string()])
                .status();
            let _ = child.kill();
            let _ = child.wait();
            return Err("Operation cancelled or timed out.".into());
        }
        thread::sleep(Duration::from_millis(120));
    }
    let text = out.join().map_err(|_| "Cannot read output.")??;
    let error = err.join().unwrap_or_default();
    if !child.wait()?.success() {
        return Err(if error.is_empty() {
            "No playable stream found.".into()
        } else {
            error.into()
        });
    }
    if let Some(stage) = thumbnail {
        let mut pictures = std::fs::read_dir(stage.path())?
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "jpg"));
        let photo = pictures.next().ok_or("No thumbnail available.")?;
        if pictures.next().is_some()
            || !photo.file_type()?.is_file()
            || photo.metadata()?.len() == 0
        {
            return Err("Could not verify the thumbnail.".into());
        }
        let mut output = dir.join(photo.file_name());
        if output.try_exists()? {
            output = dir.join(format!(
                "{} - {}.jpg",
                photo.path().file_stem().unwrap().to_string_lossy(),
                rand::random::<u32>()
            ));
        }
        tempfile::TempPath::try_from_path(photo.path())?.persist_noclobber(&output)?;
        return Ok(Value::String(output.display().to_string()));
    }
    if format.is_some() {
        let file = PathBuf::from(text.lines().last().ok_or("No output file.")?);
        if !file.symlink_metadata()?.is_file()
            || file.metadata()?.len() == 0
            || file.canonicalize()?.parent() != Some(dir.canonicalize()?.as_path())
        {
            return Err("Could not verify the download.".into());
        }
        return Ok(Value::String(file.display().to_string()));
    }
    let mut info: Value = serde_json::from_str(&text)?;
    if info["entries"].is_array() {
        info = info["entries"][0].take();
    }
    if !info["formats"].is_array() {
        info["formats"] = serde_json::json!([info.clone()]);
    }
    if info["title"].is_null() {
        return Err("No media found.".into());
    }
    Ok(info)
}
#[test]
fn safe_input() {
    assert_eq!(target("query").unwrap(), "ytsearch1:query");
    assert!(target("file:///x").is_err());
}

#[test]
#[ignore = "requires a packaged runtime and network access to Wikimedia Commons"]
fn public_domain_audio() {
    // Public domain NASA recording. See commons.wikimedia.org/wiki/File:Phrase_de_Neil_Armstrong.oga
    use sha2::{Digest, Sha256};
    let url = "https://upload.wikimedia.org/wikipedia/commons/e/e0/Phrase_de_Neil_Armstrong.oga";
    let dir = tempfile::tempdir().unwrap();
    let fetch = |mode| run(url, mode, dir.path(), Arc::default(), |_| {}).unwrap();
    assert_eq!(fetch(None)["id"], "Phrase_de_Neil_Armstrong");
    let original = fetch(Some("best"));
    let bytes = std::fs::read(original.as_str().unwrap()).unwrap();
    assert_eq!(
        format!("{:x}", Sha256::digest(bytes)),
        "a0498edfbc8d637894257ce06289cf91d78edf19f51e621a88597804b3ebf507"
    );
    let converted = fetch(Some("mp3"));
    let probe = command(&tool("ffprobe").unwrap())
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_name",
            "-of",
            "csv=p=0",
        ])
        .arg(converted.as_str().unwrap())
        .output()
        .unwrap();
    assert!(probe.status.success());
    assert_eq!(String::from_utf8(probe.stdout).unwrap().trim(), "mp3");
}

#[test]
#[ignore = "requires a packaged runtime and fixture URL"]
fn packaged_runtime() {
    verify().unwrap();
    let url = std::env::var("LENLU_TEST_URL").unwrap();
    let dst = tempfile::tempdir().unwrap();
    // Media tools may normalize TMPDIR (including symlinks and "..").
    // Check the actual output directory and reject links or nested paths.
    let expected_dir = dst.path().canonicalize().unwrap();
    let check_destination = |file: &Path| {
        assert!(file.symlink_metadata().unwrap().is_file());
        assert_eq!(
            file.canonicalize().unwrap().parent(),
            Some(expected_dir.as_path())
        );
    };
    let run_one = |format| {
        let measured = Arc::new(std::sync::Mutex::new(crate::queue::Progress::default()));
        let worker = measured.clone();
        let started = std::time::Instant::now();
        let output = run(
            &url,
            format,
            dst.path(),
            Arc::new(AtomicBool::new(false)),
            move |line| worker.lock().unwrap().apply(&line),
        )
        .unwrap();
        let progress = measured.lock().unwrap();
        let (got, total, estimate) = progress.totals();
        println!(
            "{format:?} elapsed {:?} bytes {got} total {total:?} estimated {estimate}",
            started.elapsed()
        );
        if format == Some("best") {
            assert_eq!(
                got,
                Path::new(output.as_str().unwrap())
                    .metadata()
                    .unwrap()
                    .len()
            );
            assert_eq!(total, Some(got));
            assert!(!estimate);
        }
        output
    };
    assert!(run_one(None)["title"]
        .as_str()
        .unwrap()
        .contains("LENLU-test"));
    if let Ok(page) = std::env::var("LENLU_TEST_PAGE") {
        for mode in ["thumbnail", "best"] {
            let result = process(
                &page,
                Some(mode),
                dst.path(),
                Arc::default(),
                |_| {},
                &serde_json::json!({"writesubtitles":true}),
                &Value::Null,
            )
            .unwrap();
            let file = Path::new(result.as_str().unwrap());
            check_destination(file);
            if mode == "thumbnail" {
                assert_eq!(file.extension().unwrap(), "jpg");
                assert_eq!(image::image_dimensions(file).unwrap(), (320, 180));
            } else {
                assert_eq!(
                    std::fs::read_to_string(file.with_extension("en.vtt")).unwrap(),
                    "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nLENLU\n"
                );
            }
        }
    }
    for (format, ext) in [("best", "mp4"), ("mp3", "mp3")] {
        let result = run_one(Some(format));
        let path = Path::new(result.as_str().unwrap());
        check_destination(path);
        assert_eq!(path.extension().unwrap(), ext);
        let output = command(&tool("ffprobe").unwrap())
            .args([
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "csv=p=0",
            ])
            .arg(path)
            .output()
            .unwrap();
        assert!(output.status.success());
        let secs = String::from_utf8(output.stdout)
            .unwrap()
            .trim()
            .parse::<f32>()
            .unwrap();
        assert!((secs - 2.).abs() < 0.2);
        if ext == "mp4" {
            crate::player::verify_decoding(path);
            let job = crate::queue::Job::new(
                path.to_string_lossy().into(),
                "wav".into(),
                dst.path().into(),
                true,
            );
            let wav = job.run(&Value::Null, |_| {}).unwrap();
            assert!(wav.metadata().unwrap().len() > 64000);
        }
    }
}
