// The bundled renderer is a private window. Only Rust reads OGD credentials,
// verifies receipts, starts the extractor or handles files.
use crate::{
    license::{self, Action, Status},
    media, update, Result, VERSION,
};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

fn app_dir() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    Ok(exe
        .parent()
        .ok_or("Missing installation")?
        .join(if cfg!(target_os = "macos") {
            "../Resources/app"
        } else {
            "resources/app"
        }))
}
pub fn runtime() -> Result<PathBuf> {
    let bin = app_dir()?.join("renderer").join(if cfg!(windows) {
        "chrome.exe"
    } else if cfg!(target_os = "macos") {
        "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
    } else {
        "chrome"
    });
    if !bin.is_file() {
        return Err("The bundled interface is missing. Reinstall LENLU DLP through OGD.".into());
    }
    Ok(bin)
}
fn open(target: &str) -> Result<()> {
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

#[derive(Default)]
struct Gate {
    until: Option<Instant>,
    challenge: Option<String>,
    state: Value,
}
impl Gate {
    fn active(&self) -> bool {
        self.until.is_some_and(|end| end > Instant::now())
    }
    fn auth(&mut self, input: &Value) -> Result<Value> {
        let a = input["op"].as_str().unwrap_or("check");
        let value = &input["value"];
        let action = match a {
            "accept" if value == VERSION => Action::Accept,
            "request" => {
                self.challenge = None;
                Action::Request(
                    text(value, "username")?.into(),
                    text(value, "email")?.into(),
                )
            }
            "activate" => Action::Verify(
                self.challenge
                    .clone()
                    .ok_or("Request an email code first.")?,
                text(input, "value")?.into(),
            ),
            "verify" => Action::Renew(text(input, "value")?.into()),
            "check" => Action::Check,
            _ => return Err("Invalid license action.".into()),
        };
        let mut message = String::new();
        let mut state = json!({"status":"missing","online":false,"usable":false});
        match license::run(action) {
            Ok(Status::Terms) => {
                state["status"] = json!("terms");
                self.until = None
            }
            Ok(Status::Login) => self.until = None,
            Ok(Status::Code(id)) => {
                self.challenge = Some(id);
                message = "Check your email for a six-digit code.".into();
            }
            Ok(Status::Active {
                remaining,
                expires,
                offline,
                grace,
            }) => {
                let check = if offline { 45_000 } else { 330_000 };
                self.until = Some(Instant::now() + Duration::from_millis(remaining.min(check)));
                self.challenge = None;
                let alert = if grace {
                    "grace"
                } else if remaining < 78 * 3600000 {
                    "renew"
                } else {
                    "active"
                };
                state = json!({"status":alert,"usable":true,"online":!offline,"expiresAt":expires,"graceUntil":expires+30*3600000,
                    "nextCheck":remaining.min(if offline{30000}else{300000})});
                message = match a {
                    "activate" => "Account verified. Your license is linked.",
                    "verify" => "Key verified. Your license is linked.",
                    _ => "License verified.",
                }
                .into();
            }
            Err(err) => {
                if matches!(a, "check" | "accept") {
                    self.until = None;
                }
                let desc = err.to_string();
                let status = if desc.contains("clock") {
                    "clock"
                } else if desc.contains("revoked.") {
                    "revoked"
                } else if desc.contains("expired.") {
                    "expired"
                } else if desc.contains("replaced.") {
                    "replaced"
                } else if matches!(
                    err.downcast_ref::<ureq::Error>(),
                    Some(ureq::Error::Transport(_))
                ) {
                    "offline"
                } else {
                    "invalid"
                };
                if self.active() {
                    state = self.state.clone();
                } else {
                    state["status"] = json!(status);
                }
                message = match err.downcast_ref::<ureq::Error>() {
                    Some(ureq::Error::Status(429, _)) => {
                        "Wait a minute before requesting another code.".into()
                    }
                    Some(ureq::Error::Status(403, _)) => {
                        "Your license requires renewal or reissue. Contact Lenlu Groups.".into()
                    }
                    Some(ureq::Error::Status(400..=401, _)) => {
                        "Check your OGD account, code or renewal key.".into()
                    }
                    Some(_) => "Unable to reach OGD. Check your connection and retry.".into(),
                    None => desc,
                };
            }
        }
        state["name"] = json!("LENLU DLP");
        state["message"] = json!(message);
        state["awaitingCode"] = json!(self.challenge.is_some());
        state["terms"] =
            json!({"accepted":state["status"]!="terms","text":license::TERMS,"digest":VERSION});
        self.state = state.clone();
        Ok(state)
    }
}

#[derive(Default)]
struct Host {
    gate: Mutex<Gate>,
    busy: AtomicBool,
    stop: Arc<AtomicBool>,
    progress: Arc<Mutex<String>>,
    update: Mutex<Option<update::Update>>,
    quit: AtomicBool,
}
fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str().ok_or_else(|| format!("Missing {k}.").into())
}
fn config() -> Result<Value> {
    let p = license::state_dir()?.join("settings.json");
    if p.exists() {
        return Ok(serde_json::from_slice(&fs::read(p)?)?);
    }
    let dir = dirs::download_dir()
        .or_else(dirs::home_dir)
        .ok_or("Profile unavailable.")?
        .join("LENLU DLP");
    Ok(json!({"outtmpl":dir.join("%(title)s.%(ext)s"),"format":"best","embedmetadata":true}))
}
fn folder(value: &Value) -> Result<PathBuf> {
    let p = Path::new(text(value, "outtmpl")?)
        .parent()
        .filter(|p| p.is_absolute() && p.parent().is_some())
        .ok_or("Select an absolute download folder.")?;
    fs::create_dir_all(p)?;
    Ok(p.canonicalize()?)
}
fn media_file(dir: &Path, name: &str) -> Result<PathBuf> {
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
fn valid(name: &str) -> bool {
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
fn library(dir: &Path) -> Result<Value> {
    let mut files = vec![];
    for item in fs::read_dir(dir)?.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        if !valid(&name) || !item.file_type()?.is_file() {
            continue;
        }
        let data = item.metadata()?;
        files.push(json!({"name":name,"size":data.len(),"modified":data.modified()?.duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()}));
    }
    files.sort_by_key(|v| std::cmp::Reverse(v["modified"].as_u64()));
    Ok(json!(files))
}

impl Host {
    fn active(&self) -> bool {
        self.gate.lock().unwrap().active()
    }
    fn invoke(&self, input: Value) -> Result<Value> {
        let op = text(&input, "action")?;
        match op {
            "license" => {
                let state = self.gate.lock().unwrap().auth(&input)?;
                if state["usable"] != true {
                    self.stop.store(true, Ordering::Relaxed);
                }
                return Ok(state);
            }
            "quit" => {
                self.quit.store(true, Ordering::Relaxed);
                return Ok(json!(true));
            }
            "contact" | "reinstall" | "instagram" => {
                open(match op {
                    "contact" => "mailto:ogd@lenlu.me?subject=LENLU%20DLP",
                    "instagram" => "https://instagram.com/lenlugroups",
                    _ => "https://ogd.lenlu.me/dlp",
                })?;
                return Ok(json!(true));
            }
            "latest" => {
                let mut available = self.update.lock().unwrap();
                if available.is_none() {
                    *available = update::check()?;
                }
                return Ok(json!(available.as_ref().map(|u| u.version.clone())));
            }
            "update" => {
                if self.busy.load(Ordering::Relaxed) {
                    return Err("Finish the download first.".into());
                }
                self.update
                    .lock()
                    .unwrap()
                    .as_ref()
                    .ok_or("No verified update available.")?
                    .install()?;
                self.quit.store(true, Ordering::Relaxed);
                return Ok(json!(true));
            }
            "cancel" => {
                self.stop.store(true, Ordering::Relaxed);
                return Ok(json!(true));
            }
            _ if !self.active() => return Err("Verify the license first.".into()),
            "readUI" => {
                let path = license::state_dir()?.join("ui.json");
                return Ok(if path.exists() {
                    serde_json::from_slice(&fs::read(path)?)?
                } else {
                    json!({})
                });
            }
            "writeUI" => {
                license::save(&license::state_dir()?.join("ui.json"), &input["ui"])?;
                return Ok(json!(true));
            }
            "progress" => return Ok(json!(*self.progress.lock().unwrap())),
            "settings" => return config(),
            _ => (),
        }
        let prefs = config()?;
        let dir = folder(&prefs)?;
        match op {
            "folder" => Ok(json!(tinyfiledialogs::select_folder_dialog(
                "Download folder",
                &dir.to_string_lossy()
            ))),
            "configure" => {
                let settings = &input["settings"];
                folder(settings)?;
                license::save(&license::state_dir()?.join("settings.json"), settings)?;
                Ok(json!(true))
            }
            "library" => library(&dir),
            "remove" => {
                let file = media_file(&dir, text(&input, "name")?)?;
                fs::remove_file(file)?;
                Ok(json!(true))
            }
            "share" => {
                let file = media_file(&dir, text(&input, "name")?)?;
                open(&file.to_string_lossy())?;
                Ok(json!(true))
            }
            "info" | "download" => {
                let url = text(&input, "url")?;
                let fmt = if op == "download" {
                    Some(text(&input, "format")?)
                } else {
                    None
                };
                if self.busy.swap(true, Ordering::Relaxed) {
                    return Err("Finish the current job first.".into());
                }
                self.stop.store(false, Ordering::Relaxed);
                self.progress.lock().unwrap().clear();
                let log = self.progress.clone();
                let result = media::process(
                    url,
                    fmt,
                    &dir,
                    self.stop.clone(),
                    move |s| *log.lock().unwrap() = s,
                    &input,
                    &prefs,
                );
                self.busy.store(false, Ordering::Relaxed);
                let value = result?;
                if let Some(path) = value.as_str() {
                    return Ok(json!(Path::new(path)
                        .file_name()
                        .ok_or("Missing file.")?
                        .to_string_lossy()));
                }
                Ok(value)
            }
            _ => Err("Unsupported action.".into()),
        }
    }
}

fn header(key: &str, value: &str) -> Header {
    Header::from_bytes(key.as_bytes(), value.as_bytes()).unwrap()
}
fn send(req: Request, data: Vec<u8>, mime: &str, code: u16) {
    let _ = req.respond(
        Response::from_data(data)
            .with_status_code(code)
            .with_header(header("Content-Type", mime))
            .with_header(header("Cache-Control", "no-store"))
            .with_header(header("X-Content-Type-Options", "nosniff"))
            .with_header(header("Referrer-Policy", "no-referrer"))
            .with_header(header("X-Frame-Options", "SAMEORIGIN")),
    );
}
fn field<'a>(r: &'a Request, key: &'static str) -> &'a str {
    r.headers()
        .iter()
        .find(|h| h.field.equiv(key))
        .map(|h| h.value.as_str())
        .unwrap_or("")
}
fn stream(req: Request, file: PathBuf) -> Result<()> {
    let mut input = fs::File::open(&file)?;
    let size = input.metadata()?.len();
    let mime = match file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "opus" | "ogg" => "audio/ogg",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        _ => "video/mp4",
    };
    let range = field(&req, "Range")
        .strip_prefix("bytes=")
        .and_then(|s| s.split_once('-'));
    let (start, end) = range
        .map(|(a, b)| (a.parse().unwrap_or(0), b.parse::<u64>().unwrap_or(u64::MAX)))
        .unwrap_or((0, u64::MAX));
    let end = end.min(size.saturating_sub(1));
    if start > end || size == 0 {
        return Ok(req.respond(Response::empty(416))?);
    }
    input.seek(SeekFrom::Start(start))?;
    let len = end - start + 1;
    let mut headers = vec![
        header("Accept-Ranges", "bytes"),
        header("Content-Type", mime),
        header("Cache-Control", "no-store"),
    ];
    if range.is_some() {
        headers.push(header(
            "Content-Range",
            &format!("bytes {start}-{end}/{size}"),
        ))
    }
    let partial = range.is_some();
    req.respond(Response::new(
        StatusCode(if partial { 206 } else { 200 }),
        headers,
        input.take(len),
        Some(len as usize),
        None,
    ))?;
    Ok(())
}

