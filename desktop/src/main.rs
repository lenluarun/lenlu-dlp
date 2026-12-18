#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
mod license;
mod media;
mod update;
use eframe::egui::{self, Color32, RichText};
use license::{Action, Status};
use std::{
    collections::VecDeque,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const VERSION: &str = env!("CARGO_PKG_VERSION");
const VIOLET: Color32 = Color32::from_rgb(170, 145, 255);
fn platform() -> &'static str {
    if cfg!(windows) {
        "win"
    } else if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "macarm"
        } else {
            "macintel"
        }
    } else {
        "linux"
    }
}
fn icon() -> egui::IconData {
    let image = image::load_from_memory(include_bytes!("../../mobile/web/logo.png"))
        .expect("app icon")
        .into_rgba8();
    egui::IconData {
        width: image.width(),
        height: image.height(),
        rgba: image.into_raw(),
    }
}
fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("--version") => {
            println!("LENLU DLP {VERSION}");
            return;
        }
        Some("--check-tools") => {
            media::verify().expect("Runtime verification");
            println!("All bundled tools verified");
            return;
        }
        _ => {}
    }
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("LENLU DLP")
            .with_inner_size([930., 700.])
            .with_min_inner_size([530., 515.])
            .with_icon(icon()),
        ..Default::default()
    };
    eframe::run_native(
        "LENLU DLP",
        options,
        Box::new(|cc| Ok(Box::new(App::new(&cc.egui_ctx)))),
    )
    .expect("Desktop startup");
}
enum Message {
    Auth(std::result::Result<Status, String>),
    Info(std::result::Result<serde_json::Value, String>),
    Done(std::result::Result<serde_json::Value, String>),
    Update(std::result::Result<Option<update::Update>, String>),
    Progress(String),
}
struct App {
    send: Sender<Message>,
    recv: Receiver<Message>,
    logo: egui::TextureHandle,
    active: bool,
    terms: bool,
    agree: bool,
    auth: bool,
    account: bool,
    email: String,
    user: String,
    code: String,
    key: String,
    challenge: Option<String>,
    recheck: Instant,
    deadline: Instant,
    license: String,
    url: String,
    title: String,
    source: String,
    formats: Vec<(String, String)>,
    chosen: usize,
    pending: VecDeque<(String, String)>,
    busy: bool,
    stop: Arc<AtomicBool>,
    folder: String,
    message: String,
    update: Option<update::Update>,
    next_update: Instant,
    update_status: String,
}
fn preset() -> Vec<(String, String)> {
    [
        ("best", "Best video + audio"),
        ("ba/b", "Best audio"),
        ("mp3", "MP3 audio"),
        ("flac", "FLAC audio"),
        ("wav", "WAV audio"),
        ("subs", "Video with subtitles"),
    ]
    .into_iter()
    .map(|(a, b)| (a.into(), b.into()))
    .collect()
}
fn open(path: &str) {
    let mut command = if cfg!(windows) {
        std::process::Command::new("explorer.exe")
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else {
        std::process::Command::new("xdg-open")
    };
    let _ = command.arg(path).spawn();
}
impl App {
    fn new(ctx: &egui::Context) -> Self {
        let mut theme = egui::Visuals::dark();
        theme.panel_fill = Color32::from_rgb(15, 16, 25);
        theme.extreme_bg_color = Color32::from_rgb(25, 26, 40);
        theme.hyperlink_color = VIOLET;
        theme.selection.bg_fill = Color32::from_rgb(103, 73, 210);
        ctx.set_visuals(theme);
        ctx.style_mut(|style| {
            style.spacing.item_spacing = egui::vec2(10., 12.);
            style.spacing.button_padding = egui::vec2(15., 9.);
            style.spacing.interact_size.y = 34.;
            for font in style.text_styles.values_mut() {
                font.size += 2.;
            }
        });
        let i = icon();
        let logo = ctx.load_texture(
            "DLP",
            egui::ColorImage::from_rgba_unmultiplied(
                [i.width as usize, i.height as usize],
                &i.rgba,
            ),
            Default::default(),
        );
        let (send, recv) = mpsc::channel();
        let folder = dirs::download_dir()
            .or_else(dirs::home_dir)
            .unwrap_or_else(|| PathBuf::from("."))
            .join("LENLU DLP");
        let mut app = Self {
            send,
            recv,
            logo,
            active: false,
            terms: false,
            agree: false,
            auth: false,
            account: false,
            email: String::new(),
            user: String::new(),
            code: String::new(),
            key: String::new(),
            challenge: None,
            recheck: Instant::now(),
            deadline: Instant::now(),
            license: String::new(),
            url: String::new(),
            source: String::new(),
            title: String::new(),
            formats: preset(),
            chosen: 0,
            pending: VecDeque::new(),
            busy: false,
            stop: Arc::new(false.into()),
            folder: folder.display().to_string(),
            message: String::new(),
            update: None,
            next_update: Instant::now(),
            update_status: String::new(),
        };
        app.authenticate(Action::Check);
        app
    }
    fn authenticate(&mut self, action: Action) {
        if self.auth {
            return;
        }
        self.auth = true;
        let tx = self.send.clone();
        thread::spawn(move || {
            let result = license::run(action).map_err(|e| format!("Could not verify license. {e}"));
            let _ = tx.send(Message::Auth(result));
        });
    }
    fn run(&mut self, url: String, format: Option<String>) {
        self.busy = true;
        self.stop = Arc::new(false.into());
        let stop = self.stop.clone();
        let dir = PathBuf::from(self.folder.trim());
        let tx = self.send.clone();
        self.message = if format.is_some() {
            "Preparing download…"
        } else {
            "Fetching media information…"
        }
        .into();
        thread::spawn(move || {
            let progress = tx.clone();
            let result = media::run(&url, format.as_deref(), &dir, stop, move |s| {
                let _ = progress.send(Message::Progress(s));
            })
            .map_err(|e| e.to_string());
            let _ = tx.send(if format.is_some() {
                Message::Done(result)
            } else {
                Message::Info(result)
            });
        });
    }
    fn lock(&mut self) {
        self.active = false;
        self.pending.clear();
        self.stop.store(true, Ordering::Relaxed);
    }
    fn poll(&mut self) {
        while let Ok(event) = self.recv.try_recv() {
            match event {
                Message::Auth(result) => {
                    self.auth = false;
                    match result {
                        Ok(Status::Terms) => self.terms = true,
                        Ok(Status::Login) => {
                            self.account = true;
                            self.terms = false;
                            self.message.clear()
                        }
                        Ok(Status::Code(id)) => {
                            self.challenge = Some(id);
                            self.message = "Enter the six-digit code from your email.".into()
                        }
                        Ok(Status::Active {
                            remaining,
                            expires,
                            offline,
                            grace,
                        }) => {
                            if !self.active || self.challenge.is_some() || !self.key.is_empty() {
                                self.account = false;
                                self.message.clear();
                            }
                            self.active = true;
                            self.terms = false;
                            self.code.clear();
                            self.key.clear();
                            self.challenge = None;
                            self.deadline =
                                Instant::now() + Duration::from_millis(remaining.min(24 * 3600000));
                            self.recheck = Instant::now() + Duration::from_secs(300);
                            let day =
                                time::OffsetDateTime::from_unix_timestamp((expires / 1000) as i64)
                                    .map(|d| d.date().to_string())
                                    .unwrap_or_default();
                            self.license = format!(
                                "{} · {} {} UTC{}",
                                if offline { "Offline" } else { "Verified" },
                                if grace {
                                    "Grace period, expired"
                                } else {
                                    "Expires"
                                },
                                day,
                                if remaining < 78 * 3600000 {
                                    " · Renew soon"
                                } else {
                                    ""
                                }
                            );
                        }
                        Err(e) => {
                            self.lock();
                            self.terms = false;
                            self.account = true;
                            self.message = e;
                        }
                    }
                }
                Message::Info(result) => {
                    self.busy = false;
                    match result {
                        Ok(v) => {
                            self.title = v["title"].as_str().unwrap_or_default().to_owned();
                            self.source = v["webpage_url"]
                                .as_str()
                                .unwrap_or(self.url.trim())
                                .to_owned();
                            self.formats = preset();
                            self.chosen = 0;
                            if let Some(list) = v["formats"].as_array() {
                                for f in list.iter().rev() {
                                    if let Some(id) = f["format_id"].as_str() {
                                        if f["ext"] == "mhtml" || f["has_drm"] == true {
                                            continue;
                                        }
                                        let detail = f["format"].as_str().unwrap_or(id);
                                        self.formats.push((
                                            id.to_owned(),
                                            format!(
                                                "{} · {}",
                                                f["ext"].as_str().unwrap_or("media"),
                                                detail
                                            ),
                                        ));
                                    }
                                }
                            }
                            self.message = format!(
                                "{} streams available",
                                self.formats.len() - preset().len()
                            );
                        }
                        Err(e) => self.message = e,
                    }
                }
                Message::Done(v) => {
                    self.busy = false;
                    self.message = match v {
                        Ok(p) => format!("Saved {}", p.as_str().unwrap_or_default()),
                        Err(e) => e,
                    };
                }
                Message::Progress(line) => self.message = line,
                Message::Update(result) => match result {
                    Ok(Some(u)) => {
                        self.update_status = format!("Version {} verified", u.version);
                        self.update = Some(u);
                    }
                    Ok(None) => self.update_status = "Up to date".into(),
                    Err(_) => self.update_status = "Update check unavailable".into(),
                },
            }
        }
        if self.active && Instant::now() >= self.deadline {
            self.lock();
            self.message = "License check required.".into();
            self.authenticate(Action::Check);
        }
        if self.active && Instant::now() >= self.recheck {
            self.authenticate(Action::Check);
        }
        if self.active && !self.busy {
            if let Some((url, f)) = self.pending.pop_front() {
                self.run(url, Some(f));
            }
        }
        if self.update.is_none() && Instant::now() >= self.next_update {
            self.next_update = Instant::now() + Duration::from_secs(21600);
            let tx = self.send.clone();
            thread::spawn(move || {
                let _ = tx.send(Message::Update(update::check().map_err(|e| e.to_string())));
            });
        }
    }
    fn account(&mut self, ui: &mut egui::Ui) {
        if self.terms {
            ui.heading("Lenlu Groups software terms");
            egui::ScrollArea::vertical()
                .max_height((ui.available_height() - 160.).max(100.))
                .show(ui, |ui| {
                    ui.label(license::TERMS);
                });
            ui.checkbox(&mut self.agree, "I agree to the software terms.");
            ui.horizontal(|ui| {
                if ui
                    .add_enabled(
                        self.agree && !self.auth,
                        egui::Button::new("Accept and continue"),
                    )
                    .clicked()
                {
                    self.authenticate(Action::Accept);
                }
                if ui
                    .button(if self.active { "Back" } else { "Decline" })
                    .clicked()
                {
                    if self.active {
                        self.terms = false
                    } else {
                        ui.ctx().send_viewport_cmd(egui::ViewportCommand::Close);
                    }
                }
            });
            return;
        }
        ui.heading("License and account");
        ui.label(
            "Sign in with OGD or paste a renewal key. Your first activation starts a 10-day term.",
        );
        if self.auth {
            ui.spinner();
            return;
        }
        if let Some(id) = self.challenge.clone() {
            ui.label("Email verification code");
            ui.text_edit_singleline(&mut self.code);
            if ui.button("Verify and activate").clicked() {
                self.authenticate(Action::Verify(id, self.code.clone()));
            }
            if ui.button("Start again").clicked() {
                self.challenge = None;
            }
        } else {
            ui.horizontal_wrapped(|ui| {
                ui.add(
                    egui::TextEdit::singleline(&mut self.user)
                        .hint_text("OGD username")
                        .desired_width(170.),
                );
                ui.add(
                    egui::TextEdit::singleline(&mut self.email)
                        .hint_text("Registered email")
                        .desired_width(235.),
                );
                if ui.button("Send sign-in code").clicked() {
                    self.authenticate(Action::Request(self.user.clone(), self.email.clone()));
                }
            });
            ui.horizontal_wrapped(|ui| {
                ui.add(
                    egui::TextEdit::singleline(&mut self.key)
                        .hint_text("OGD license key")
                        .password(true)
                        .desired_width(280.),
                );
                if ui.button("Verify and renew").clicked() {
                    self.authenticate(Action::Renew(self.key.clone()));
                }
            });
            ui.horizontal_wrapped(|ui| {
                if ui.button("Recheck license").clicked() {
                    self.authenticate(Action::Check);
                }
                if ui.button("Review terms").clicked() {
                    self.terms = true;
                }
                ui.hyperlink_to("OGD installer and registration", "https://ogd.lenlu.me/dlp");
            });
        }
    }
    fn downloader(&mut self, ui: &mut egui::Ui) {
        ui.heading("Download media");
        ui.label("Paste a media link or search phrase. Add one item per line for a batch.");
        if ui
            .add_enabled(
                !self.busy,
                egui::TextEdit::multiline(&mut self.url)
                    .desired_width(f32::INFINITY)
                    .desired_rows(2),
            )
            .changed()
        {
            self.title.clear();
            self.source.clear();
            self.formats = preset();
            self.chosen = 0;
        }
        ui.horizontal_wrapped(|ui| {
            if ui
                .add_enabled(
                    !self.busy && self.url.trim().lines().count() == 1,
                    egui::Button::new("Fetch info"),
                )
                .clicked()
            {
                self.run(self.url.clone(), None);
            }
            egui::ComboBox::from_id_salt("format")
                .width(225.)
                .selected_text(&self.formats[self.chosen].1)
                .show_ui(ui, |ui| {
                    for (i, (_, label)) in self.formats.iter().enumerate() {
                        ui.selectable_value(&mut self.chosen, i, label);
                    }
                });
            if ui
                .add_enabled(
                    !self.url.trim().is_empty(),
                    egui::Button::new(RichText::new("Download").strong())
                        .fill(Color32::from_rgb(107, 66, 225)),
                )
                .clicked()
            {
                let src = if self.source.is_empty() {
                    &self.url
                } else {
                    &self.source
                };
                for url in src.lines().map(str::trim).filter(|s| !s.is_empty()) {
                    self.pending
                        .push_back((url.into(), self.formats[self.chosen].0.clone()));
                }
            }
            if self.busy {
                ui.spinner();
                if ui.button("Cancel").clicked() {
                    self.stop.store(true, Ordering::Relaxed);
                    self.pending.clear();
                }
                ui.label(format!("{} waiting", self.pending.len()));
            }
        });
        if !self.title.is_empty() {
            ui.label(RichText::new(&self.title).strong().color(VIOLET));
        }
        ui.separator();
        ui.horizontal_wrapped(|ui| {
            ui.label("Save to");
            ui.add(egui::TextEdit::singleline(&mut self.folder).desired_width(310.));
            if ui.button("Open folder").clicked() {
                let _ = std::fs::create_dir_all(self.folder.trim());
                open(self.folder.trim());
            }
        });
        ui.small("Use only for copyright-free material where the source permits downloading.");
    }
}
impl eframe::App for App {
    fn update(&mut self, ctx: &egui::Context, _: &mut eframe::Frame) {
        self.poll();
        ctx.request_repaint_after(Duration::from_millis(if self.busy || self.auth {
            120
        } else {
            1000
        }));
        egui::CentralPanel::default().show(ctx, |ui| {
            ui.add_space(12.);
            ui.horizontal_wrapped(|ui| {
                ui.image((self.logo.id(), egui::vec2(48., 48.)));
                ui.label(RichText::new("LENLU DLP").strong().size(25.));
                ui.label(RichText::new(VERSION).color(VIOLET));
                if self.active {
                    ui.label(&self.license);
                    if ui
                        .button(if self.account {
                            "Downloader"
                        } else {
                            "License"
                        })
                        .clicked()
                    {
                        self.account = !self.account;
                        self.terms = false;
                    }
                }
            });
            ui.separator();
            if self.active && !self.account && !self.terms {
                self.downloader(ui);
            } else {
                self.account(ui);
            }
            if !self.message.is_empty() {
                ui.label(RichText::new(&self.message).color(VIOLET));
            }
            ui.separator();
            ui.horizontal_wrapped(|ui| {
                ui.label("Developed by Arunesh · Lenlu Groups");
                ui.hyperlink_to("@lenlugroups", "https://instagram.com/lenlugroups");
                ui.small(&self.update_status);
                if let Some(update) = &self.update {
                    if ui
                        .add_enabled(!self.busy, egui::Button::new("Install and restart"))
                        .clicked()
                    {
                        match update.install() {
                            Ok(()) => ctx.send_viewport_cmd(egui::ViewportCommand::Close),
                            Err(e) => self.message = e.to_string(),
                        }
                    }
                }
            });
        });
    }
}
impl Drop for App {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}
