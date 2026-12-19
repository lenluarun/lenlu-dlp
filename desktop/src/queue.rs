// Jobs are saved before starting a worker. Only the UI thread mutates the queue.
use crate::{license, media, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

pub fn now() -> i64 {
    jiff::Timestamp::now().as_second()
}
pub fn bytes(n: u64) -> String {
    let (scale, unit) = if n >= 1 << 30 {
        (1 << 30, "GiB")
    } else if n >= 1 << 20 {
        (1 << 20, "MiB")
    } else if n >= 1024 {
        (1024, "KiB")
    } else {
        return format!("{n} B");
    };
    format!("{:.2} {unit}", n as f64 / scale as f64)
}
#[derive(Serialize, Deserialize, PartialEq, Debug, Clone, Copy)]
pub enum Phase {
    Waiting,
    Running,
    Pausing,
    Paused,
    Cancelling,
    Cancelled,
    Failed,
    Saved,
}
impl Phase {
    pub fn active(self) -> bool {
        matches!(self, Self::Running | Self::Pausing | Self::Cancelling)
    }
    pub fn done(self) -> bool {
        matches!(self, Self::Cancelled | Self::Failed | Self::Saved)
    }
}
#[derive(Default, Debug, Clone)]
pub struct Part {
    pub got: u64,
    pub total: Option<u64>,
    pub estimate: bool,
    pub kind: String,
}
#[derive(Default, Clone, Debug)]
pub struct Progress {
    pub parts: BTreeMap<String, Part>,
    pub rate: Option<f64>,
    pub eta: Option<u64>,
    pub stage: String,
    pub seconds: f64,
    pub conversion: Option<f32>,
}
impl Progress {
    pub fn apply(&mut self, line: &str) {
        let p: Vec<_> = line.split('|').collect();
        if p[0] == "STAGE" && p.len() == 2 {
            self.stage = match p[1] {
                "Merger" => "Merging streams",
                "ExtractAudio" => "Converting audio",
                "Metadata" => "Embedding metadata",
                "MoveFiles" => "Saving",
                "EmbedSubtitle" => "Embedding subtitles",
                _ => "Processing",
            }
            .into();
            self.rate = None;
            self.eta = None;
            return;
        }
        if p[0] == "CONVERT" && p.len() == 3 {
            self.stage = "Converting media".into();
            self.conversion = p[1]
                .parse::<f32>()
                .ok()
                .filter(|v| v.is_finite())
                .map(|v| v.clamp(0., 1.));
            return;
        }
        if p.len() != 11 || p[0] != "LENLU" {
            return;
        }
        let Some(got) = p[2].parse().ok() else { return };
        let exact = p[3].parse::<u64>().ok().filter(|&x| x > 0);
        let estimate = p[4].parse::<u64>().ok().filter(|&x| x > 0);
        let kind = match (p[9], p[10]) {
            ("none", "none") => "Subtitles",
            ("none", _) => "Audio",
            (_, "none") => "Video",
            _ => "Media",
        };
        let total = exact.or(estimate);
        self.parts.insert(
            p[1].to_string(),
            Part {
                got,
                total,
                estimate: exact.is_none() && estimate.is_some(),
                kind: kind.to_string(),
            },
        );
        self.stage = if p[8] == "finished" {
            "Verifying output".into()
        } else {
            format!("Downloading {}", kind.to_lowercase())
        };
        self.rate = p[5]
            .parse::<f64>()
            .ok()
            .filter(|x| x.is_finite() && *x > 0.);
        self.eta = p[6].parse().ok();
        self.seconds = p[7]
            .parse::<f64>()
            .ok()
            .filter(|s| s.is_finite() && *s > 0.)
            .unwrap_or_default();
        if p[8] == "finished" {
            self.rate = None;
            self.eta = None;
        }
    }
    pub fn totals(&self) -> (u64, Option<u64>, bool) {
        let got = self
            .parts
            .values()
            .fold(0u64, |sum, p| sum.saturating_add(p.got));
        let total = self
            .parts
            .values()
            .try_fold(0u64, |sum, p| sum.checked_add(p.total?))
            .filter(|n| *n > 0);
        (got, total, self.parts.values().any(|p| p.estimate))
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Job {
    pub id: u64,
    pub source: String,
    pub format: String,
    pub dest: PathBuf,
    pub phase: Phase,
    pub created: i64,
    pub after: i64,
    pub tries: u8,
    pub file: Option<PathBuf>,
    pub size: u64,
    pub error: String,
    #[serde(default)]
    pub private: bool,
    pub convert: bool,
    pub subtitle: bool,
    #[serde(skip)]
    pub progress: Progress,
    #[serde(skip)]
    pub stop: Arc<AtomicBool>,
}
impl Job {
    pub fn new(source: String, format: String, dest: PathBuf, convert: bool) -> Self {
        Self {
            id: rand::random(),
            source,
            format,
            dest,
            phase: Phase::Waiting,
            created: now(),
            after: 0,
            tries: 0,
            file: None,
            size: 0,
            error: String::new(),
            private: false,
            convert,
            subtitle: false,
            progress: Progress::default(),
            stop: Arc::default(),
        }
    }
    pub fn retry(&mut self) {
        self.phase = Phase::Waiting;
        self.progress = Progress::default();
        self.tries = 0;
        self.error.clear();
        self.after = 0;
    }
    pub fn finish(&mut self, result: Result<PathBuf>, retries: u8) {
        self.phase = match self.phase {
            Phase::Pausing if result.is_err() => Phase::Paused,
            Phase::Cancelling if result.is_err() => Phase::Cancelled,
            _ => match result {
                Ok(p) => {
                    self.size = p.metadata().map(|s| s.len()).unwrap_or(0);
                    self.file = Some(p);
                    self.error.clear();
                    Phase::Saved
                }
                Err(e) => {
                    self.error = e.to_string();
                    if self.tries < retries && !self.convert {
                        self.tries += 1;
                        self.after = now() + (1i64 << self.tries.min(8));
                        Phase::Waiting
                    } else {
                        Phase::Failed
                    }
                }
            },
        }
    }
    pub fn run(
        &self,
        options: &Value,
        progress: impl Fn(String) + Send + 'static,
    ) -> Result<PathBuf> {
        if self.convert {
            return self.convert_file(progress);
        }
        let args = json!({"writesubtitles":self.subtitle,"audio_quality":320});
        let out = media::process(
            &self.source,
            Some(&self.format),
            &self.dest,
            self.stop.clone(),
            progress,
            &args,
            options,
        )?;
        Ok(PathBuf::from(out.as_str().ok_or("Missing output.")?))
    }
    fn convert_file(&self, report: impl Fn(String) + Send + 'static) -> Result<PathBuf> {
        let src = Path::new(&self.source);
        if !src.is_absolute() || !src.symlink_metadata()?.is_file() {
            return Err("Choose a regular media file.".into());
        }
        let format = self.format.as_str();
        let audio = matches!(
            format,
            "mp3" | "wav" | "flac" | "m4a" | "opus" | "aac" | "ogg"
        );
        if !audio && !matches!(format, "mp4" | "mkv" | "webm" | "mov" | "jpg") {
            return Err("Unsupported conversion.".into());
        }
        let checked = media::command(&media::tool("ffprobe")?)
            .args([
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-show_entries",
                "format=duration",
                "-of",
                "csv=p=0",
            ])
            .arg(src)
            .output()?;
        let duration = String::from_utf8_lossy(&checked.stdout)
            .trim()
            .parse::<f64>()
            .unwrap_or(0.);
        let tmp = tempfile::Builder::new()
            .prefix(".lenlu-")
            .suffix(&format!(".{format}"))
            .tempfile_in(&self.dest)?
            .into_temp_path();
        let mut cmd = media::command(&media::tool("ffmpeg")?);
        cmd.args([
            "-v",
            "error",
            "-nostdin",
            "-y",
            "-progress",
            "pipe:1",
            "-nostats",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
        ])
        .arg(src);
        if audio {
            cmd.arg("-vn");
        }
        if format == "jpg" {
            cmd.args(["-frames:v", "1"]);
        }
        if format == "mp3" {
            cmd.args(["-b:a", "320k"]);
        }
        let mut child = cmd
            .arg(&tmp)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let pipe = child.stdout.take().ok_or("No progress channel.")?;
        let read = thread::spawn(move || {
            for line in BufReader::new(pipe)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if let Some(t) = line
                    .strip_prefix("out_time_us=")
                    .and_then(|v| v.parse::<f64>().ok())
                {
                    if duration > 0. {
                        report(format!("CONVERT|{}|{}", t / 1e6 / duration, t));
                    }
                }
            }
        });
        while child.try_wait()?.is_none() {
            if self.stop.load(Ordering::Relaxed) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Conversion cancelled.".into());
            }
            thread::sleep(Duration::from_millis(120))
        }
        let _ = read.join();
        if !child.wait()?.success() || tmp.metadata()?.len() == 0 {
            return Err("Conversion failed. Check input, codec and disk space.".into());
        }
        let stem = src
            .file_stem()
            .ok_or("Invalid filename.")?
            .to_string_lossy();
        let dest = self.dest.join(format!("{stem} - {}.{format}", self.id));
        tmp.persist_noclobber(&dest)?;
        Ok(dest)
    }
}
pub fn restore(path: &Path) -> Result<Vec<Job>> {
    if !path.exists() {
        return Ok(vec![]);
    }
    let mut jobs: Vec<Job> = serde_json::from_slice(&fs::read(path)?)?;
    for j in &mut jobs {
        if j.phase.active() {
            j.phase = match j.phase {
                Phase::Running => Phase::Waiting,
                Phase::Cancelling => Phase::Cancelled,
                _ => Phase::Paused,
            };
        }
    }
    Ok(jobs)
}
pub fn persist(path: &Path, jobs: &[Job]) -> Result<()> {
    license::save(path, &serde_json::to_value(jobs)?)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn real_counts_only() {
        let mut p = Progress::default();
        p.apply("LENLU|v|100|NA|NA|NA|NA|1|downloading|avc|none");
        assert_eq!(p.totals(), (100, None, false));
        p.apply("LENLU|v|555|555|NA|NA|NA|1|finished|avc|none");
        p.apply("LENLU|a|25|NA|50|10|3|1|downloading|none|aac");
        assert_eq!(p.totals(), (580, Some(605), true));
        assert_eq!(p.eta, Some(3));
        p.apply("LENLU|a|50|50|NA|NA|0|2|finished|none|aac");
        assert_eq!(p.totals(), (605, Some(605), false));
    }
    #[test]
    fn retry_and_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("jobs.json");
        let mut j = Job::new("search".into(), "best".into(), dir.path().to_owned(), false);
        j.phase = Phase::Running;
        persist(&p, &[j.clone()]).unwrap();
        assert_eq!(restore(&p).unwrap()[0].phase, Phase::Waiting);
        j.finish(Err("offline".into()), 1);
        assert!(j.after > now());
        j.finish(Err("offline".into()), 1);
        assert_eq!(j.phase, Phase::Failed);
        j.phase = Phase::Cancelling;
        persist(&p, &[j.clone()]).unwrap();
        assert_eq!(restore(&p).unwrap()[0].phase, Phase::Cancelled);
        j.phase = Phase::Pausing;
        j.finish(Err("stopped".into()), 1);
        assert_eq!(j.phase, Phase::Paused);
    }
}