fn serve(mut req: Request, host: &Host, addr: &str, key: &str) -> Result<()> {
    let path = req.url().split('?').next().unwrap_or("").to_owned();
    if field(&req, "Host") != addr {
        return Ok(req.respond(Response::empty(403))?);
    }
    if path == "/invoke"
        && req.method() == &Method::Post
        && field(&req, "X-Lenlu-Session") == key
        && field(&req, "Origin") == format!("http://{addr}")
    {
        let mut bytes = Vec::new();
        req.as_reader()
            .take(8 * 1024 * 1024)
            .read_to_end(&mut bytes)?;
        let res = match serde_json::from_slice(&bytes)
            .map_err(Into::into)
            .and_then(|v| host.invoke(v))
        {
            Ok(value) => json!({"value":value}),
            Err(e) => json!({"error":e.to_string()}),
        };
        send(req, serde_json::to_vec(&res)?, "application/json", 200);
        return Ok(());
    }
    if req.method() != &Method::Get {
        return Ok(req.respond(Response::empty(403))?);
    }
    if let Some(name) = path.strip_prefix(&format!("/{key}/api/play/")) {
        if !host.active() {
            return Ok(req.respond(Response::empty(403))?);
        }
        let name = percent_encoding::percent_decode_str(name).decode_utf8()?;
        let file = media_file(&folder(&config()?)?, &name)?;
        return stream(req, file);
    }
    let name = if path == "/" {
        "license.html"
    } else {
        path.trim_start_matches('/')
    };
    let public = matches!(
        name,
        "license.html" | "license-ui.js" | "license-host.js" | "lenlu-groups.svg" | "logo.png"
    );
    if (!public && !host.active())
        || name.contains("..")
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
    {
        return Ok(req.respond(Response::empty(403))?);
    }
    let file = app_dir()?.join("web").join(name);
    let mime = match file.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "application/javascript",
        Some("css") => "text/css",
        Some("svg") => "image/svg+xml",
        Some("woff2") => "font/woff2",
        Some("png") => "image/png",
        Some("txt") => "text/plain",
        _ => "application/octet-stream",
    };
    if let Ok(data) = fs::read(file) {
        send(req, data, mime, 200)
    } else {
        send(req, vec![], "text/plain", 404)
    }
    Ok(())
}

