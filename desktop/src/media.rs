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
fn tool(name: &str) -> Result<PathBuf> {
    let path = bin()?.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    if !path.is_file() {
        return Err(format!("Missing bundled tool {name}. Reinstall LENLU DLP.").into());
    }
    Ok(path)
}
fn command(path: &Path) -> Command {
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
fn target(input: &str) -> Result<String> {
    let s = input.trim();
    if s.is_empty() {
        return Err("Enter a link or search phrase.".into());
    }
    if s.starts_with("http://") || s.starts_with("https://") {
        return Ok(s.into());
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
pub fn run(
    input: &str,
    format: Option<&str>,
    dir: &Path,
    stop: Arc<AtomicBool>,
    progress: impl Fn(String) + Send + 'static,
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
    if let Some(f) = format {
        std::fs::create_dir_all(dir)?;
        cmd.args([
            "--newline",
            "--progress",
            "--no-colors",
            "--no-overwrites",
            "-P",
        ])
        .arg(dir)
        .args([
            "-o",
            "%(title).110B [%(id).32B] [%(format_id).24B].%(ext)s",
            "--print",
            "after_move:%(filepath)s",
        ]);
        match f {
            "mp3" | "flac" | "wav" => {
                cmd.args([
                    "-f",
                    "ba/b",
                    "-x",
                    "--audio-format",
                    f,
                    "--audio-quality",
                    "0",
                ]);
            }
            "best" => {
                cmd.args(["-f", "bv*+ba/b"]);
            }
            "subs" => {
                cmd.args([
                    "--write-subs",
                    "--write-auto-subs",
                    "--embed-subs",
                    "-f",
                    "bv*+ba/b",
                ]);
            }
            _ => {
                cmd.args(["-f", f]);
            }
        }
    } else {
        cmd.args(["-J", "--extractor-retries", "1"]);
    }
    let mut child = cmd
        .arg("--")
        .arg(target(input)?)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let out = thread::spawn(move || {
        let mut text = String::new();
        stdout.read_to_string(&mut text).map(|_| text)
    });
    let err = thread::spawn(move || {
        let mut error = String::new();
        for line in BufReader::new(stderr)
            .lines()
            .map_while(std::result::Result::ok)
        {
            if line.starts_with("[download]") {
                progress(line)
            } else if line.contains("ERROR:") {
                error = line;
            }
        }
        error
    });
    let start = std::time::Instant::now();
    while child.try_wait()?.is_none() {
        if stop.load(Ordering::Relaxed) || (format.is_none() && start.elapsed().as_secs() > 75) {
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
    if format.is_some() {
        let file = PathBuf::from(text.lines().last().ok_or("No output file.")?);
        if !file.is_file() || file.metadata()?.len() == 0 {
            return Err("Could not verify the download.".into());
        }
        return Ok(Value::String(file.display().to_string()));
    }
    let mut info: Value = serde_json::from_str(&text)?;
    if info["entries"].is_array() {
        info = info["entries"][0].take();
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
#[ignore = "requires a packaged runtime and fixture URL"]
fn packaged_runtime() {
    verify().unwrap();
    let url = std::env::var("LENLU_TEST_URL").unwrap();
    let dst = tempfile::tempdir().unwrap();
    let run_one = |format| {
        run(
            &url,
            format,
            dst.path(),
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap()
    };
    assert!(run_one(None)["title"]
        .as_str()
        .unwrap()
        .contains("LENLU-test"));
    for (format, ext) in [("best", "mp4"), ("mp3", "mp3")] {
        let result = run_one(Some(format));
        let path = Path::new(result.as_str().unwrap());
        assert!(path.starts_with(dst.path()));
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
    }
}
