use crate::{
    host,
    license::{self, Action, Status},
    media,
    queue::{self, bytes, now, Job, Phase},
    update, Result, VERSION,
};
use eframe::egui::{self as eg, *};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

const ICON: &[u8] = include_bytes!("../../mobile/web/logo.png");
const GROUPS: &[u8] = include_bytes!("../assets/groups.png");
const NAV: [&str; 10] = [
    "Home",
    "Formats",
    "Batch",
    "Queue",
    "Process console",
    "Library",
    "History",
    "Statistics",
    "Converter",
    "Settings",
];
const THEMES: [(&str, [u8; 3], [u8; 3]); 7] = [
    ("Dark", [164, 136, 255], [14, 13, 23]),
    ("Green", [112, 237, 166], [11, 21, 19]),
    ("PowerShell", [139, 189, 255], [9, 20, 39]),
    ("Ubuntu", [255, 159, 108], [39, 13, 32]),
    ("Matrix", [112, 245, 87], [7, 16, 10]),
    ("Amber", [255, 199, 87], [28, 20, 10]),
    ("OLED", [193, 165, 255], [0, 0, 0]),
];
const MUTED: Color32 = Color32::from_rgb(174, 172, 197);
const GOOD: Color32 = Color32::from_rgb(100, 225, 173);
const PINK: Color32 = Color32::from_rgb(255, 134, 158);
const CARD: Color32 = Color32::from_rgb(29, 28, 42);
const LINE: Color32 = Color32::from_rgb(59, 56, 79);
fn panel() -> eg::Frame {
    eg::Frame::new()
        .fill(CARD)
        .stroke(Stroke::new(1_f32, LINE))
        .corner_radius(12)
        .inner_margin(18)
}
fn label(s: impl Into<String>) -> RichText {
    RichText::new(s).monospace().size(12.).color(MUTED)
}
fn title(ui: &mut Ui, s: &str) {
    ui.label(RichText::new(s).size(26.).strong());
    ui.add_space(6.);
}
fn button(ui: &mut Ui, s: &str, accent: Color32) -> bool {
    ui.add(
        Button::new(
            RichText::new(s)
                .strong()
                .color(Color32::from_rgb(13, 12, 23)),
        )
        .fill(accent)
        .min_size(vec2(112., 36.)),
    )
    .clicked()
}
fn stamp(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0)
        .map(|d| {
            d.with_timezone(&chrono::Local)
                .format("%d %b %Y  %H:%M")
                .to_string()
        })
        .unwrap_or_default()
}
fn icon(ctx: &Context, bytes: &[u8], name: &str) -> TextureHandle {
    let png = image::load_from_memory(bytes)
        .expect("bundled icon")
        .to_rgba8();
    ctx.load_texture(
        name,
        ColorImage::from_rgba_unmultiplied([png.width() as usize, png.height() as usize], &png),
        TextureOptions::LINEAR,
    )
}
fn auth_error(error: Box<dyn std::error::Error + Send + Sync>) -> String {
    match error.downcast_ref::<ureq::Error>() {
        Some(ureq::Error::Status(code, _)) => match code {
            401 => "Check your account and password or use password setup.",
            409 => "This account already exists. Sign in or set a password.",
            400 => "Check your details or request a fresh code.",
            403 => "License expired or revoked. Check the key or contact support.",
            429 => "Too many attempts. Please wait and try again.",
            _ => "The activation service is unavailable. Try again later.",
        }
        .into(),
        Some(_) => "Could not connect to OGD. Check your connection.".into(),
        None => error.to_string(),
    }
}
enum Event {
    Auth(Result<Status>),
    Update(Result<Option<update::Update>>),
    Info(String, Result<Value>),
    Library(Result<Value>),
    Progress(u64, String),
    End(u64, Result<PathBuf>),
    Image(String, ColorImage),
}
#[derive(Default)]
struct Account {
    user: String,
    email: String,
    name: String,
    password: String,
    repeat: String,
    code: String,
    key: String,
    challenge: String,
    mode: usize,
    consent: bool,
    working: bool,
    terms: bool,
    notice: String,
    valid: Option<Instant>,
    next: Option<Instant>,
    summary: String,
}
struct App {
    ctx: Context,
    tx: Sender<Event>,
    rx: Receiver<Event>,
    logo: TextureHandle,
    groups: TextureHandle,
    root: PathBuf,
    dir: PathBuf,
    prefs: Value,
    theme: usize,
    tab: usize,
    account: Account,
    url: String,
    batch: String,
    format: String,
    query: String,
    info: Value,
    source: String,
    fetching: Option<Arc<AtomicBool>>,
    cache: Option<(String, Instant, Value)>,
    thumb: Option<TextureHandle>,
    jobs: Vec<Job>,
    workers: Vec<thread::JoinHandle<()>>,
    limit: usize,
    retries: u8,
    delay: u32,
    subtitles: bool,
    private: bool,
    player: Option<crate::player::Player>,
    files: Vec<Value>,
    delete: Option<String>,
    logs: Vec<String>,
    toast: String,
    checking: bool,
    next_update: Instant,
    update: Option<update::Update>,
    update_note: String,
    install: bool,
    convert: String,
    codec: String,
    filter: String,
    wall: Option<TextureHandle>,
    alerts: bool,
    unread: usize,
    show_log: bool,
    auto_scroll: bool,
    console_filter: String,
}
pub fn start() -> Result<()> {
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
    let prefs = host::config()?;
    let dir = host::folder(&prefs)?;
    let jobs = queue::restore(&root.join("queue.json"))?;
    let view = ViewportBuilder::default()
        .with_title("LENLU DLP")
        .with_inner_size([1060., 720.])
        .with_min_inner_size([720., 510.])
        .with_icon(eframe::icon_data::from_png_bytes(ICON)?);
    let options = eframe::NativeOptions {
        viewport: view,
        ..Default::default()
    };
    eframe::run_native(
        "LENLU DLP",
        options,
        Box::new(move |cc| {
            let ctx = cc.egui_ctx.clone();
            let mut fonts = FontDefinitions::default();
            for (name, family, data) in [
                (
                    "DM Sans",
                    FontFamily::Proportional,
                    &include_bytes!("../assets/dm-sans.ttf")[..],
                ),
                (
                    "JetBrains Mono",
                    FontFamily::Monospace,
                    &include_bytes!("../assets/jetbrains-mono.ttf")[..],
                ),
            ] {
                fonts
                    .font_data
                    .insert(name.into(), FontData::from_static(data).into());
                fonts
                    .families
                    .get_mut(&family)
                    .unwrap()
                    .insert(0, name.into());
            }
            ctx.set_fonts(fonts);
            let (tx, rx) = mpsc::channel();
            let mut app = App {
                logo: icon(&ctx, ICON, "dlp"),
                groups: icon(&ctx, GROUPS, "groups"),
                ctx,
                tx,
                rx,
                root,
                dir,
                format: prefs["format"].as_str().unwrap_or("best").into(),
                limit: prefs["concurrent"].as_u64().unwrap_or(2).clamp(1, 6) as usize,
                retries: prefs["retries"].as_u64().unwrap_or(2).min(5) as u8,
                theme: prefs["theme_id"].as_u64().unwrap_or(0).min(6) as usize,
                alerts: prefs["alerts"] != false,
                prefs,
                jobs,
                tab: 0,
                account: Account::default(),
                url: String::new(),
                batch: String::new(),
                query: String::new(),
                info: Value::Null,
                source: String::new(),
                fetching: None,
                cache: None,
                thumb: None,
                workers: vec![],
                delay: 0,
                subtitles: false,
                private: false,
                player: None,
                files: vec![],
                delete: None,
                logs: vec![],
                toast: String::new(),
                checking: false,
                next_update: Instant::now(),
                update: None,
                update_note: "No update check yet".into(),
                install: false,
                convert: String::new(),
                codec: "mp3".into(),
                filter: String::new(),
                wall: None,
                unread: 0,
                show_log: false,
                auto_scroll: true,
                console_filter: String::new(),
            };
            app.style();
            if let Some(path) = app.prefs["wallpaper"].as_str() {
                app.load_image(path.into(), false);
            }
            app.auth(Action::Check);
            Ok(Box::new(app))
        }),
    )
    .map_err(|e| e.to_string())?;
    drop(lock);
    Ok(())
}
impl App {
    fn accent(&self) -> Color32 {
        rgb(THEMES[self.theme].1)
    }
    fn style(&self) {
        let mut s = (*self.ctx.style()).clone();
        s.visuals = Visuals::dark();
        s.visuals.panel_fill = rgb(THEMES[self.theme].2);
        s.visuals.override_text_color = Some(Color32::from_rgb(240, 238, 252));
        s.visuals.widgets.inactive.bg_fill = Color32::from_rgb(47, 45, 65);
        s.visuals.widgets.inactive.weak_bg_fill = Color32::from_rgb(47, 45, 65);
        s.visuals.widgets.hovered.weak_bg_fill = Color32::from_rgb(73, 65, 99);
        s.visuals.widgets.hovered.bg_stroke = Stroke::new(1_f32, self.accent());
        s.visuals.widgets.active.bg_stroke = Stroke::new(1_f32, self.accent());
        s.visuals.widgets.noninteractive.bg_stroke = Stroke::new(1_f32, LINE);
        s.visuals.selection.bg_fill = self.accent().gamma_multiply(0.36);
        s.visuals.hyperlink_color = self.accent();
        s.spacing.item_spacing = vec2(9., 10.);
        s.spacing.button_padding = vec2(12., 8.);
        s.spacing.interact_size.y = 32.;
        s.visuals.extreme_bg_color = Color32::from_rgb(15, 14, 25);
        s.text_styles
            .insert(TextStyle::Body, FontId::proportional(15.));
        s.text_styles
            .insert(TextStyle::Button, FontId::proportional(14.));
        s.animation_time = if self.prefs["reduce_motion"] == true {
            0.
        } else {
            0.14
        };
        self.ctx.set_style(s)
    }
    fn spawn(&self, f: impl FnOnce() -> Event + Send + 'static) {
        let tx = self.tx.clone();
        let c = self.ctx.clone();
        thread::spawn(move || {
            let _ = tx.send(f());
            c.request_repaint();
        });
    }
    fn auth(&mut self, op: Action) {
        if self.account.working {
            return;
        }
        self.account.working = true;
        self.account.notice.clear();
        self.spawn(move || Event::Auth(license::run(op)))
    }
    fn log(&mut self, message: impl Into<String>) {
        self.toast = message.into();
        self.logs
            .push(format!("{}    {}", stamp(now()), self.toast));
        self.unread += 1;
        if self.logs.len() > 300 {
            self.logs.drain(..50);
        }
    }
    fn notify(&mut self, s: &str) {
        self.log(s);
        if self.alerts {
            let text = s.to_owned();
            thread::spawn(move || {
                let _ = notify_rust::Notification::new()
                    .summary("LENLU DLP")
                    .body(&text)
                    .appname("LENLU DLP")
                    .show();
            });
        }
    }
    fn persist(&mut self) {
        if let Err(e) = queue::persist(
            &self.root.join("queue.json"),
            &self
                .jobs
                .iter()
                .filter(|j| !j.private)
                .cloned()
                .collect::<Vec<_>>(),
        ) {
            self.log(format!("Could not save queue. {e}"))
        }
    }
    fn save(&mut self) {
        self.prefs["format"] = json!(self.format);
        self.prefs["concurrent"] = json!(self.limit);
        self.prefs["retries"] = json!(self.retries);
        self.prefs["theme_id"] = json!(self.theme);
        self.prefs["alerts"] = json!(self.alerts);
        self.prefs["outtmpl"] = json!(self.dir.join("%(title)s.%(ext)s"));
        if let Err(e) = license::save(&self.root.join("settings.json"), &self.prefs) {
            self.log(e.to_string())
        }
    }
    fn refresh(&self) {
        let d = self.dir.clone();
        self.spawn(move || Event::Library(host::library(&d)))
    }
    fn load_image(&self, src: String, network: bool) {
        let tx = self.tx.clone();
        let ctx = self.ctx.clone();
        thread::spawn(move || {
            use std::io::Read;
            let mut data = vec![];
            let reader: Option<Box<dyn Read>> = if network {
                if !src.starts_with("https://") {
                    return;
                }
                ureq::AgentBuilder::new()
                    .redirects(0)
                    .timeout(Duration::from_secs(10))
                    .build()
                    .get(&src)
                    .call()
                    .ok()
                    .map(|r| Box::new(r.into_reader()) as Box<dyn Read>)
            } else {
                fs::File::open(&src)
                    .ok()
                    .map(|f| Box::new(f) as Box<dyn Read>)
            };
            let Some(reader) = reader else { return };
            if reader.take(12 << 20).read_to_end(&mut data).is_err() {
                return;
            }
            let Ok(mut r) =
                image::ImageReader::new(std::io::Cursor::new(data)).with_guessed_format()
            else {
                return;
            };
            let mut limits = image::Limits::default();
            limits.max_alloc = Some(96 << 20);
            limits.max_image_width = Some(8192);
            limits.max_image_height = Some(8192);
            r.limits(limits);
            if let Ok(im) = r.decode() {
                let im = if network {
                    im.thumbnail(500, 300)
                } else {
                    im.thumbnail(1920, 1080)
                }
                .to_rgba8();
                let _ = tx.send(Event::Image(
                    src,
                    ColorImage::from_rgba_unmultiplied(
                        [im.width() as usize, im.height() as usize],
                        &im,
                    ),
                ));
                ctx.request_repaint();
            }
        });
    }
    fn fetch(&mut self, force: bool) {
        if self.fetching.is_some() {
            return;
        }
        let src = self.url.trim().to_string();
        if let Err(e) = media::target(&src) {
            self.log(e.to_string());
            return;
        }
        if let Some((old, when, v)) = &self.cache {
            if !force && old == &src && when.elapsed() < Duration::from_secs(300) {
                self.info = v.clone();
                self.source = src;
                self.log("Loaded cached metadata");
                return;
            }
        }
        let flag = Arc::new(AtomicBool::new(false));
        self.fetching = Some(flag.clone());
        let dir = self.dir.clone();
        let opts = self.prefs.clone();
        self.info = Value::Null;
        self.thumb = None;
        self.spawn(move || {
            let res = media::process(&src, None, &dir, flag, |_| {}, &Value::Null, &opts);
            Event::Info(src, res)
        })
    }
    fn enqueue(&mut self, src: String, mode: String, convert: bool) {
        let src = src.trim().to_string();
        if !convert && media::target(&src).is_err() {
            self.log("Enter a valid URL or search phrase.");
            return;
        }
        if self
            .jobs
            .iter()
            .any(|j| j.source == src && j.format == mode && !j.phase.done())
        {
            self.log("Already queued");
            return;
        }
        let mut job = Job::new(src, mode, self.dir.clone(), convert);
        job.after = now() + self.delay as i64 * 60;
        job.subtitle = self.subtitles;
        job.private = self.private;
        self.jobs.push(job);
        self.persist();
        self.log("Added to queue");
        self.tab = 3
    }
    fn schedule(&mut self) {
        self.workers.retain(|h| !h.is_finished());
        while self.workers.len() < self.limit {
            let Some(j) = self
                .jobs
                .iter_mut()
                .find(|j| j.phase == Phase::Waiting && j.after <= now())
            else {
                break;
            };
            j.phase = Phase::Running;
            j.stop = Arc::default();
            j.progress = Default::default();
            let job = j.clone();
            let id = j.id;
            let tx = self.tx.clone();
            let ctx = self.ctx.clone();
            let opts = self.prefs.clone();
            self.persist();
            self.workers.push(thread::spawn(move || {
                let msgs = tx.clone();
                let c = ctx.clone();
                let result = job.run(&opts, move |line| {
                    let _ = msgs.send(Event::Progress(id, line));
                    c.request_repaint();
                });
                let _ = tx.send(Event::End(id, result));
                ctx.request_repaint();
            }));
        }
    }
    fn events(&mut self) {
        while let Ok(event) = self.rx.try_recv() {
            match event {
                Event::Auth(res) => {
                    let a = &mut self.account;
                    a.working = false;
                    a.next = None;
                    match res {
                        Ok(Status::Active {
                            remaining,
                            expires,
                            offline,
                            grace,
                        }) => {
                            a.terms = false;
                            a.challenge.clear();
                            a.notice.clear();
                            a.valid =
                                Some(Instant::now() + Duration::from_millis(remaining.min(360000)));
                            a.next = Some(
                                Instant::now()
                                    + Duration::from_secs(if offline { 45 } else { 300 }),
                            );
                            a.summary = format!(
                                "{}   /   {}   /   expires {}",
                                if grace { "Grace period" } else { "Active" },
                                if offline {
                                    "Signed offline receipt"
                                } else {
                                    "Verified online"
                                },
                                stamp((expires / 1000) as i64)
                            );
                            self.refresh();
                        }
                        Ok(Status::Terms) => {
                            a.terms = true;
                            a.valid = None
                        }
                        Ok(Status::Login) => {
                            a.terms = false;
                            a.valid = None
                        }
                        Ok(Status::Code(id)) => {
                            a.challenge = id;
                            a.notice = "Enter the code sent to your registered email.".into();
                        }
                        Err(err) => {
                            a.notice = auth_error(err);
                            a.valid = None;
                            a.terms = false
                        }
                    }
                }
                Event::Info(src, result) => {
                    let stopped = self
                        .fetching
                        .take()
                        .is_some_and(|v| v.load(Ordering::Relaxed));
                    if stopped {
                        continue;
                    }
                    match result {
                        Ok(v) => {
                            if let Some(url) = v["thumbnail"].as_str() {
                                self.load_image(url.into(), true)
                            }
                            self.cache = Some((src.clone(), Instant::now(), v.clone()));
                            self.info = v;
                            self.source = src;
                            self.log("Media information ready");
                        }
                        Err(e) => self.log(e.to_string()),
                    }
                }
                Event::Progress(id, line) => {
                    if let Some(j) = self.jobs.iter_mut().find(|j| j.id == id) {
                        j.progress.apply(&line)
                    }
                }
                Event::End(id, res) => {
                    if let Some(j) = self.jobs.iter_mut().find(|j| j.id == id) {
                        j.finish(res, self.retries);
                        let phase = j.phase;
                        let err = j.error.clone();
                        self.persist();
                        match phase {
                            Phase::Saved => {
                                self.refresh();
                                self.notify("Saved and verified the output file.")
                            }
                            Phase::Failed => self.notify(&err),
                            _ => self.log(format!("Task {phase:?}")),
                        }
                    }
                }
                Event::Library(Ok(files)) => {
                    self.files = files.as_array().cloned().unwrap_or_default()
                }
                Event::Library(Err(e)) => self.log(e.to_string()),
                Event::Image(src, im) => {
                    let texture = self.ctx.load_texture("media", im, TextureOptions::LINEAR);
                    if self.info["thumbnail"] == src {
                        self.thumb = Some(texture)
                    } else if self.prefs["wallpaper"] == src {
                        self.wall = Some(texture)
                    }
                }
                Event::Update(res) => {
                    self.checking = false;
                    self.update_note = match res {
                        Ok(Some(v)) => {
                            let msg = format!("Verified update {} is ready.", v.version);
                            self.update = Some(v);
                            self.notify(&msg);
                            msg
                        }
                        Ok(None) => "Up to date".into(),
                        Err(_) => "Update service unavailable. Your version is unchanged.".into(),
                    }
                }
            }
        }
    }
    fn brand(&self, ui: &mut Ui) {
        ui.horizontal(|ui| {
            ui.image((self.logo.id(), vec2(42., 42.)));
            ui.vertical(|ui| {
                ui.spacing_mut().item_spacing.y = 0.;
                ui.label(RichText::new("LENLU DLP").strong().size(18.));
                ui.label(label(format!("v{VERSION}")).color(self.accent()));
            });
        });
    }
    fn footer(&self, ui: &mut Ui) {
        ui.horizontal(|ui| {
            ui.image((self.groups.id(), vec2(20., 23.)));
            ui.label(
                RichText::new("Developed by LENLU GROUPS")
                    .color(MUTED)
                    .size(12.),
            );
            ui.hyperlink_to("@lenlugroups", "https://www.instagram.com/lenlugroups/");
            if ui.link("Contact support").clicked() {
                let _ = host::open("mailto:lenlugroups@gmail.com");
            }
        });
    }
    fn account(&mut self, ui: &mut Ui) {
        let accent = self.accent();
        let mut op = None;
        panel().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(label("OGD   /   DEVICE ACTIVATION").color(accent));
            let a = &mut self.account;
            if a.terms {
                title(ui, "Software terms");
                ScrollArea::vertical()
                    .id_salt("terms")
                    .max_height((ui.ctx().screen_rect().height() - 370.).clamp(130., 410.))
                    .show(ui, |ui| {
                        ui.label(license::TERMS);
                    });
                ui.checkbox(
                    &mut a.consent,
                    "I have read and accept the LENLU DLP software terms.",
                );
                ui.horizontal(|ui| {
                    ui.add_enabled_ui(a.consent && !a.working, |ui| {
                        if button(ui, "Accept and continue", accent) {
                            op = Some(Action::Accept)
                        }
                    });
                    if ui.button("Decline").clicked() {
                        ui.ctx().send_viewport_cmd(ViewportCommand::Close)
                    }
                });
            } else if !a.summary.is_empty() && a.valid.is_some() {
                ui.label(&a.summary);
                ui.label(label("10-day license   /   30-hour desktop grace period"));
                ui.horizontal_wrapped(|ui| {
                    if ui.button("Recheck license").clicked() {
                        op = Some(Action::Check)
                    }
                    if ui.button("Review terms").clicked() {
                        a.terms = true;
                        a.valid = None;
                    }
                    if ui.button("Change account").clicked() {
                        a.valid = None;
                        a.next = None;
                        a.summary.clear()
                    }
                });
            } else {
                title(ui, "Activate LENLU DLP");
                if a.challenge.is_empty() {
                    ui.horizontal_wrapped(|ui| {
                        for (i, s) in ["Sign in", "Create account", "Set or reset password"]
                            .iter()
                            .enumerate()
                        {
                            if ui.selectable_value(&mut a.mode, i, *s).changed() {
                                a.password.clear();
                                a.repeat.clear();
                                a.notice.clear()
                            }
                        }
                    });
                    if a.mode == 1 {
                        ui.add(
                            TextEdit::singleline(&mut a.name)
                                .hint_text("Full name")
                                .desired_width(f32::INFINITY),
                        );
                    }
                    ui.add(
                        TextEdit::singleline(&mut a.user)
                            .hint_text(if a.mode == 1 {
                                "Username"
                            } else {
                                "Username or email"
                            })
                            .desired_width(f32::INFINITY),
                    );
                    if a.mode == 1 {
                        ui.add(
                            TextEdit::singleline(&mut a.email)
                                .hint_text("Email")
                                .desired_width(f32::INFINITY),
                        );
                    }
                } else {
                    ui.add(
                        TextEdit::singleline(&mut a.code)
                            .hint_text("Six-digit code")
                            .char_limit(6)
                            .desired_width(f32::INFINITY),
                    );
                }
                if (a.challenge.is_empty() && a.mode != 2)
                    || (!a.challenge.is_empty() && a.mode == 2)
                {
                    ui.add(
                        TextEdit::singleline(&mut a.password)
                            .password(true)
                            .hint_text(if a.mode == 0 {
                                "Password"
                            } else {
                                "New password · 12 characters minimum"
                            })
                            .desired_width(f32::INFINITY),
                    );
                    if a.mode != 0 {
                        ui.add(
                            TextEdit::singleline(&mut a.repeat)
                                .password(true)
                                .hint_text("Confirm password")
                                .desired_width(f32::INFINITY),
                        );
                    }
                }
                ui.add_enabled_ui(!a.working, |ui| {
                    if button(
                        ui,
                        if !a.challenge.is_empty() {
                            "Verify code"
                        } else if a.mode == 0 {
                            "Sign in and activate"
                        } else {
                            "Send verification code"
                        },
                        accent,
                    ) {
                        if a.user.trim().is_empty() {
                            a.notice = "Enter your account details.".into()
                        } else if ((a.mode == 1 && a.challenge.is_empty())
                            || (a.mode == 2 && !a.challenge.is_empty()))
                            && (a.password.trim().chars().count() < 12 || a.password != a.repeat)
                        {
                            a.notice = "Enter matching passwords of at least 12 characters.".into()
                        } else if a.mode == 1
                            && a.challenge.is_empty()
                            && (a.email.trim().is_empty() || a.name.trim().is_empty())
                        {
                            a.notice = "Enter your full name and email.".into()
                        } else {
                            let pw = std::mem::take(&mut a.password);
                            a.repeat.clear();
                            op = Some(if !a.challenge.is_empty() {
                                Action::Verify(a.challenge.clone(), std::mem::take(&mut a.code), pw)
                            } else if a.mode == 0 {
                                Action::Login(a.user.clone(), pw)
                            } else {
                                Action::Request(
                                    a.user.clone(),
                                    if a.mode == 1 {
                                        a.email.clone()
                                    } else {
                                        String::new()
                                    },
                                    a.name.clone(),
                                    pw,
                                )
                            });
                        }
                    }
                    if !a.challenge.is_empty() && ui.link("Start over").clicked() {
                        a.challenge.clear();
                        a.code.clear();
                        a.password.clear();
                        a.repeat.clear();
                    }
                });
            }
            if !a.terms {
                ui.separator();
                ui.horizontal_wrapped(|ui| {
                    ui.add(
                        TextEdit::singleline(&mut a.key)
                            .password(true)
                            .hint_text("OGD renewal key")
                            .desired_width(230.),
                    );
                    if ui.button("Paste").clicked() {
                        if let Ok(s) = arboard::Clipboard::new().and_then(|mut v| v.get_text()) {
                            a.key = s.trim().into()
                        }
                    }
                    if ui
                        .add_enabled(
                            !a.working && !a.key.is_empty(),
                            Button::new("Verify and renew"),
                        )
                        .clicked()
                    {
                        op = Some(Action::Renew(std::mem::take(&mut a.key)))
                    }
                    if a.valid.is_none() && ui.button("Recheck").clicked() {
                        op = Some(Action::Check)
                    }
                });
            }
            if a.working {
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label("Checking license…");
                });
            }
            if !a.notice.is_empty() {
                ui.colored_label(accent, &a.notice);
            }
        });
        if let Some(action) = op {
            self.auth(action)
        }
    }
    fn format_select(&mut self, ui: &mut Ui) {
        ui.horizontal_wrapped(|ui| {
            ui.label(label("OUTPUT"));
            ComboBox::from_id_salt("preset")
                .selected_text(&self.format)
                .width(160.)
                .show_ui(ui, |ui| {
                    for (id, desc) in [
                        ("best", "Best available"),
                        ("mp4", "Compatible MP4"),
                        ("b[height<=480]/worst", "Data saver"),
                        ("ba/b", "Original audio"),
                        ("mp3", "MP3 · 320 kbps"),
                        ("wav", "WAV"),
                        ("flac", "FLAC"),
                        ("opus", "Opus"),
                        ("aac", "AAC"),
                        ("m4a", "M4A"),
                        ("ogg", "OGG"),
                        ("thumbnail", "Thumbnail"),
                    ] {
                        if ui
                            .selectable_value(&mut self.format, id.into(), desc)
                            .changed()
                        {
                            self.save()
                        }
                    }
                });
            ui.checkbox(&mut self.subtitles, "Subtitles");
            ui.label(label("DELAY"));
            ui.add(
                DragValue::new(&mut self.delay)
                    .range(0..=10080)
                    .suffix(" min"),
            );
        });
    }
    fn home(&mut self, ui: &mut Ui) {
        let accent = self.accent();
        title(ui, "Media terminal");
        panel().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(label("01   /   SOURCE").color(accent));
            ui.horizontal(|ui| {
                let resp = ui.add_sized(
                    [ui.available_width() - 125., 40.],
                    TextEdit::singleline(&mut self.url)
                        .hint_text("Paste a media URL or enter a search")
                        .margin(vec2(10., 9.)),
                );
                if resp.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
                    self.fetch(false)
                }
                if ui.button("Paste").clicked() {
                    if let Ok(s) = arboard::Clipboard::new().and_then(|mut v| v.get_text()) {
                        if s.lines().count() > 1 {
                            self.batch = s;
                            self.tab = 2
                        } else {
                            self.url = s.trim().into()
                        }
                    }
                }
                if ui.button("Clear").clicked() {
                    self.url.clear();
                    self.info = Value::Null;
                    self.thumb = None
                }
            });
            self.format_select(ui);
            ui.horizontal_wrapped(|ui| {
                if let Some(flag) = &self.fetching {
                    ui.spinner();
                    if ui.button("Cancel fetch").clicked() {
                        flag.store(true, Ordering::Relaxed)
                    }
                } else if button(ui, "Fetch info", accent) {
                    self.fetch(false)
                }
                if ui
                    .button(if self.delay > 0 {
                        "Schedule"
                    } else {
                        "Quick download"
                    })
                    .clicked()
                {
                    self.enqueue(self.url.clone(), self.format.clone(), false)
                }
                if self.info.is_object() && ui.button("Refresh").clicked() {
                    self.fetch(true)
                }
            });
        });
        ui.add_space(5.);
        if self.info.is_object() && self.source == self.url.trim() {
            panel().show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    if let Some(t) = &self.thumb {
                        ui.add(Image::new(t).max_width(180.).max_height(120.));
                    }
                    ui.vertical(|ui| {
                        ui.label(label("02   /   MEDIA DETAILS").color(accent));
                        ui.label(
                            RichText::new(self.info["title"].as_str().unwrap_or_default())
                                .size(19.),
                        );
                        let fields = [
                            "uploader",
                            "duration_string",
                            "upload_date",
                            "extractor",
                            "live_status",
                        ]
                        .map(|f| self.info[f].as_str().unwrap_or(""))
                        .into_iter()
                        .filter(|x| !x.is_empty())
                        .collect::<Vec<_>>()
                        .join("    /    ");
                        ui.label(fields);
                        if ui
                            .button(format!(
                                "Browse {} streams",
                                self.info["formats"].as_array().map_or(0, Vec::len)
                            ))
                            .clicked()
                        {
                            self.tab = 1;
                        }
                    });
                });
            });
        } else {
            ui.label(label("RECENT FILES"));
            self.library(ui, true);
        }
        ui.add_space(8.);
        ui.label(label(
            "Use only copyright-free media you have permission to download.",
        ));
    }
    fn formats(&mut self, ui: &mut Ui) {
        title(ui, "Format matrix");
        self.format_select(ui);
        ui.add(
            TextEdit::singleline(&mut self.filter)
                .hint_text("Filter by ID, resolution, codec or container")
                .desired_width(f32::INFINITY),
        );
        let Some(rows) = self.info["formats"].as_array() else {
            ui.label("Fetch a media link on Home to see available streams.");
            return;
        };
        let mut selected = None;
        ScrollArea::both().id_salt("formats").show(ui, |ui| {
            Grid::new("format-table")
                .striped(true)
                .min_col_width(55.)
                .show(ui, |ui| {
                    for head in [
                        "ID",
                        "FORMAT",
                        "RESOLUTION",
                        "FPS",
                        "VIDEO / AUDIO",
                        "SIZE",
                        "KBPS",
                    ] {
                        ui.label(label(head));
                    }
                    ui.end_row();
                    for f in rows.iter().rev() {
                        let s = |k: &str| f[k].as_str().unwrap_or("—");
                        let id = s("format_id");
                        let codec = format!("{} / {}", s("vcodec"), s("acodec"));
                        if id == "—"
                            || f["has_drm"] == true
                            || s("protocol") == "mhtml"
                            || !format!("{} {} {} {}", id, s("ext"), s("resolution"), codec)
                                .to_lowercase()
                                .contains(&self.filter.to_lowercase())
                        {
                            continue;
                        }
                        if ui
                            .selectable_label(self.format == id, id)
                            .on_hover_text("Save this original stream")
                            .clicked()
                        {
                            selected = Some((id.to_owned(), s("acodec") == "none"))
                        }
                        ui.label(s("ext"));
                        ui.label(s("resolution"));
                        ui.label(
                            f["fps"]
                                .as_f64()
                                .map(|v| v.to_string())
                                .unwrap_or("—".into()),
                        );
                        ui.label(codec);
                        ui.label(
                            f["filesize"]
                                .as_u64()
                                .map(bytes)
                                .or_else(|| {
                                    f["filesize_approx"]
                                        .as_u64()
                                        .map(|n| format!("~{}", bytes(n)))
                                })
                                .unwrap_or("Unknown".into()),
                        );
                        ui.label(
                            f["tbr"]
                                .as_f64()
                                .map(|x| format!("{x:.0}"))
                                .unwrap_or("—".into()),
                        );
                        ui.end_row();
                    }
                });
        });
        if let Some((id, video)) = selected {
            self.format = id;
            self.save();
            if video {
                self.log("Video only. Select Add best audio to merge.")
            }
        }
    }
    fn batch(&mut self, ui: &mut Ui) {
        title(ui, "Batch downloads");
        self.format_select(ui);
        ui.add(
            TextEdit::multiline(&mut self.batch)
                .desired_width(f32::INFINITY)
                .desired_rows(10)
                .font(TextStyle::Monospace)
                .hint_text("One URL per line"),
        );
        if button(ui, "Queue batch", self.accent()) {
            for line in self
                .batch
                .clone()
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
            {
                self.enqueue(line.into(), self.format.clone(), false)
            }
        }
    }
    fn tasks(&mut self, ui: &mut Ui, history: bool) {
        let accent = self.accent();
        let mut dirty = false;
        let mut up = None;
        let mut again = None;
        if history {
            ui.horizontal_wrapped(|ui| {
                ui.add(TextEdit::singleline(&mut self.query).hint_text("Search history"));
                if ui.button("Export JSON").clicked() {
                    if let Some(p) = rfd::FileDialog::new()
                        .set_file_name("lenlu-history.json")
                        .save_file()
                    {
                        let rows: Vec<_> = self
                            .jobs
                            .iter()
                            .filter(|j| j.phase.done() && !j.private)
                            .cloned()
                            .collect();
                        if let Err(e) = queue::persist(&p, &rows) {
                            self.log(e.to_string())
                        }
                    }
                }
                if ui
                    .button("Clear history")
                    .on_hover_text("Keeps downloaded files")
                    .clicked()
                {
                    self.jobs.retain(|j| !j.phase.done());
                    dirty = true;
                }
            });
        }
        let mut count = 0;
        for (i, j) in self.jobs.iter_mut().enumerate() {
            if j.phase.done() != history
                || history && !j.source.to_lowercase().contains(&self.query.to_lowercase())
            {
                continue;
            }
            count += 1;
            ui.push_id(j.id, |ui| {
                panel().show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.horizontal_wrapped(|ui| {
                        ui.label(label(format!("{:?}    /    {}", j.phase, j.format)).color(
                            match j.phase {
                                Phase::Saved => GOOD,
                                Phase::Failed => PINK,
                                _ => accent,
                            },
                        ));
                        ui.label(label(stamp(j.created)));
                        if j.after > now() {
                            ui.label(format!("Starts {}", stamp(j.after)));
                        }
                    });
                    let display = j
                        .file
                        .as_deref()
                        .and_then(Path::file_name)
                        .and_then(|s| s.to_str())
                        .unwrap_or_else(|| j.source.split('?').next().unwrap_or(""));
                    ui.add(Label::new(display).truncate());
                    if !j.error.is_empty() {
                        ui.colored_label(PINK, &j.error);
                    }
                    if !history {
                        let p = &j.progress;
                        let (got, total, estimated) = p.totals();
                        if let Some(n) = p
                            .conversion
                            .or_else(|| total.map(|t| got as f32 / t as f32))
                        {
                            ui.add(ProgressBar::new(n.min(1.)).fill(accent).show_percentage());
                        }
                        ui.horizontal_wrapped(|ui| {
                            ui.label(if p.stage.is_empty() {
                                "Preparing"
                            } else {
                                &p.stage
                            });
                            if !j.convert {
                                ui.monospace(format!(
                                    "{} / {}{}",
                                    bytes(got),
                                    if estimated { "~" } else { "" },
                                    total.map(bytes).unwrap_or("Unknown".into())
                                ));
                                if let Some(t) = total {
                                    ui.label(format!("{} left", bytes(t.saturating_sub(got))));
                                }
                            }
                            if let Some(v) = p.rate {
                                ui.label(format!("{}/s", bytes(v as u64)));
                            }
                            if let Some(n) = p.eta {
                                ui.label(format!("ETA {:02}:{:02}", n / 60, n % 60));
                            }
                            if p.seconds > 0. {
                                ui.label(format!("{:.0}s elapsed", p.seconds));
                            }
                        });
                        if p.parts.len() > 1 {
                            for part in p.parts.values() {
                                ui.label(label(format!(
                                    "{}   {} / {}",
                                    part.kind,
                                    bytes(part.got),
                                    part.total.map(bytes).unwrap_or("Unknown".into())
                                )));
                            }
                        }
                    } else if j.phase == Phase::Saved {
                        ui.label(bytes(j.size));
                    }
                    ui.label(label(j.dest.display().to_string()));
                    ui.horizontal_wrapped(|ui| {
                        if !history {
                            if j.phase == Phase::Running
                                && !j.convert
                                && ui
                                    .button("Pause")
                                    .on_hover_text("Resume from partial data when supported")
                                    .clicked()
                            {
                                j.stop.store(true, Ordering::Relaxed);
                                j.phase = Phase::Pausing;
                                dirty = true;
                            }
                            if j.phase == Phase::Waiting && i > 0 && ui.button("Move up").clicked()
                            {
                                up = Some(i)
                            }
                            if j.phase == Phase::Paused && ui.button("Resume").clicked() {
                                j.retry();
                                dirty = true;
                            }
                            if ui.button("Cancel").clicked() {
                                j.phase = if j.phase.active() {
                                    j.stop.store(true, Ordering::Relaxed);
                                    Phase::Cancelling
                                } else {
                                    Phase::Cancelled
                                };
                                dirty = true;
                            }
                        } else {
                            if let Some(p) = &j.file {
                                if p.is_file()
                                    && p.file_name()
                                        .is_some_and(|n| host::valid(&n.to_string_lossy()))
                                    && ui.button("Open file").clicked()
                                {
                                    let _ = host::open(&p.to_string_lossy());
                                }
                            }
                            if ui
                                .button(if j.phase == Phase::Saved {
                                    "Repeat"
                                } else {
                                    "Retry"
                                })
                                .clicked()
                            {
                                again = Some((j.source.clone(), j.format.clone(), j.convert))
                            }
                            if ui.button("Copy source").clicked() {
                                ui.ctx().copy_text(j.source.clone())
                            }
                        }
                        if ui.button("Open folder").clicked() {
                            let _ = host::open(&j.dest.to_string_lossy());
                        }
                    });
                })
            });
        }
        if count == 0 {
            ui.label("No matching tasks.");
        }
        if let Some(i) = up {
            self.jobs.swap(i - 1, i);
            dirty = true;
        }
        if dirty {
            self.persist()
        }
        if let Some((src, mode, c)) = again {
            self.enqueue(src, mode, c)
        }
    }
    fn library(&mut self, ui: &mut Ui, short: bool) {
        if !short {
            ui.horizontal_wrapped(|ui| {
                ui.add(TextEdit::singleline(&mut self.query).hint_text("Search files"));
                if ui.button("Refresh").clicked() {
                    self.refresh()
                }
                if ui.button("Open folder").clicked() {
                    let _ = host::open(&self.dir.to_string_lossy());
                }
            });
        }
        let query = self.query.to_lowercase();
        let rows: Vec<_> = self
            .files
            .iter()
            .filter(|v| {
                short
                    || v["name"]
                        .as_str()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains(&query)
            })
            .take(if short { 4 } else { usize::MAX })
            .collect();
        if rows.is_empty() {
            panel().show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.label("No media in this view.");
                ui.label(label(self.dir.display().to_string()));
            });
            return;
        }
        let mut error = None;
        let mut renamed = false;
        ScrollArea::vertical()
            .id_salt("files")
            .max_height(if short {
                220.
            } else {
                ui.available_height().max(360.)
            })
            .show_rows(ui, 44., rows.len(), |ui, range| {
                for i in range {
                    let f = rows[i];
                    let name = f["name"].as_str().unwrap_or_default();
                    ui.push_id(i, |ui| {
                        ui.horizontal(|ui| {
                            let width =
                                (ui.available_width() - if short { 215. } else { 398. }).max(110.);
                            ui.add_sized([width, 32.], Label::new(name).truncate())
                                .on_hover_text(name);
                            ui.label(label(bytes(f["size"].as_u64().unwrap_or(0))));
                            if ui.button("Play").clicked() {
                                match host::media_file(&self.dir, name) {
                                    Ok(file) => {
                                        self.player =
                                            Some(crate::player::Player::new(file, self.ctx.clone()))
                                    }
                                    Err(e) => error = Some(e.to_string()),
                                }
                            }
                            if !short && ui.button("Open").clicked() {
                                if let Err(e) = host::media_file(&self.dir, name)
                                    .and_then(|p| host::open(&p.to_string_lossy()))
                                {
                                    error = Some(e.to_string());
                                }
                            }
                            if !short {
                                if ui.button("Rename").clicked() {
                                    if let Some(new) = tinyfiledialogs::input_box(
                                        "Rename media",
                                        "New file name",
                                        name,
                                    ) {
                                        if let Err(e) = rename(&self.dir, name, &new) {
                                            error = Some(e.to_string())
                                        } else {
                                            renamed = true
                                        }
                                    }
                                }
                                if ui.button("Trash").clicked() {
                                    self.delete = Some(name.into())
                                }
                            }
                        })
                    });
                }
            });
        if let Some(s) = error {
            self.log(s)
        }
        if renamed {
            self.refresh()
        }
    }
    fn settings(&mut self, ui: &mut Ui) {
        title(ui, "Settings");
        let accent = self.accent();
        panel().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(label("DOWNLOADS").color(accent));
            ui.label(self.dir.display().to_string());
            if ui.button("Choose folder").clicked() {
                if let Some(dir) = rfd::FileDialog::new()
                    .set_directory(&self.dir)
                    .pick_folder()
                {
                    if let Ok(d) = dir.canonicalize() {
                        if d.parent().is_some() {
                            self.dir = d;
                            self.files.clear();
                            self.refresh();
                            self.save()
                        }
                    }
                }
            }
            self.format_select(ui);
            if ui
                .add(Slider::new(&mut self.limit, 1..=6).text("Simultaneous downloads"))
                .changed()
            {
                self.save()
            }
            if ui
                .add(Slider::new(&mut self.retries, 0..=5).text("Retries"))
                .changed()
            {
                self.save()
            }
            let mut limit = self.prefs["ratelimit"].as_str().unwrap_or("").to_string();
            ui.horizontal_wrapped(|ui| {
                ui.label("Speed limit");
                if ui
                    .add(
                        TextEdit::singleline(&mut limit)
                            .hint_text("2M, 500K or empty")
                            .desired_width(160.),
                    )
                    .changed()
                {
                    self.prefs["ratelimit"] = json!(limit);
                    self.save()
                }
                if ui.button("Choose cookies.txt").clicked() {
                    if let Some(p) = rfd::FileDialog::new()
                        .add_filter("Cookies", &["txt"])
                        .pick_file()
                    {
                        self.prefs["cookiefile"] = json!(p);
                        self.save()
                    }
                }
                if self.prefs["cookiefile"].is_string()
                    && ui.button("Remove cookies link").clicked()
                {
                    self.prefs["cookiefile"] = Value::Null;
                    self.save()
                }
            });
            for (key, text) in [
                ("embedmetadata", "Embed metadata"),
                ("writethumbnail", "Embed thumbnail"),
                ("reduce_motion", "Reduce motion"),
            ] {
                let mut checked = self.prefs[key] == true;
                if ui.checkbox(&mut checked, text).changed() {
                    self.prefs[key] = json!(checked);
                    self.style();
                    self.save()
                }
            }
            let mut skip = self.prefs["sponsorblock_remove"].is_array();
            if ui
                .checkbox(&mut skip, "Remove sponsored segments with SponsorBlock")
                .changed()
            {
                self.prefs["sponsorblock_remove"] = if skip {
                    json!(["sponsor"])
                } else {
                    Value::Null
                };
                self.save()
            }
            ui.checkbox(
                &mut self.private,
                "Private session for new tasks (no saved history or restart recovery)",
            );
            if ui.button("Clear metadata cache").clicked() {
                self.cache = None;
                self.thumb = None;
                self.info = Value::Null;
                self.log("Cache cleared")
            }
        });
        panel().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(label("APPEARANCE").color(accent));
            ui.horizontal_wrapped(|ui| {
                for (i, (name, _, _)) in THEMES.iter().enumerate() {
                    if ui.selectable_value(&mut self.theme, i, *name).changed() {
                        self.style();
                        self.save()
                    }
                }
            });
            ui.horizontal_wrapped(|ui| {
                if ui.button("Wallpaper").clicked() {
                    if let Some(p) = rfd::FileDialog::new()
                        .add_filter("Image", &["jpg", "jpeg", "webp", "png"])
                        .pick_file()
                    {
                        self.prefs["wallpaper"] = json!(p);
                        self.load_image(p.to_string_lossy().into(), false);
                        self.save()
                    }
                }
                if ui.button("Reset wallpaper").clicked() {
                    self.prefs["wallpaper"] = Value::Null;
                    self.wall = None;
                    self.save()
                }
                eg::gui_zoom::zoom_menu_buttons(ui);
            });
        });
        panel().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(label("NOTIFICATIONS   /   UPDATES").color(accent));
            if ui
                .checkbox(&mut self.alerts, "System notifications")
                .changed()
            {
                self.save()
            }
            if ui.button("Test notification").clicked() {
                self.notify("Notifications are working.")
            }
            ui.label(format!("Installed {VERSION}    /    {}", self.update_note));
            if self.checking {
                ui.spinner();
            } else if ui.button("Check for updates").clicked() {
                self.next_update = Instant::now()
            }
            if let Some(u) = self.update.as_ref() {
                if ui
                    .add_enabled(
                        self.workers.is_empty() && self.player.is_none() && self.fetching.is_none(),
                        Button::new(format!("Install {} and restart", u.version)),
                    )
                    .clicked()
                {
                    self.install = true
                }
            }
        });
        self.account(ui);
        ui.collapsing("Third-party notices", |ui| {
            ui.label(include_str!("../THIRD-PARTY.txt"));
        });
        self.footer(ui);
    }
    fn main_view(&mut self, ui: &mut Ui) {
        let accent = self.accent();
        match self.tab {
            0 => self.home(ui),
            1 => {
                ui.horizontal_wrapped(|ui| {
                    if self.info.is_object() && button(ui, "Queue selected", accent) {
                        self.enqueue(self.source.clone(), self.format.clone(), false)
                    }
                    if let Some(rows) = self.info["formats"].as_array() {
                        if rows
                            .iter()
                            .any(|row| row["format_id"] == self.format && row["acodec"] == "none")
                            && ui.button("Add best audio").clicked()
                        {
                            self.format.push_str("+ba");
                        }
                    }
                });
                self.formats(ui)
            }
            2 => self.batch(ui),
            3 => {
                title(ui, "Download queue");
                self.tasks(ui, false);
            }
            4 => {
                title(ui, "Process console");
                self.tasks(ui, false);
                ui.horizontal_wrapped(|ui| {
                    ui.checkbox(&mut self.auto_scroll, "Auto-scroll");
                    ui.add(
                        TextEdit::singleline(&mut self.console_filter)
                            .hint_text("Filter log")
                            .desired_width(140.),
                    );
                    if ui.button("Copy log").clicked() {
                        ui.ctx().copy_text(self.logs.join("\n"))
                    }
                    if ui.button("Export").clicked() {
                        if let Some(p) = rfd::FileDialog::new()
                            .set_file_name("lenlu.log")
                            .save_file()
                        {
                            if let Err(e) = fs::write(p, self.logs.join("\n")) {
                                self.log(e.to_string())
                            }
                        }
                    }
                    if ui.button("Clear").clicked() {
                        self.logs.clear();
                        self.toast.clear();
                        self.unread = 0;
                    }
                });
                ScrollArea::vertical()
                    .id_salt("logs")
                    .max_height(340.)
                    .stick_to_bottom(self.auto_scroll)
                    .show(ui, |ui| {
                        for l in &self.logs {
                            if l.to_lowercase()
                                .contains(&self.console_filter.to_lowercase())
                            {
                                ui.label(label(l));
                            }
                        }
                    });
            }
            5 => {
                title(ui, "Media library");
                self.library(ui, false)
            }
            6 => {
                title(ui, "Download history");
                self.tasks(ui, true)
            }
            7 => {
                title(ui, "Statistics");
                panel().show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.label(label("LOCAL ACTIVITY   /   RETAINED HISTORY"));
                    let count = self.jobs.len();
                    for state in [
                        Phase::Saved,
                        Phase::Failed,
                        Phase::Cancelled,
                        Phase::Running,
                        Phase::Waiting,
                    ] {
                        let n = self.jobs.iter().filter(|j| j.phase == state).count();
                        ui.label(format!("{state:?}     {n}"));
                        ui.add(
                            ProgressBar::new(n as f32 / count.max(1) as f32)
                                .fill(accent)
                                .desired_width(ui.available_width()),
                        );
                    }
                    ui.label(format!(
                        "Verified output   {}",
                        bytes(self.jobs.iter().map(|j| j.size).sum())
                    ));
                    ui.label(format!(
                        "Current library   {}",
                        bytes(self.files.iter().filter_map(|f| f["size"].as_u64()).sum())
                    ));
                });
            }
            8 => {
                title(ui, "Media converter");
                panel().show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.label(label("LOCAL FILE   /   ORIGINAL PRESERVED").color(accent));
                    if ui.button("Select media").clicked() {
                        if let Some(p) = rfd::FileDialog::new().pick_file() {
                            self.convert = p.to_string_lossy().into()
                        }
                    }
                    ui.label(if self.convert.is_empty() {
                        "Choose a local file to convert."
                    } else {
                        &self.convert
                    });
                    ui.horizontal_wrapped(|ui| {
                        for c in [
                            "mp3", "aac", "m4a", "flac", "wav", "opus", "ogg", "mp4", "mov", "mkv",
                            "webm", "jpg",
                        ] {
                            ui.selectable_value(
                                &mut self.codec,
                                c.into(),
                                if c == "jpg" { "First frame" } else { c },
                            );
                        }
                    });
                    ui.label(label(format!("OUTPUT   /   {}", self.dir.display())));
                    ui.add_enabled_ui(!self.convert.is_empty(), |ui| {
                        if button(ui, "Convert", accent) {
                            self.enqueue(self.convert.clone(), self.codec.clone(), true)
                        }
                    });
                });
            }
            _ => self.settings(ui),
        }
    }
}
fn rename(dir: &Path, old: &str, new: &str) -> Result<()> {
    let from = host::media_file(dir, old)?;
    if Path::new(new).file_name() != Some(new.as_ref())
        || !host::valid(new)
        || new.contains(['/', ':', '\\'])
        || Path::new(new).extension() != from.extension()
    {
        return Err("Use a file name with the original extension.".into());
    }
    let target = dir.join(new);
    fs::hard_link(&from, &target)?;
    fs::remove_file(from)?;
    Ok(())
}
impl eframe::App for App {
    fn update(&mut self, ctx: &Context, _frame: &mut eframe::Frame) {
        self.events();
        let time = Instant::now();
        let accent = self.accent();
        if self.account.next.is_some_and(|v| v <= time) && !self.account.working {
            self.auth(Action::Check)
        }
        if self.next_update <= time && !self.checking && self.update.is_none() {
            self.checking = true;
            self.next_update = time + Duration::from_secs(21600);
            self.spawn(|| Event::Update(update::check()));
        }
        ctx.request_repaint_after(Duration::from_secs(1));
        if !self.account.valid.is_some_and(|until| until > time) {
            self.player = None;
            for j in &mut self.jobs {
                if j.phase == Phase::Running {
                    j.phase = Phase::Pausing;
                    j.stop.store(true, Ordering::Relaxed)
                }
            }
            CentralPanel::default().show(ctx, |ui| {
                ScrollArea::vertical().show(ui, |ui| {
                    ui.add_space(24.);
                    ui.horizontal_top(|ui| {
                        ui.add_space(((ui.available_width() - 590.) / 2.).max(0.));
                        ui.vertical(|ui| {
                            ui.set_width(570.);
                            self.brand(ui);
                            ui.add_space(8.);
                            if self.account.working && self.account.summary.is_empty() {
                                ui.spinner();
                                ui.label("Checking license…");
                            } else {
                                self.account(ui);
                            }
                            ui.add_space(4.);
                            self.footer(ui);
                        });
                    });
                });
            });
            return;
        }
        self.schedule();
        if ctx.input(|i| i.modifiers.command && i.modifiers.shift && i.key_pressed(Key::L)) {
            self.tab = 9
        }
        if let Some(file) = ctx.input(|i| i.raw.dropped_files.first().and_then(|f| f.path.clone()))
        {
            self.convert = file.to_string_lossy().into();
            self.tab = 8;
        }
        let running = self.jobs.iter().filter(|j| j.phase.active()).count();
        TopBottomPanel::bottom("status").show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.colored_label(GOOD, format!("●   {running} ACTIVE"));
                ui.separator();
                ui.add(Label::new(label(&self.toast)).truncate());
            });
        });
        SidePanel::left("rail")
            .exact_width(178.)
            .resizable(false)
            .frame(
                eg::Frame::new()
                    .fill(Color32::from_rgb(20, 19, 31))
                    .inner_margin(14),
            )
            .show(ctx, |ui| {
                self.brand(ui);
                ui.add_space(12.);
                ScrollArea::vertical().show(ui, |ui| {
                    for (n, name) in NAV.iter().enumerate() {
                        if n == 0 || n == 5 {
                            ui.label(label(if n == 0 { "WORKSPACE" } else { "MEDIA" }));
                        }
                        let selected = n == self.tab;
                        let text = RichText::new(format!("{:02}   {name}", n + 1))
                            .size(14.)
                            .color(if selected { accent } else { MUTED });
                        if ui
                            .add_sized(
                                [ui.available_width(), 37.],
                                Button::new(text).fill(if selected {
                                    accent.gamma_multiply(0.17)
                                } else {
                                    Color32::TRANSPARENT
                                }),
                            )
                            .clicked()
                        {
                            self.tab = n;
                            if n == 5 {
                                self.refresh()
                            }
                        }
                    }
                    ui.separator();
                    if ui.button(format!("Alerts  ·  {}", self.unread)).clicked() {
                        self.show_log = !self.show_log;
                        self.unread = 0;
                    }
                    ui.image((self.groups.id(), vec2(20., 23.)));
                    ui.label(label("LENLU GROUPS"));
                });
            });
        CentralPanel::default()
            .frame(
                eg::Frame::new()
                    .fill(rgb(THEMES[self.theme].2))
                    .inner_margin(24),
            )
            .show(ctx, |ui| {
                if let Some(t) = &self.wall {
                    ui.painter().image(
                        t.id(),
                        ui.max_rect(),
                        Rect::from_min_max(Pos2::ZERO, pos2(1., 1.)),
                        Color32::from_white_alpha(55),
                    );
                }
                ScrollArea::vertical()
                    .id_salt(self.tab)
                    .auto_shrink([false, false])
                    .show(ui, |ui| {
                        self.main_view(ui);
                    });
            });
        if self.player.as_mut().is_some_and(|p| !p.show(ctx)) {
            self.player = None;
        }
        if self.show_log {
            Window::new("Notifications").show(ctx, |ui| {
                if self.logs.is_empty() {
                    ui.label("No notifications.");
                }
                ScrollArea::vertical().max_height(330.).show(ui, |ui| {
                    for log in self.logs.iter().rev() {
                        ui.label(log);
                    }
                });
                if ui.button("Close").clicked() {
                    self.show_log = false
                }
            });
        }
        if let Some(name) = self.delete.clone() {
            Window::new("Move file to Trash?")
                .collapsible(false)
                .show(ctx, |ui| {
                    ui.label(&name);
                    if ui.button("Move to Trash").clicked() {
                        match host::media_file(&self.dir, &name).and_then(|p| {
                            trash::delete(p)?;
                            Ok(())
                        }) {
                            Ok(()) => self.log("Moved to Trash"),
                            Err(e) => self.log(e.to_string()),
                        }
                        self.refresh();
                        self.delete = None;
                    }
                    if ui.button("Cancel").clicked() {
                        self.delete = None
                    }
                });
        }
        if self.install {
            self.install = false;
            if let Some(u) = self.update.as_ref() {
                match u.install() {
                    Ok(()) => ctx.send_viewport_cmd(ViewportCommand::Close),
                    Err(e) => self.log(e.to_string()),
                }
            }
        }
    }
}
impl Drop for App {
    fn drop(&mut self) {
        if let Some(f) = &self.fetching {
            f.store(true, Ordering::Relaxed)
        }
        for j in &self.jobs {
            j.stop.store(true, Ordering::Relaxed)
        }
        for h in self.workers.drain(..) {
            let _ = h.join();
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rename_stays_in_library_and_never_replaces() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().canonicalize().unwrap();
        fs::write(dir.join("a.mp4"), "a").unwrap();
        fs::write(dir.join("b.mp4"), "b").unwrap();
        for name in ["../x.mp4", "b.mp4", "z.cmd", "x.png"] {
            assert!(rename(&dir, "a.mp4", name).is_err())
        }
        rename(&dir, "a.mp4", "new.mp4").unwrap();
        assert_eq!(fs::read(dir.join("new.mp4")).unwrap(), b"a");
        assert_eq!(fs::read(dir.join("b.mp4")).unwrap(), b"b")
    }
}
fn rgb([r, g, b]: [u8; 3]) -> Color32 {
    Color32::from_rgb(r, g, b)
}