pub fn start() -> Result<()> {
    let server = Server::http("127.0.0.1:0")?;
    let addr = server.server_addr().to_string();
    let key = format!(
        "{:032x}{:032x}",
        rand::random::<u128>(),
        rand::random::<u128>()
    );
    let state = Arc::new(Host::default());
    let profile = tempfile::Builder::new().prefix("lenlu-window-").tempdir()?;
    let mut window = Command::new(runtime()?)
        .arg(format!("--app=http://{addr}/#{key}"))
        .arg(format!("--user-data-dir={}", profile.path().display()))
        .args([
            "--no-first-run",
            "--disable-background-timer-throttling",
            "--no-default-browser-check",
            "--disable-background-mode",
            "--disable-sync",
            "--disable-default-apps",
            "--window-size=1360,880",
        ])
        .spawn()?;
    let limit = Arc::new(());
    while !state.quit.load(Ordering::Relaxed) && window.try_wait()?.is_none() {
        if let Some(req) = server.recv_timeout(Duration::from_millis(300))? {
            if Arc::strong_count(&limit) > 35 {
                let _ = req.respond(Response::empty(429));
                continue;
            }
            let (state, addr, key, permit) =
                (state.clone(), addr.clone(), key.clone(), limit.clone());
            thread::spawn(move || {
                let _permit = permit;
                let _ = serve(req, &state, &addr, &key);
            });
        }
    }
    state.stop.store(true, Ordering::Relaxed);
    if window.try_wait()?.is_none() {
        let _ = window.kill();
        let _ = window.wait();
    }
    Ok(())
}
