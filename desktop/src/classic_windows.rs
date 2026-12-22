// Classic uses a private Edge window. Only Rust reads OGD credentials,
// verifies receipts, starts the extractor or handles files.
use crate::{
    host::{self, config, folder, library, media_file, open},
    license::{self, Action, Status},
    media, Result, VERSION,
};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

fn app_dir() -> Result<PathBuf> {
    Ok(std::env::current_exe()?
        .parent()
        .ok_or("Missing installation")?
        .join("resources/app"))
}
fn runtime() -> Result<PathBuf> {
    ["ProgramFiles(x86)", "ProgramFiles"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|dir| PathBuf::from(dir).join("Microsoft/Edge/Application/msedge.exe"))
        .find(|p| p.is_file())
        .ok_or_else(|| "Install Microsoft Edge to use LENLU DLP Classic.".into())
}

#[derive(Default)]
struct Gate {
    until: Option<Instant>,
    challenge: Option<String>,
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
            "login" => {
                self.challenge = None;
                Action::Login(
                    text(value, "username")?.into(),
                    text(value, "password")?.into(),
                )
            }
            "logout" => {
                self.challenge = None;
                self.until = None;
                Action::Logout
            }
            "request" => {
                self.challenge = None;
                Action::Request(
                    text(value, "username")?.into(),
                    text(value, "email")?.into(),
                    text(value, "name")?.into(),
                    text(value, "password")?.into(),
                )
            }
            "activate" => Action::Verify(
                self.challenge
                    .clone()
                    .ok_or("Request an email code first.")?,
                text(value, "code")?.into(),
                text(value, "password")?.into(),
            ),
            "verify" => Action::Renew(text(input, "value")?.into()),
            "check" => Action::Check,
            _ => return Err("Invalid license action.".into()),
        };
        self.until = None;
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
                    "login" | "activate" => "Account verified. Your license is linked.",
                    "verify" => "Key verified. Your license is linked.",
                    _ => "License verified.",
                }
                .into();
            }
            Err(err) => {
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
                state["status"] = json!(status);
                message = match err.downcast_ref::<ureq::Error>() {
                    Some(ureq::Error::Status(429, _)) => {
                        "Wait a minute before requesting another code.".into()
                    }
                    Some(ureq::Error::Status(409, _)) => {
                        "Account already exists. Sign in or reset your password.".into()
                    }
                    Some(ureq::Error::Status(403, _)) => {
                        "Your license requires renewal or reissue. Contact Lenlu Groups.".into()
                    }
                    Some(ureq::Error::Status(400..=401, _)) => {
                        "Check your OGD account, password, code or renewal key.".into()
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
        Ok(state)
    }
}

#[derive(Default)]
struct Host {
    gate: Mutex<Gate>,
    busy: AtomicBool,
    stop: Arc<AtomicBool>,
    progress: Arc<Mutex<String>>,

    staged: Mutex<Option<crate::update::Update>>,
    update_progress: AtomicU64,
    quit: AtomicBool,
}
fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str().ok_or_else(|| format!("Missing {k}.").into())
}
impl Host {
    fn active(&self) -> bool {
        self.gate.lock().unwrap().active()
    }
    fn install(&self, requested: &str) -> Result<Value> {
        let staged = self
            .staged
            .try_lock()
            .map_err(|_| "Checking for updates.")?;
        let package = staged
            .as_ref()
            .filter(|p| p.version == requested)
            .ok_or("Check for updates again before installing.")?;
        if !self.active() || self.quit.load(Ordering::Relaxed) {
            return Err("Session closed.".into());
        }
        package.install()?;
        self.quit.store(true, Ordering::Release);
        self.busy.store(false, Ordering::Release);
        Ok(json!(true))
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
            "cancel" => {
                self.stop.store(true, Ordering::Relaxed);
                return Ok(json!(true));
            }
            _ if self.quit.load(Ordering::Acquire) => return Err("Session closed.".into()),
            _ if !self.active() => return Err("Verify the license first.".into()),
            "updateProgress" => return Ok(json!(self.update_progress.load(Ordering::Relaxed))),
            "latest" => {
                let mut staged = self
                    .staged
                    .try_lock()
                    .map_err(|_| "Checking for updates.")?;
                self.update_progress.store(0, Ordering::Relaxed);
                let version = crate::update::classic_update(&mut staged, |n, total| {
                    self.update_progress
                        .store(n * 100 / total, Ordering::Relaxed);
                })?;
                return Ok(json!({"version":version, "automatic":staged.is_some()}));
            }
            "update" => {
                let requested = text(&input, "version")?;
                if self.busy.swap(true, Ordering::AcqRel) {
                    return Err("Finish the current job first.".into());
                }
                let result = self.install(requested);
                if result.is_err() {
                    self.busy.store(false, Ordering::Release);
                }
                return result;
            }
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
                trash::delete(file)?;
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
    let resource = if path == "/" {
        "license.html"
    } else {
        path.trim_start_matches('/')
    };
    let public = matches!(
        resource,
        "license.html" | "license-ui.js" | "license-host.js" | "lenlu-groups.svg" | "logo.png"
    );
    let name = if public {
        resource
    } else if let Some(name) = path
        .strip_prefix(&format!("/{key}/"))
        .filter(|_| host.active())
    {
        name
    } else {
        return Ok(req.respond(Response::empty(403))?);
    };
    if name.contains("..")
        || name.starts_with('/')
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
    let (_, _lock) = host::lock_profile()?;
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
        if state.busy.load(Ordering::Relaxed) && !state.active() {
            state.stop.store(true, Ordering::Relaxed);
        }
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
    let deadline = Instant::now() + Duration::from_secs(4);
    while state.busy.load(Ordering::Relaxed) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(50));
    }
    if window.try_wait()?.is_none() {
        let _ = window.kill();
        let _ = window.wait();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signed_grant_required_for_every_media_command() {
        let host = Host::default();
        for expired in [false, true] {
            if expired {
                host.gate.lock().unwrap().until = Some(Instant::now());
            }
            for action in [
                "download",
                "info",
                "library",
                "share",
                "remove",
                "settings",
                "configure",
                "folder",
                "writeUI",
                "readUI",
                "progress",
                "latest",
                "updateProgress",
                "update",
            ] {
                let err = host
                    .invoke(json!({"action":action,"usable":true}))
                    .unwrap_err();
                assert_eq!(err.to_string(), "Verify the license first.");
            }
        }
        assert!(host
            .invoke(
                json!({"action":"license","op":"activate","value":{"code":"123456","password":""}})
            )
            .is_err());
    }
    #[test]
    fn updates_require_a_staged_package_and_an_idle_session() {
        let host = Host::default();
        host.gate.lock().unwrap().until = Some(Instant::now() + Duration::from_secs(20));
        let request = json!({"action":"update","version":"999.0.0","path":"untrusted.exe"});
        assert!(host
            .invoke(request.clone())
            .unwrap_err()
            .to_string()
            .contains("Check for updates"));
        assert!(!host.busy.load(Ordering::Acquire));
        host.busy.store(true, Ordering::Release);
        assert!(host
            .invoke(request)
            .unwrap_err()
            .to_string()
            .contains("current job"));
        assert!(host.busy.load(Ordering::Acquire));
        assert!(!host.quit.load(Ordering::Acquire));
    }
    #[test]
    fn loopback_requires_origin_session_and_license() {
        let server = Server::http("127.0.0.1:0").unwrap();
        let base = server.server_addr().to_string();
        let addr = base.clone();
        let worker = thread::spawn(move || {
            let host = Host::default();
            for _ in 0..5 {
                let request = server
                    .recv_timeout(Duration::from_secs(5))
                    .unwrap()
                    .unwrap();
                serve(request, &host, &addr, "session").unwrap();
            }
        });
        let url = format!("http://{base}");
        for path in ["/session/terminal.html", "/session/api/play/a.mp4"] {
            assert!(matches!(
                ureq::get(&format!("{url}{path}")).call(),
                Err(ureq::Error::Status(403, _))
            ));
        }
        let post = |origin: &str, session: &str| {
            ureq::post(&format!("{url}/invoke"))
                .set("Origin", origin)
                .set("X-Lenlu-Session", session)
                .send_string(r#"{"action":"library"}"#)
        };
        assert!(matches!(
            post(&url, "bad"),
            Err(ureq::Error::Status(403, _))
        ));
        assert!(matches!(
            post("https://example.org", "session"),
            Err(ureq::Error::Status(403, _))
        ));
        assert!(post(&url, "session")
            .unwrap()
            .into_string()
            .unwrap()
            .contains("Verify the license first"));
        worker.join().unwrap();
    }
}
