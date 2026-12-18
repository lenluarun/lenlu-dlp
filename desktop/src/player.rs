// Native playback. Keep at most three decoded frames and a small PCM queue.
// Never read a pipe, wait for a frame, or perform I/O in the audio callback.
use crate::{media, Result};
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    FromSample, SizedSample,
};
use eframe::egui::{self as eg, Context, TextureHandle};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Child, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
        mpsc::{self, Receiver},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

const FPS: f64 = 24.;
#[derive(Debug)]
struct Info {
    duration: f64,
    size: Option<[usize; 2]>,
    audio: Vec<String>,
}
fn inspect(file: &Path) -> Result<Info> {
    if !file.symlink_metadata()?.is_file() {
        return Err("Choose a regular file.".into());
    }
    let out=media::command(&media::tool("ffprobe")?)
        .args(["-v","error","-protocol_whitelist","file,pipe","-of","json","-show_entries","format=duration:stream=codec_type,codec_name,width,height:stream_tags=language:stream_disposition=attached_pic","-i"]).arg(file).output()?;
    if !out.status.success() {
        return Err("Cannot read media.".into());
    }
    let doc: serde_json::Value = serde_json::from_slice(&out.stdout)?;
    let duration = doc["format"]["duration"]
        .as_str()
        .unwrap_or_default()
        .parse::<f64>()?;
    if !duration.is_finite() || duration <= 0. {
        return Err("No playback duration.".into());
    }
    let mut info = Info {
        duration,
        size: None,
        audio: vec![],
    };
    for s in doc["streams"].as_array().ok_or("Missing streams.")? {
        if s["codec_type"] == "audio" {
            info.audio.push(format!(
                "{} · {}",
                s["tags"]["language"].as_str().unwrap_or("Audio"),
                s["codec_name"].as_str().unwrap_or("PCM")
            ));
        } else if s["codec_type"] == "video"
            && info.size.is_none()
            && s["disposition"]["attached_pic"] != 1
        {
            let w = s["width"].as_f64().unwrap_or_default();
            let h = s["height"].as_f64().unwrap_or_default();
            if w > 0. && h > 0. {
                let scale = (1280. / w).min(720. / h).min(1.);
                info.size = Some([
                    (w * scale).round().max(1.) as usize,
                    (h * scale).round().max(1.) as usize,
                ]);
            }
        }
    }
    if info.audio.is_empty() && info.size.is_none() {
        return Err("No playable stream.".into());
    }
    Ok(info)
}
struct Pipe(Child);
impl Drop for Pipe {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn decode(
    file: &Path,
    offset: f64,
    opts: &[&str],
    len: usize,
    depth: usize,
) -> Result<(Pipe, Receiver<Vec<u8>>)> {
    let mut child = media::command(&media::tool("ffmpeg")?)
        .args([
            "-v",
            "error",
            "-nostdin",
            "-protocol_whitelist",
            "file,pipe",
            "-ss",
            &offset.to_string(),
            "-threads",
            "2",
            "-i",
        ])
        .arg(file)
        .args(opts)
        .arg("pipe:1")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut reader = child.stdout.take().ok_or("Cannot open media stream.")?;
    let (tx, rx) = mpsc::sync_channel(depth);
    thread::spawn(move || loop {
        let mut data = vec![0u8; len];
        let mut n = 0;
        while n < len {
            match reader.read(&mut data[n..]) {
                Ok(0) | Err(_) => break,
                Ok(amount) => n += amount,
            }
        }
        if n == 0 {
            break;
        }
        data.truncate(n);
        if tx.send(data).is_err() || n < len {
            break;
        }
    });
    Ok((Pipe(child), rx))
}
fn video(file: &Path, offset: f64, [w, h]: [usize; 2]) -> Result<(Pipe, Receiver<Vec<u8>>)> {
    decode(
        file,
        offset,
        &[
            "-an",
            "-map",
            "0:V:0",
            "-vf",
            &format!("fps={FPS},scale={w}:{h}:flags=fast_bilinear"),
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
        ],
        w * h * 3,
        3,
    )
}
fn audio(
    file: &Path,
    offset: f64,
    track: usize,
    speed: f64,
    config: &cpal::StreamConfig,
) -> Result<(Pipe, Receiver<Vec<u8>>)> {
    decode(
        file,
        offset,
        &[
            "-vn",
            "-map",
            &format!("0:a:{track}"),
            "-af",
            &format!("atempo={speed}"),
            "-ac",
            &config.channels.to_string(),
            "-ar",
            &config.sample_rate.0.to_string(),
            "-f",
            "f32le",
        ],
        4096,
        10,
    )
}
#[derive(Default, Clone)]
struct Sound {
    gain: Arc<AtomicU32>,
    play: Arc<AtomicBool>,
    broken: Arc<AtomicBool>,
    heard: Arc<AtomicBool>,
}
impl Sound {
    fn stream<T: SizedSample + FromSample<f32>>(
        &self,
        device: &cpal::Device,
        config: &cpal::StreamConfig,
        rx: Receiver<Vec<u8>>,
    ) -> Result<cpal::Stream> {
        let flags = self.clone();
        let err = self.broken.clone();
        let mut data = Vec::new();
        let mut at = 0;
        Ok(device.build_output_stream(
            config,
            move |buf: &mut [T], _| {
                let gain = f32::from_bits(flags.gain.load(Relaxed));
                buf.fill(T::EQUILIBRIUM);
                if !flags.play.load(Relaxed) {
                    return;
                }
                for dst in buf {
                    if at + 4 > data.len() {
                        let Ok(block) = rx.try_recv() else { break };
                        data = block;
                        at = 0;
                        if data.len() < 4 {
                            break;
                        }
                        flags.heard.store(true, Relaxed)
                    }
                    *dst = T::from_sample(
                        f32::from_le_bytes(data[at..at + 4].try_into().unwrap()) * gain,
                    );
                    at += 4;
                }
            },
            move |_| err.store(true, Relaxed),
            None,
        )?)
    }
    fn start(
        &self,
        file: &Path,
        offset: f64,
        track: usize,
        speed: f64,
    ) -> Result<(cpal::Stream, Pipe)> {
        let device = cpal::default_host()
            .default_output_device()
            .ok_or("No audio output.")?;
        let default = device.default_output_config()?;
        let config = default.config();
        let (pipe, rx) = audio(file, offset, track, speed, &config)?;
        let stream = match default.sample_format() {
            cpal::SampleFormat::F32 => self.stream::<f32>(&device, &config, rx)?,
            cpal::SampleFormat::I16 => self.stream::<i16>(&device, &config, rx)?,
            cpal::SampleFormat::U16 => self.stream::<u16>(&device, &config, rx)?,
            _ => return Err("Unsupported output device.".into()),
        };
        stream.play()?;
        Ok((stream, pipe))
    }
}
fn time(n: f64) -> String {
    let n = n as u64;
    format!("{:02}:{:02}:{:02}", n / 3600, n / 60 % 60, n % 60)
}
pub struct Player {
    path: PathBuf,
    probe: Receiver<Result<Info>>,
    info: Option<Info>,
    picture: Option<(Pipe, Receiver<Vec<u8>>)>,
    sound: Sound,
    output: Option<(cpal::Stream, Pipe)>,
    texture: Option<TextureHandle>,
    frame: u64,
    base: f64,
    pos: f64,
    clock: Instant,
    gain: f32,
    speed: f64,
    track: usize,
    playing: bool,
    ready: bool,
    repeat: bool,
    zoom: bool,
    error: String,
    seek: Option<f64>,
}
impl Player {
    pub fn new(path: PathBuf, ctx: Context) -> Self {
        let (tx, rx) = mpsc::channel();
        let file = path.clone();
        thread::spawn(move || {
            let _ = tx.send(inspect(&file));
            ctx.request_repaint()
        });
        Self {
            path,
            probe: rx,
            info: None,
            picture: None,
            sound: Sound::default(),
            output: None,
            texture: None,
            frame: 0,
            base: 0.,
            pos: 0.,
            clock: Instant::now(),
            gain: 0.8,
            speed: 1.,
            track: 0,
            playing: true,
            ready: false,
            repeat: false,
            zoom: false,
            error: String::new(),
            seek: None,
        }
    }
    fn start(&mut self, target: f64) {
        self.output = None;
        self.picture = None;
        self.sound = Sound::default();
        self.error.clear();
        self.ready = false;
        self.frame = 0;
        let Some(info) = &self.info else { return };
        self.pos = target.clamp(0., (info.duration - 0.05).max(0.));
        self.base = self.pos;
        self.sound.gain.store(self.gain.to_bits(), Relaxed);
        if let Some(size) = info.size {
            match video(&self.path, self.pos, size) {
                Ok(pipe) => self.picture = Some(pipe),
                Err(_) => self.error = "Video decoder unavailable.".into(),
            }
        }
        if !info.audio.is_empty() {
            match self
                .sound
                .start(&self.path, self.pos, self.track, self.speed)
            {
                Ok(stream) => self.output = Some(stream),
                Err(_) => self.error = "Audio output unavailable. Check your device.".into(),
            }
        }
        self.clock = Instant::now();
        if self.output.is_none() && self.picture.is_none() {
            self.playing = false
        }
    }
    fn tick(&mut self, ctx: &Context) {
        if let Ok(r) = self.probe.try_recv() {
            match r {
                Ok(i) => {
                    self.info = Some(i);
                    self.start(0.)
                }
                Err(_) => {
                    self.error = "Cannot play this file. Try opening it with another app.".into();
                    self.playing = false;
                }
            }
        }
        let Some(info) = &self.info else { return };
        let now = Instant::now();
        if self.playing && self.ready {
            self.pos += (now - self.clock).as_secs_f64() * self.speed;
        }
        self.clock = now;
        if self.sound.broken.load(Relaxed) {
            self.error = "Audio device disconnected.".into();
            self.output = None
        }
        if let (Some((_, frames)), Some([w, h])) = (&self.picture, info.size) {
            let mut latest = None;
            for _ in 0..4 {
                if self.frame as f64 > (self.pos - self.base) * FPS {
                    break;
                }
                match frames.try_recv() {
                    Ok(data) if data.len() == w * h * 3 => {
                        latest = Some(data);
                        self.frame += 1
                    }
                    Err(mpsc::TryRecvError::Empty) => break,
                    _ => {
                        if self.frame == 0 {
                            self.error = "Unable to decode video.".into();
                            self.picture = None;
                        }
                        break;
                    }
                }
            }
            if let Some(data) = latest {
                let img = eg::ColorImage::from_rgb([w, h], &data);
                if let Some(t) = &mut self.texture {
                    t.set(img, eg::TextureOptions::LINEAR)
                } else {
                    self.texture =
                        Some(ctx.load_texture("playback", img, eg::TextureOptions::LINEAR))
                }
                self.ready = true;
            }
        }
        self.sound.play.store(
            self.playing && (self.picture.is_none() || self.ready),
            Relaxed,
        );
        if self.picture.is_none() {
            self.ready = self.sound.heard.load(Relaxed);
            if self.output.is_none() {
                self.playing = false
            } else if !self.ready
                && self
                    .output
                    .as_mut()
                    .unwrap()
                    .1
                     .0
                    .try_wait()
                    .ok()
                    .flatten()
                    .is_some_and(|s| !s.success())
            {
                self.error = "Unable to decode audio.".into();
                self.playing = false
            }
        }
        if self.pos >= info.duration {
            if self.repeat {
                self.start(0.)
            } else {
                self.pos = info.duration;
                self.playing = false;
                self.output = None;
                self.picture = None;
            }
        }
        if self.playing {
            ctx.request_repaint_after(Duration::from_millis(if self.picture.is_some() {
                16
            } else {
                160
            }))
        }
    }
    pub fn show(&mut self, ctx: &Context) -> bool {
        self.tick(ctx);
        let mut keep = true;
        eg::Window::new("LENLU DLP   /   PLAYER")
            .id(eg::Id::new("player"))
            .collapsible(false)
            .default_width(640.)
            .resizable(true)
            .open(&mut keep)
            .show(ctx, |ui| {
                ui.add(
                    eg::Label::new(
                        self.path
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .as_ref(),
                    )
                    .truncate(),
                );
                if !self.error.is_empty() {
                    ui.colored_label(eg::Color32::LIGHT_RED, &self.error);
                }
                let Some(info) = &self.info else {
                    if self.error.is_empty() {
                        ui.spinner();
                    }
                    return;
                };
                let duration = info.duration;
                let mut jump = None;
                if let Some(t) = &self.texture {
                    let max = eg::vec2(ui.available_width(), ctx.screen_rect().height() * 0.57);
                    let bounds = t.size_vec2();
                    let scaled = max / bounds;
                    let factor = if self.zoom {
                        scaled.max_elem()
                    } else {
                        scaled.min_elem()
                    };
                    let (rect, interact) = ui.allocate_exact_size(
                        if self.zoom { max } else { bounds * factor },
                        eg::Sense::click(),
                    );
                    ui.painter()
                        .with_clip_rect(rect.intersect(ui.clip_rect()))
                        .image(
                            t.id(),
                            eg::Rect::from_center_size(rect.center(), bounds * factor),
                            eg::Rect::from_min_max(eg::Pos2::ZERO, eg::pos2(1., 1.)),
                            eg::Color32::WHITE,
                        );
                    if interact.double_clicked() {
                        jump = Some(
                            self.pos
                                + if interact
                                    .interact_pointer_pos()
                                    .is_some_and(|p| p.x > rect.center().x)
                                {
                                    10.
                                } else {
                                    -10.
                                },
                        )
                    }
                }
                ui.horizontal(|ui| {
                    let mut at = self.seek.unwrap_or(self.pos);
                    ui.label(eg::RichText::new(time(at)).monospace());
                    ui.spacing_mut().slider_width = (ui.available_width() - 92.).max(80.);
                    let bar = ui.add(eg::Slider::new(&mut at, 0.0..=duration).show_value(false));
                    if bar.dragged() {
                        self.seek = Some(at)
                    } else if bar.drag_stopped() || bar.changed() {
                        jump = Some(at);
                        self.seek = None
                    }
                    ui.label(eg::RichText::new(time(duration)).monospace());
                });
                ui.horizontal_wrapped(|ui| {
                    if ui
                        .button(if self.playing { "Pause" } else { "Play" })
                        .clicked()
                    {
                        self.playing = !self.playing;
                        if self.pos >= duration {
                            jump = Some(0.)
                        }
                    }
                    if ui.button("−10 s").clicked() {
                        jump = Some(self.pos - 10.)
                    }
                    if ui.button("+10 s").clicked() {
                        jump = Some(self.pos + 10.)
                    }
                    ui.add(
                        eg::Slider::new(&mut self.gain, 0.0..=1.)
                            .text("Volume")
                            .show_value(false),
                    );
                    self.sound.gain.store(self.gain.to_bits(), Relaxed);
                    eg::ComboBox::from_id_salt("speed")
                        .width(72.)
                        .selected_text(format!("{}×", self.speed))
                        .show_ui(ui, |ui| {
                            for s in [0.5, 0.75, 1., 1.25, 1.5, 2.] {
                                if ui
                                    .selectable_value(&mut self.speed, s, format!("{s}×"))
                                    .changed()
                                {
                                    jump = Some(self.pos)
                                }
                            }
                        });
                    ui.checkbox(&mut self.repeat, "Repeat");
                    if info.size.is_some() {
                        ui.checkbox(&mut self.zoom, "Fill");
                    }
                    if info.audio.len() > 1 {
                        eg::ComboBox::from_id_salt("track")
                            .selected_text(&info.audio[self.track])
                            .show_ui(ui, |ui| {
                                for (i, name) in info.audio.iter().enumerate() {
                                    if ui.selectable_value(&mut self.track, i, name).changed() {
                                        jump = Some(self.pos)
                                    }
                                }
                            });
                    }
                });
                if let Some(pos) = jump {
                    self.start(pos)
                }
            });
        keep
    }
}
#[cfg(test)]
pub fn verify_decoding(file: &Path) {
    let info = inspect(file).unwrap();
    assert_eq!(info.size, Some([320, 180]));
    assert_eq!(info.audio.len(), 1);
    let (_v, frames) = video(file, 0.5, info.size.unwrap()).unwrap();
    let (_a, samples) = audio(
        file,
        0.5,
        0,
        1.25,
        &cpal::StreamConfig {
            channels: 2,
            sample_rate: cpal::SampleRate(48000),
            buffer_size: cpal::BufferSize::Default,
        },
    )
    .unwrap();
    let frame = frames.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(frame.len(), 320 * 180 * 3);
    assert!(frame[2] > 200 && frame[0] < 10);
    assert!(samples
        .recv_timeout(Duration::from_secs(5))
        .unwrap()
        .iter()
        .any(|b| *b != 0));
}
