// The original media terminal, laid out and painted entirely by egui.
use super::*;
mod pages;
pub(super) use pages::heading;
const PAPER: &[u8] = include_bytes!(
    "../../../public/assets/aistudio/Untitled_-_December_01__2026_at_19.17.50__3__f4fab637.png"
);
const TABS: [(usize, &str); 8] = [
    (0, "Download"),
    (1, "Format Matrix"),
    (4, "Console"),
    (5, "Library"),
    (2, "Batch"),
    (3, "Queue"),
    (7, "Stats"),
    (9, "Settings"),
];
const MODS: [(usize, &str, &str); 5] = [
    (2, "Batch Download", "Many URLs at once"),
    (3, "Download Queue", "Run items in order"),
    (1, "Format Matrix", "Inspect every stream"),
    (4, "Process Console", "Live stdout stream"),
    (5, "Local Library", "Play & manage files"),
];
const TIPS:[(&str,&str);4]=[
    ("Editor's Pick","Paste any media link or search keywords, fetch the stream info, pick a format and download straight to your disk."),
    ("Pro Tip","Use the Format Matrix to inspect every video and audio stream, codec, bitrate and size before you download."),
    ("Batch Mode","Have a list of links? Drop them into Batch Download and let LENLU DLP process them in your queue."),
    ("Shortcut","Press Alt+F to fetch, Alt+D to download, or the backtick key to open the command console."),
];
const WHITE: Color32 = Color32::from_rgb(245, 245, 252);
const SUB: Color32 = Color32::from_rgb(200, 199, 211);
const BORDER: Color32 = Color32::from_rgba_premultiplied(37, 37, 37, 37);
// The original CSS uses white with sRGB opacity. egui's white_alpha
// helper blends in linear space, which would brighten the glass panels.
fn frost(a: u8) -> Color32 {
    Color32::from_rgba_premultiplied(a, a, a, a)
}
const GLASS: Color32 = Color32::from_black_alpha(45);
pub(super) const FOOTER_HEIGHT: f32 = 26.;
fn footer_logo(screen: Rect, aspect: f32) -> Rect {
    let center = screen.center_bottom() - vec2(0., FOOTER_HEIGHT / 2.);
    Rect::from_center_size(center, vec2(48., 48. / aspect))
}

pub(super) struct Terminal {
    pub(super) count: usize,
    pub(super) failed: usize,
    opened: Instant,
    queued_url: String,
    skip_duplicates: bool,
    stream_kind: usize,
    pub(super) total: u64,
    pub(super) last_notice: Instant,
    paper: TextureHandle,
    compact: bool,
    current: usize,
    back: Vec<usize>,
    next: Vec<usize>,
    tip: usize,
    command: String,
    drawer: bool,
    focus: bool,
    large_thumb: bool,
}
impl Terminal {
    pub(super) fn new(ctx: &Context) -> Self {
        // Precompute a small copy of the original wallpaper once, never per frame.
        let image = image::load_from_memory(PAPER)
            .expect("bundled terminal wallpaper")
            .resize_exact(448, 252, image::imageops::FilterType::Triangle)
            .blur(5.7)
            .to_rgba8();
        let paper = ctx.load_texture(
            "terminal backdrop",
            ColorImage::from_rgba_unmultiplied([448, 252], image.as_raw()),
            TextureOptions::LINEAR,
        );
        Self {
            count: 0,
            failed: 0,
            opened: Instant::now(),
            queued_url: String::new(),
            skip_duplicates: false,
            stream_kind: 0,
            total: 0,
            last_notice: Instant::now(),
            paper,
            compact: false,
            current: 0,
            back: vec![],
            next: vec![],
            tip: 0,
            command: String::new(),
            drawer: false,
            focus: false,
            large_thumb: false,
        }
    }
    fn remember(&mut self, tab: usize) {
        if self.current != tab {
            self.back.push(self.current);
            if self.back.len() > 64 {
                self.back.remove(0);
            }
            self.current = tab;
            self.next.clear();
        }
    }
    fn move_to(&mut self, forward: bool) -> usize {
        let (from, to) = if forward {
            (&mut self.next, &mut self.back)
        } else {
            (&mut self.back, &mut self.next)
        };
        if let Some(n) = from.pop() {
            to.push(self.current);
            self.current = n;
        }
        self.current
    }
}
pub(super) fn bold(n: f32) -> FontId {
    FontId::new(n, FontFamily::Name("bold".into()))
}
fn regular(n: f32) -> FontId {
    FontId::proportional(n)
}
fn area(x: f32, y: f32, w: f32, h: f32) -> Rect {
    Rect::from_min_size(pos2(x, y), vec2(w, h))
}
fn center(pos: Pos2, d: f32) -> Rect {
    Rect::from_center_size(pos, vec2(d, d))
}
fn glass(p: &Painter, r: Rect, round: u8, fill: Color32) {
    p.rect(
        r,
        round,
        fill,
        Stroke::new(1_f32, BORDER),
        StrokeKind::Inside,
    );
}
fn pic(p: &Painter, tex: &TextureHandle, r: Rect) {
    p.image(
        tex.id(),
        r,
        Rect::from_min_max(Pos2::ZERO, pos2(1., 1.)),
        Color32::WHITE,
    );
}
fn text(p: &Painter, at: Pos2, s: &str, font: FontId, color: Color32) {
    p.text(at, Align2::LEFT_CENTER, s, font, color);
}
fn mid(p: &Painter, at: Pos2, s: &str, font: FontId, color: Color32) {
    p.text(at, Align2::CENTER_CENTER, s, font, color);
}
fn hot(ui: &Ui, r: Rect, id: impl std::hash::Hash) -> Response {
    ui.interact(r, ui.make_persistent_id(id), Sense::click())
        .on_hover_cursor(CursorIcon::PointingHand)
}
fn line(p: &Painter, pts: &[Pos2], col: Color32, stroke: f32) {
    p.add(Shape::line(pts.to_vec(), Stroke::new(stroke, col)));
}
fn glyph(p: &Painter, c: Pos2, id: &str, color: Color32) {
    let v = |x, y| c + vec2(x, y);
    let pen = Stroke::new(1.45_f32, color);
    let rect = |x, y, w, h| {
        p.rect_stroke(
            Rect::from_min_size(v(x, y), vec2(w, h)),
            2,
            pen,
            StrokeKind::Inside,
        );
    };
    match id {
        "Home" => line(
            p,
            &[
                v(-8., -1.),
                v(0., -8.),
                v(8., -1.),
                v(8., 8.),
                v(3., 8.),
                v(3., 2.),
                v(-3., 2.),
                v(-3., 8.),
                v(-8., 8.),
                v(-8., -1.),
            ],
            color,
            1.55,
        ),
        "Formats" => {
            for i in [-8., 1.] {
                for j in [-8., 1.] {
                    rect(i, j, 7., 7.)
                }
            }
        }
        "Batch" => {
            for j in [-5., 0., 5.] {
                p.circle_filled(v(-7., j), 1., color);
                p.line_segment([v(-4., j), v(8., j)], pen);
            }
        }
        "Library" => line(
            p,
            &[
                v(-8., -6.),
                v(-2., -6.),
                v(1., -4.),
                v(7., -4.),
                v(7., 6.),
                v(-8., 6.),
                v(-8., -6.),
            ],
            color,
            1.5,
        ),
        "Stats" => {
            for (i, h) in [6., 15., 10.].into_iter().enumerate() {
                let x = -6. + i as f32 * 6.;
                p.line_segment([v(x, 7.), v(x, 7. - h)], Stroke::new(3_f32, color));
            }
        }
        "Settings" => {
            p.circle_stroke(c, 6.3, pen);
            p.circle_stroke(c, 2.8, pen);
            for n in 0..8 {
                let dir = Vec2::angled(n as f32 * std::f32::consts::FRAC_PI_4);
                p.line_segment([c + dir * 6., c + dir * 9.], Stroke::new(2.8_f32, color));
            }
        }
        "Back" | "Next" => {
            let k = if id == "Next" { 1. } else { -1. };
            line(
                p,
                &[v(-2. * k, -4.), v(2. * k, 0.), v(-2. * k, 4.)],
                color,
                1.45,
            )
        }
        "Search" => {
            p.circle_stroke(v(-1., -1.), 4.5, pen);
            p.line_segment([v(2., 2.), v(6., 6.)], pen);
        }
        "Refresh" => {
            let pts = (0..21)
                .map(|n| c + Vec2::angled(n as f32 * 0.26) * 6.5)
                .collect::<Vec<_>>();
            line(p, &pts, color, 1.35);
            line(p, &[v(1., -4.), v(6., -4.), v(6., -9.)], color, 1.35)
        }
        "Workspace" => {
            rect(-7., -6., 14., 12.);
            p.line_segment([v(-2., -6.), v(-2., 6.)], pen);
        }
        "Bell" => {
            line(
                p,
                &[
                    v(-7., 4.),
                    v(-5., 1.),
                    v(-5., -3.),
                    v(-3., -6.),
                    v(0., -7.),
                    v(3., -6.),
                    v(5., -3.),
                    v(5., 1.),
                    v(7., 4.),
                    v(-7., 4.),
                ],
                color,
                1.25,
            );
            p.line_segment([v(-1., 7.), v(1., 7.)], pen);
        }
        "Play" => {
            p.add(Shape::convex_polygon(
                vec![v(-4., -6.), v(6., 0.), v(-4., 6.)],
                color,
                Stroke::NONE,
            ));
        }
        _ => {}
    }
}
fn round_button(ui: &Ui, r: Rect, name: &str, g: &str, fill: Color32) -> bool {
    let resp = hot(ui, r, name).on_hover_text(name);
    ui.painter().circle_filled(
        r.center(),
        r.width() / 2.,
        if resp.hovered() { frost(47) } else { fill },
    );
    glyph(ui.painter(), r.center(), g, SUB);
    resp.clicked()
}
fn capsule(ui: &Ui, r: Rect, s: &str, fill: Option<Color32>) -> bool {
    let resp = hot(ui, r, s);
    let edge = if fill.is_some() {
        Stroke::NONE
    } else {
        Stroke::new(1_f32, frost(105))
    };
    let p = ui.painter();
    p.rect(
        r,
        30,
        fill.unwrap_or(Color32::from_black_alpha(35)),
        edge,
        StrokeKind::Inside,
    );
    if resp.hovered() {
        p.rect_filled(r, 30, frost(26));
    }
    mid(p, r.center(), s, bold(12.5), WHITE);
    resp.clicked()
}
fn field(ui: &mut Ui, r: Rect, id: &str, value: &mut String, hint: &str) -> Response {
    let mut child = ui.new_child(
        UiBuilder::new()
            .id_salt(id)
            .max_rect(r)
            .layout(Layout::left_to_right(Align::Center)),
    );
    child.set_clip_rect(ui.clip_rect().intersect(r));
    child.add_sized(
        r.size(),
        TextEdit::singleline(value)
            .id_salt(id)
            .font(regular(14.))
            .vertical_align(Align::Center)
            .hint_text(RichText::new(hint).color(Color32::from_gray(172)))
            .frame(false)
            .margin(vec2(2., 0.)),
    )
}
impl App {
    pub(super) fn groups_footer(&self, ui: &Ui, screen: Rect) {
        let logo = footer_logo(screen, self.groups.aspect_ratio());
        pic(ui.painter(), &self.groups, logo);
        let target = Rect::from_center_size(logo.center(), vec2(64., FOOTER_HEIGHT));
        if hot(ui, target, "groups-footer")
            .on_hover_text("Developed by LENLU GROUPS")
            .clicked()
        {
            let _ = host::open("https://www.instagram.com/lenlugroups/");
        }
    }
    fn primary(&self) -> Color32 {
        if self.theme == 0 {
            rgb([106, 71, 245])
        } else {
            self.accent().gamma_multiply(0.78)
        }
    }
    fn jump(&mut self, n: usize) {
        self.tab = n;
        if n == 0 || n == 5 {
            self.refresh()
        }
    }
    fn refresh_tab(&mut self) {
        if matches!(self.tab, 0 | 1) && !self.url.trim().is_empty() {
            self.fetch(true)
        } else {
            self.refresh();
            self.log("Refreshing local files…")
        }
    }
    fn top_tools(&mut self, ui: &mut Ui, r: Rect) {
        let p = ui.painter().clone();
        let y = r.center().y;
        glass(&p, r, 24, Color32::from_black_alpha(28));
        for (i, g) in ["Workspace", "Back", "Next"].into_iter().enumerate() {
            if round_button(
                ui,
                center(pos2(r.left() + 24. + 38. * i as f32, y), 30.),
                if i == 0 && ui.max_rect().width() < 960. {
                    "Command console"
                } else {
                    g
                },
                g,
                if i == 0 {
                    Color32::TRANSPARENT
                } else {
                    frost(20)
                },
            ) {
                if i == 0 {
                    if ui.max_rect().width() >= 960. {
                        self.terminal.compact = !self.terminal.compact
                    } else {
                        self.terminal.drawer = !self.terminal.drawer;
                        self.terminal.focus = true;
                    }
                } else {
                    let target = self.terminal.move_to(i == 2);
                    self.jump(target)
                }
            }
        }
        if round_button(
            ui,
            center(pos2(r.right() - 24., y), 30.),
            "Refresh",
            "Refresh",
            Color32::TRANSPARENT,
        ) {
            self.refresh_tab()
        }
        let status = area(r.left() + 123., y - 15., r.width() - 170., 30.);
        p.rect_filled(status, 18, frost(16));
        let busy = self.jobs.iter().filter(|j| j.phase.active()).count();
        let msg = if self.fetching.is_some() {
            "Fetching media information…".to_string()
        } else if !self.toast.is_empty()
            && self.terminal.last_notice.elapsed() < Duration::from_secs(6)
        {
            self.toast.clone()
        } else if busy > 0 {
            format!("{busy} active   ·   Download Queue")
        } else {
            "LENLU DLP  ·  System Ready".into()
        };
        let status_p = p.with_clip_rect(status.shrink(4.));
        mid(
            &status_p,
            status.center(),
            &msg,
            FontId::monospace(11.),
            if busy > 0 { GOOD } else { WHITE },
        );
        if hot(ui, status, "activity").on_hover_text(&msg).clicked() {
            self.jump(4);
        }
    }
    fn header(&mut self, ui: &mut Ui, r: Rect) {
        let p = ui.painter().clone();
        let y = r.center().y;
        let mark = area(r.left() + 18., y - 19., 92., 38.);
        p.rect(
            mark,
            12,
            GLASS,
            Stroke::new(1_f32, self.accent().gamma_multiply(0.28)),
            StrokeKind::Inside,
        );
        pic(&p, &self.logo, center(pos2(mark.left() + 21., y), 27.));
        mid(
            &p,
            pos2(mark.left() + 61., y),
            "LENLU DLP",
            bold(8.6),
            WHITE,
        );
        if hot(ui, mark, "brand").on_hover_text("Download").clicked() {
            self.jump(0)
        }
        let mut left = mark.right() + 10.;
        if r.width() >= 944. {
            let width = (r.width() - 860.).clamp(132., 210.);
            let search = area(left, y - 19., width, 38.);
            glass(&p, search, 22, frost(19));
            glyph(&p, pos2(left + 20., y), "Search", MUTED);
            let edit = field(
                ui,
                area(left + 36., y - 17., width - 46., 34.),
                "quick-search",
                &mut self.url,
                if width < 194. {
                    "Search…"
                } else {
                    "Search or paste URL…"
                },
            );
            if edit.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
                self.jump(0);
                self.fetch(false)
            }
            left += width + 10.;
        }
        let bell = center(pos2(r.right() - 38., y), 38.);
        if round_button(ui, bell, "Notifications", "Bell", frost(20)) {
            self.show_log = !self.show_log;
            self.unread = 0;
        }
        if self.unread > 0 {
            p.circle_filled(bell.center() + vec2(6., -7.), 3.5, GOOD);
        }
        let tabrect = area(
            left,
            r.top() + 5.,
            bell.left() - left - 8.,
            r.height() - 10.,
        );
        // Fit every destination, including Settings, at the minimum window width.
        let font = regular(if tabrect.width() < 560. { 12.5 } else { 13.5 });
        let widths =
            TABS.map(|(_, name)| p.layout_no_wrap(name.into(), font.clone(), WHITE).size().x);
        let padding = ((tabrect.width() - widths.iter().sum::<f32>()) / TABS.len() as f32).min(30.);
        let mut x = tabrect.left();
        for ((tab, name), width) in TABS.into_iter().zip(widths) {
            let selected = self.tab == tab;
            let b = area(x, y - 17., width + padding - 2., 34.);
            x += width + padding;
            let resp = hot(ui, b, ("tab", tab));
            if selected || resp.hovered() {
                p.rect_filled(b, 20, if selected { self.primary() } else { frost(18) });
            }
            mid(
                &p,
                b.center(),
                name,
                font.clone(),
                if selected { WHITE } else { SUB },
            );
            if resp.clicked() {
                self.jump(tab)
            }
        }
        p.line_segment(
            [r.left_bottom(), r.right_bottom()],
            Stroke::new(1_f32, BORDER),
        );
    }
    fn rail(&mut self, ui: &mut Ui, r: Rect) {
        let p = ui.painter().clone();
        glass(&p, r, 30, GLASS);
        for (i, (tab, g)) in [
            (0, "Home"),
            (1, "Formats"),
            (2, "Batch"),
            (5, "Library"),
            (9, "Settings"),
        ]
        .into_iter()
        .enumerate()
        {
            let pos = pos2(r.center().x, r.top() + 32. + 48. * i as f32);
            let resp = hot(ui, center(pos, 42.), ("rail", tab)).on_hover_text(g);
            if self.tab == tab || resp.hovered() {
                p.circle_filled(
                    pos,
                    21.,
                    if self.tab == tab {
                        self.primary()
                    } else {
                        frost(22)
                    },
                );
            }
            glyph(&p, pos, g, if self.tab == tab { WHITE } else { SUB });
            if resp.clicked() {
                self.jump(tab)
            }
        }
    }
    fn sidebar(&mut self, ui: &mut Ui, r: Rect) {
        let mut side = ui.new_child(UiBuilder::new().id_salt("side").max_rect(r));
        side.set_clip_rect(r);
        ScrollArea::vertical()
            .id_salt("modules")
            .scroll_bar_visibility(scroll_area::ScrollBarVisibility::AlwaysHidden)
            .show(&mut side, |ui| {
                let (card, _) =
                    ui.allocate_exact_size(vec2(ui.available_width(), 369.), Sense::hover());
                let p = ui.painter().clone();
                let x = card.left() + 19.;
                let y = card.top();
                glass(&p, card, 22, GLASS);
                glyph(&p, pos2(x + 6., y + 24.), "Workspace", SUB);
                text(&p, pos2(x + 21., y + 24.), "Workspace", regular(12.), SUB);
                p.text(
                    pos2(card.right() - 18., y + 24.),
                    Align2::RIGHT_CENTER,
                    "Modules",
                    regular(10.),
                    MUTED,
                );
                for (i, (tab, name, desc)) in MODS.into_iter().enumerate() {
                    let row = area(x - 8., y + 46. + 62. * i as f32, card.width() - 22., 58.);
                    let resp = hot(ui, row, ("module", tab));
                    if resp.hovered() || self.tab == tab {
                        p.rect_filled(row, 12, frost(16));
                    }
                    let center_y = row.center().y;
                    let cover = area(x, center_y - 23., 34., 46.);
                    let shade = match i {
                        1 => [65, 20, 24],
                        2 => [20, 33, 60],
                        3 => [19, 19, 20],
                        _ => [63, 31, 15],
                    };
                    glass(&p, cover, 6, rgb(shade));
                    glyph(
                        &p,
                        cover.center(),
                        ["Workspace", "Batch", "Formats", "Play", "Library"][i],
                        if i >= 3 { rgb([250, 184, 81]) } else { WHITE },
                    );
                    text(&p, pos2(x + 45., center_y - 7.), name, bold(12.), WHITE);
                    text(&p, pos2(x + 45., center_y + 8.), desc, regular(10.), MUTED);
                    glyph(&p, pos2(card.right() - 25., center_y), "Next", MUTED);
                    if resp.clicked() {
                        self.jump(tab)
                    }
                }
                let (m, _) =
                    ui.allocate_exact_size(vec2(ui.available_width(), 188.), Sense::hover());
                glass(&p, m, 22, GLASS);
                let y = m.top();
                text(&p, pos2(x, y + 24.), "Session Metrics", regular(12.), SUB);
                p.text(
                    pos2(m.right() - 19., y + 24.),
                    Align2::RIGHT_CENTER,
                    "live",
                    regular(10.),
                    MUTED,
                );
                for (i, (name, count)) in [
                    ("Downloads", self.terminal.count.to_string()),
                    ("Data transferred", bytes(self.terminal.total)),
                ]
                .into_iter()
                .enumerate()
                {
                    let ypos = y + 59. + 46. * i as f32;
                    text(&p, pos2(x, ypos), name, regular(11.5), SUB);
                    p.text(
                        pos2(m.right() - 19., ypos),
                        Align2::RIGHT_CENTER,
                        count,
                        bold(13.),
                        WHITE,
                    );
                    p.rect_filled(area(x, ypos + 15., m.width() - 38., 2.5), 2, BORDER);
                }
                let stats = area(x, y + 139., m.width() - 38., 36.);
                if capsule(ui, stats, "Open stats dashboard", None) {
                    self.jump(7)
                }
            });
    }
    fn prompt(&mut self, ui: &mut Ui, r: Rect) {
        let p = ui.painter().clone();
        let b = center(pos2(r.right() - 29., r.bottom() - 29.), 52.);
        p.circle_filled(b.center(), 26., self.primary());
        p.circle_stroke(b.center(), 26., Stroke::new(1_f32, frost(85)));
        mid(
            &p,
            b.center(),
            if self.terminal.drawer { "×" } else { ">" },
            bold(22.),
            WHITE,
        );
        if hot(ui, b, "prompt")
            .on_hover_text("Command console  ·  `")
            .clicked()
        {
            self.terminal.drawer = !self.terminal.drawer;
            self.terminal.focus = true;
        }
        if self.terminal.drawer {
            let bar = area(r.left() + 110., r.bottom() - 47., r.width() - 178., 36.);
            glass(&p, bar, 18, Color32::from_black_alpha(166));
            text(
                &p,
                pos2(bar.left() + 13., bar.center().y),
                ">",
                FontId::monospace(15.),
                self.accent(),
            );
            let edit = field(
                ui,
                bar.shrink2(vec2(31., 1.)),
                "terminal-command",
                &mut self.terminal.command,
                "Enter a command or type help",
            );
            if std::mem::take(&mut self.terminal.focus) {
                edit.request_focus();
            }
            if edit.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
                let cmd = std::mem::take(&mut self.terminal.command);
                self.terminal.focus = true;
                match cmd.trim().to_ascii_lowercase().as_str() {
                    "home" => self.jump(0),
                    "matrix" | "formats" => self.jump(1),
                    "batch" => self.jump(2),
                    "queue" => self.jump(3),
                    "console" => self.jump(4),
                    "library" => self.jump(5),
                    "history" => self.jump(6),
                    "stats" => self.jump(7),
                    "converter" => self.jump(8),
                    "settings" | "license" => self.jump(9),
                    "refresh" => self.refresh_tab(),
                    "fetch" => {
                        self.jump(0);
                        self.fetch(false)
                    }
                    "download" => self.enqueue(self.url.clone(), self.format.clone(), false),
                    "clear" => {
                        self.logs.clear();
                        self.toast.clear();
                        self.unread = 0;
                    }
                    "close" => self.terminal.drawer = false,
                    "help" => {
                        self.jump(4);
                        self.log("home · fetch · download · matrix · batch · queue · console · library · history · stats · converter · settings · license · refresh · clear · close")
                    }
                    _ => self.log("Unknown command. Type help to list commands."),
                }
            }
        }
    }
    pub(super) fn workspace(&mut self, ctx: &Context) {
        self.terminal.remember(self.tab);
        if ctx.input(|i| i.key_pressed(Key::Escape)) {
            self.terminal.drawer = false;
            self.terminal.large_thumb = false;
        }
        if !ctx.wants_keyboard_input() && ctx.input(|i| i.key_pressed(Key::Backtick)) {
            self.terminal.drawer = !self.terminal.drawer;
            self.terminal.focus = true;
        }
        if ctx.input(|i| i.modifiers.alt && i.key_pressed(Key::F)) {
            self.jump(0);
            self.fetch(false)
        }
        if ctx.input(|i| i.modifiers.alt && i.key_pressed(Key::D)) {
            self.enqueue(self.url.clone(), self.format.clone(), false)
        }
        CentralPanel::default()
            .frame(eg::Frame::NONE.fill(rgb(THEMES[self.theme].2)))
            .show(ctx, |ui| {
                let screen = ui.max_rect();
                let p = ui.painter().clone();
                let texture = self.wall.as_ref().unwrap_or(&self.terminal.paper);
                let scale = screen.size() / texture.size_vec2();
                let size = texture.size_vec2() * scale.max_elem() * 1.09;
                p.image(
                    texture.id(),
                    Rect::from_center_size(screen.center(), size),
                    Rect::from_min_max(Pos2::ZERO, pos2(1., 1.)),
                    if self.wall.is_some() {
                        Color32::from_white_alpha(130)
                    } else {
                        Color32::from_white_alpha(116)
                    },
                );
                p.rect_filled(screen, 0, rgb(THEMES[self.theme].2).gamma_multiply(0.44));
                // The original wallpaper uses soft accent lights in opposing corners.
                for (pos, mul) in [
                    (screen.left_top() + screen.size() * vec2(0.18, 0.24), 0.084),
                    (screen.left_top() + screen.size() * vec2(0.86, 0.78), 0.044),
                ] {
                    let mut mesh = Mesh::default();
                    mesh.colored_vertex(pos, self.primary().gamma_multiply(mul));
                    for i in 0..=40 {
                        let end = pos
                            + Vec2::angled(i as f32 * std::f32::consts::TAU / 40.)
                                * screen.size()
                                * vec2(0.41, 0.49);
                        mesh.colored_vertex(end, Color32::TRANSPARENT);
                        if i > 0 {
                            mesh.add_triangle(0, i, i + 1)
                        }
                    }
                    p.add(Shape::mesh(mesh));
                }
                let wide = screen.width() >= 960.;
                let mut box_rect =
                    screen.shrink2(vec2(if wide { 24. } else { 12. }, FOOTER_HEIGHT));
                box_rect.min.y = screen.top() + if screen.height() > 620. { 68. } else { 57. };
                box_rect.min.x += if wide { 66. } else { 0. };
                if box_rect.width() > 1480. {
                    box_rect =
                        Rect::from_center_size(box_rect.center(), vec2(1480., box_rect.height()))
                }
                let w = box_rect.width().min(680.);
                self.top_tools(
                    ui,
                    area(
                        screen.center().x - w / 2.,
                        screen.top() + if screen.height() > 620. { 12. } else { 7. },
                        w,
                        42.,
                    ),
                );
                if wide {
                    self.rail(
                        ui,
                        area(box_rect.left() - 76., screen.center().y - 128., 56., 256.),
                    )
                }
                glass(&p, box_rect, 32, Color32::from_black_alpha(14));
                self.header(
                    ui,
                    area(box_rect.left(), box_rect.top(), box_rect.width(), 64.),
                );
                let mut content = Rect::from_min_max(
                    box_rect.min + vec2(19., 74.),
                    box_rect.max - vec2(25., 62.),
                );
                if wide && !self.terminal.compact {
                    let sidebar_width = (box_rect.width() * 0.206).clamp(207., 248.);
                    self.sidebar(
                        ui,
                        area(
                            content.left(),
                            content.top() - 2.,
                            sidebar_width,
                            content.height() + 2.,
                        ),
                    );
                    content.min.x += sidebar_width + 22.;
                }
                let mut section = ui.new_child(
                    UiBuilder::new()
                        .id_salt(("section", self.tab))
                        .max_rect(content),
                );
                section.set_clip_rect(content);
                ScrollArea::vertical()
                    .id_salt(("page", self.tab))
                    .auto_shrink([false, false])
                    .show(&mut section, |ui| {
                        ui.set_min_width(ui.available_width());
                        self.main_view(ui);
                        ui.add_space(12.);
                    });
                let footer = area(
                    box_rect.left() + 24.,
                    box_rect.bottom() - 54.,
                    box_rect.width() - 94.,
                    50.,
                );
                if !self.terminal.drawer {
                    text(
                        &p,
                        pos2(footer.left(), footer.center().y),
                        &format!("LENLU DLP   v{VERSION}"),
                        FontId::monospace(10.5),
                        MUTED,
                    );
                    for (ix, (tab, title)) in
                        [(8, "Converter"), (6, "History")].into_iter().enumerate()
                    {
                        let b = area(
                            footer.right() - 86. - ix as f32 * 78.,
                            footer.top() + 9.,
                            80.,
                            32.,
                        );
                        let response = hot(ui, b, ("extra", tab));
                        mid(
                            &p,
                            b.center(),
                            title,
                            regular(12.5),
                            if response.hovered() || self.tab == tab {
                                self.accent()
                            } else {
                                SUB
                            },
                        );
                        if response.clicked() {
                            self.jump(tab)
                        }
                    }
                }
                self.prompt(ui, box_rect);
                self.groups_footer(ui, screen);
            });
        if self.terminal.large_thumb {
            Window::new("Media thumbnail")
                .open(&mut self.terminal.large_thumb)
                .show(ctx, |ui| {
                    if let Some(img) = self.thumb.as_ref() {
                        ui.add(Image::new(img).max_size(ctx.screen_rect().size() * 0.8));
                    }
                });
        }
    }
    fn hero(&mut self, ui: &mut Ui) {
        let w = ui.available_width();
        let (r, _) = ui.allocate_exact_size(vec2(w, 311.), Sense::hover());
        let p = ui.painter().clone();
        glass(&p, r, 26, Color32::from_black_alpha(48));
        let margin = if w > 560. { 31. } else { 20. };
        let x = r.left() + margin;
        let y = r.top();
        let art = w >= 722.;
        let entry_w = if art {
            (w * 0.592).min(w - 298.).min(620.)
        } else {
            w - 2. * margin
        };
        let (tag, tip) = TIPS[self.terminal.tip];
        let mut left = x;
        for s in [tag, "yt-dlp Engine", "On device"] {
            let width = p.layout_no_wrap(s.into(), regular(11.), SUB).size().x + 24.;
            let chip = area(left, y + 27., width, 26.);
            glass(&p, chip, 14, frost(19));
            mid(&p, chip.center(), s, regular(11.), SUB);
            left += width + 8.;
        }
        text(
            &p,
            pos2(x, y + 81.),
            "Quick Download Media",
            bold(if w < 520. { 26. } else { 31. }),
            WHITE,
        );
        text(
            &p,
            pos2(x, y + 116.),
            "LENLU DLP Media Terminal",
            bold(14.),
            self.accent(),
        );
        let body = p.layout(tip.into(), regular(13.), SUB, entry_w.min(440.));
        p.galley(pos2(x, y + 134.), body, SUB);
        let input = area(x, y + 189., entry_w, 44.);
        glass(&p, input, 24, frost(21));
        let hint = if entry_w < 435. {
            "Paste a URL or search keywords"
        } else {
            "https://www.youtube.com/watch?v=... or search keywords"
        };
        let edit = field(
            ui,
            input.shrink2(vec2(17., 2.)),
            "source",
            &mut self.url,
            hint,
        );
        if edit.has_focus() {
            p.rect_stroke(
                input,
                24,
                Stroke::new(1_f32, self.accent()),
                StrokeKind::Inside,
            );
        }
        if edit.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
            self.fetch(false)
        }
        let by = y + 242.;
        if capsule(
            ui,
            area(x, by, 125., 42.),
            if self.fetching.is_some() {
                "CANCEL_FETCH"
            } else {
                "FETCH_INFO"
            },
            Some(self.primary()),
        ) {
            if let Some(flag) = &self.fetching {
                flag.store(true, Ordering::Relaxed)
            } else {
                self.fetch(false)
            }
        }
        if capsule(ui, area(x + 134., by, 116., 42.), "PASTE_URL", None) {
            match arboard::Clipboard::new().and_then(|mut cb| cb.get_text()) {
                Ok(s) if s.lines().count() > 1 => {
                    self.batch = s;
                    self.jump(2)
                }
                Ok(s) => self.url = s.trim().into(),
                Err(_) => self.log("Clipboard is empty or unavailable."),
            }
        }
        if capsule(ui, area(x + 259., by, 88., 42.), "CLEAR", None) {
            if let Some(flag) = &self.fetching {
                flag.store(true, Ordering::Relaxed)
            }
            self.url.clear();
            self.info = Value::Null;
            self.thumb = None;
            self.source.clear();
        }
        if art {
            let cx = r.right() - (w * 0.2).clamp(184., 186.);
            let c = pos2(cx, y + 156.);
            let cover = Rect::from_center_size(c, vec2(174., 235.));
            p.rect_filled(
                cover.translate(vec2(0., 7.)),
                19,
                Color32::from_black_alpha(43),
            );
            p.rect(
                cover,
                18,
                rgb([17, 17, 29]),
                Stroke::new(1.5_f32, self.accent().gamma_multiply(0.32)),
                StrokeKind::Inside,
            );
            mid(&p, c + vec2(0., -82.), "L E N L U", bold(16.), WHITE);
            mid(&p, c + vec2(0., -60.), "D L P", bold(16.), WHITE);
            let iconpos = c + vec2(0., 17.);
            for j in (0..9).rev() {
                p.rect_filled(
                    center(iconpos, 76. + j as f32 * 4.),
                    20,
                    self.primary().gamma_multiply(0.018),
                );
            }
            p.rect(
                center(iconpos, 76.),
                19,
                rgb([14, 14, 25]),
                Stroke::new(1_f32, self.accent().gamma_multiply(0.33)),
                StrokeKind::Inside,
            );
            pic(&p, &self.logo, center(iconpos, 68.));
            mid(
                &p,
                c + vec2(0., 88.),
                "M E D I A   T E R M I N A L",
                FontId::monospace(8.),
                self.accent(),
            );
        }
        for i in 0..2 {
            let c = pos2(
                r.right() - 76. + i as f32 * 42.,
                if art { r.bottom() - 34. } else { y + 41. },
            );
            let name = if i == 0 { "Back" } else { "Next" };
            p.circle_stroke(c, 17., Stroke::new(1_f32, BORDER));
            if round_button(
                ui,
                center(c, 34.),
                if i == 0 { "Previous tip" } else { "Next tip" },
                name,
                Color32::from_black_alpha(70),
            ) {
                self.terminal.tip = (self.terminal.tip + if i == 0 { 3 } else { 1 }) % 4;
            }
        }
    }
    fn metadata(&mut self, ui: &mut Ui) {
        let accent = self.accent();
        eg::Frame::new()
            .fill(GLASS)
            .stroke(Stroke::new(1_f32, BORDER))
            .inner_margin(20)
            .corner_radius(22)
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal_top(|ui| {
                    if let Some(img) = self.thumb.clone() {
                        let width = (ui.available_width() * 0.29).clamp(132., 260.);
                        ui.vertical(|ui| {
                            ui.set_width(width);
                            if ui
                                .add(
                                    Image::new(&img)
                                        .max_width(width)
                                        .max_height(168.)
                                        .corner_radius(14)
                                        .sense(Sense::click()),
                                )
                                .clicked()
                            {
                                self.terminal.large_thumb = true
                            }
                            ui.horizontal_wrapped(|ui| {
                                if ui.button("SAVE_THUMBNAIL").clicked() {
                                    self.enqueue(self.source.clone(), "thumbnail".into(), false)
                                }
                                if ui.button("VIEW_FULL").clicked() {
                                    self.terminal.large_thumb = true
                                }
                            });
                        });
                    }
                    ui.vertical(|ui| {
                        ui.set_width(ui.available_width());
                        for (label, key) in [
                            ("TITLE:", "title"),
                            ("CHANNEL:", "uploader"),
                            ("DURATION:", "duration_string"),
                            ("DATE:", "upload_date"),
                            ("SOURCE:", "extractor"),
                            ("LIVE STATUS:", "live_status"),
                        ] {
                            if let Some(value) = self.info[key].as_str().filter(|s| !s.is_empty()) {
                                ui.horizontal_top(|ui| {
                                    ui.add_sized([106., 17.], Label::new(super::label(label)));
                                    ui.add(
                                        Label::new(
                                            RichText::new(value)
                                                .size(14.)
                                                .color(if key == "title" { accent } else { WHITE }),
                                        )
                                        .wrap(),
                                    );
                                });
                            }
                        }
                        ui.label(label("SELECT_STREAM:"));
                        ui.push_id("stream-options", |ui| self.format_select(ui));
                        ui.horizontal_wrapped(|ui| {
                            if button(ui, "EXECUTE_DOWNLOAD", accent) {
                                self.enqueue(self.source.clone(), self.format.clone(), false)
                            }
                            if ui.button("FORMAT_MATRIX").clicked() {
                                self.jump(1)
                            }
                            if ui.button("ADD_TO_QUEUE").clicked() {
                                self.stage_download(self.source.clone());
                            }
                            if ui.button("Refresh").clicked() {
                                self.fetch(true)
                            }
                        });
                    });
                });
            });
    }
    pub(super) fn home(&mut self, ui: &mut Ui) {
        self.hero(ui);
        ui.add_space(8.);
        if self.info.is_object() && self.source == self.url.trim() {
            self.metadata(ui);
            ui.add_space(6.);
        }
        ui.horizontal(|ui| {
            ui.label(RichText::new("Downloaded Local Files").font(bold(17.)));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui
                    .button(format!(
                        "{} file{}",
                        self.files.len(),
                        if self.files.len() == 1 { "" } else { "s" }
                    ))
                    .clicked()
                {
                    self.jump(5)
                }
            });
        });
        if self.files.is_empty() {
            eg::Frame::new().fill(GLASS).corner_radius(16).inner_margin(18).stroke(Stroke::new(1_f32,BORDER)).show(ui,|ui|{
                ui.set_width(ui.available_width());ui.label(RichText::new("No downloaded local files found yet. Fetch a URL above or run a download to play it here.").size(13.).color(SUB));
            });
        } else {
            self.library(ui, true)
        }
        ui.add_space(8.);
        ui.label(RichText::new("Options").font(bold(17.)));
        eg::Frame::new()
            .fill(GLASS)
            .stroke(Stroke::new(1_f32, BORDER))
            .inner_margin(18)
            .corner_radius(18)
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.label(label("ADVANCED_DOWNLOAD_PRESETS"));
                self.format_select(ui);
                ui.label(label("DEFAULT_DOWNLOAD_PRESETS"));
                if button(
                    ui,
                    if self.delay > 0 {
                        "SCHEDULE_DOWNLOAD"
                    } else {
                        "START_QUICK_DOWNLOAD"
                    },
                    self.accent(),
                ) {
                    self.enqueue(self.url.clone(), self.format.clone(), false)
                }
                ui.label(label(
                    "Use only copyright-free media you have permission to download.",
                ));
            });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn logo_is_centered_below_the_panel() {
        for (w, h) in [(720., 510.), (1024., 700.), (1366., 812.), (1920., 1080.)] {
            let screen = area(0., 0., w, h);
            let logo = footer_logo(screen, 320. / 112.);
            assert_eq!(logo.center().x, screen.center().x);
            assert_eq!(logo.width(), 48.);
            assert!(logo.top() > screen.bottom() - FOOTER_HEIGHT);
            assert!(logo.bottom() < screen.bottom());
        }
    }

    #[test]
    fn history_tracks_tab_changes() {
        let ctx = Context::default();
        let mut state = Terminal::new(&ctx);
        state.remember(2);
        state.remember(4);
        state.remember(4);
        assert_eq!(state.move_to(false), 2);
        assert_eq!(state.move_to(false), 0);
        assert_eq!(state.move_to(true), 2);
        state.remember(7);
        assert_eq!(state.move_to(true), 7);
    }

    fn draw_frame(app: &mut App, events: Vec<eg::Event>) {
        let ctx = app.ctx.clone();
        let _ = ctx.run(
            RawInput {
                screen_rect: Some(area(0., 0., 1366., 812.)),
                events,
                ..Default::default()
            },
            |ctx| app.workspace(ctx),
        );
    }

    fn click(app: &mut App, x: f32, y: f32) {
        let pos = pos2(x, y);
        draw_frame(app, vec![eg::Event::PointerMoved(pos)]);
        for pressed in [true, false] {
            draw_frame(
                app,
                vec![eg::Event::PointerButton {
                    pos,
                    button: PointerButton::Primary,
                    pressed,
                    modifiers: Modifiers::NONE,
                }],
            );
        }
        draw_frame(app, vec![]);
    }

    #[test]
    fn toolbar_sidebar_and_command_drawer_work() {
        let profile = tempfile::tempdir().unwrap();
        let root = profile.path().to_owned();
        let mut app = App::create(
            Context::default(),
            root.clone(),
            root.join("Downloads"),
            json!({}),
            vec![],
        );
        draw_frame(&mut app, vec![]);
        click(&mut app, 212., 213.);
        assert_eq!(app.tab, 2, "Batch module");
        click(&mut app, 905., 100.);
        assert_eq!(app.tab, 3, "Queue tab");
        click(&mut app, 405., 33.);
        assert_eq!(app.tab, 2, "Back");
        click(&mut app, 443., 33.);
        assert_eq!(app.tab, 3, "Forward");
        click(&mut app, 1313., 757.);
        assert!(app.terminal.drawer);
        draw_frame(&mut app, vec![eg::Event::Text("stats".into())]);
        draw_frame(
            &mut app,
            vec![eg::Event::Key {
                key: Key::Enter,
                physical_key: None,
                pressed: true,
                repeat: false,
                modifiers: Modifiers::NONE,
            }],
        );
        assert_eq!(app.tab, 7);
        click(&mut app, 1313., 757.);
        assert!(!app.terminal.drawer);
        click(&mut app, 1223., 757.);
        assert_eq!(app.tab, 8, "Converter");
    }

    #[test]
    fn add_to_queue_waits_until_run_and_preserves_schedule() {
        let profile = tempfile::tempdir().unwrap();
        let root = profile.path().to_owned();
        let mut app = App::create(
            Context::default(),
            root.clone(),
            root.join("Downloads"),
            json!({}),
            vec![],
        );
        app.delay = 5;
        app.stage_download("https://example.invalid/media.mp4".into());
        app.stage_download("https://example.invalid/media.mp4".into());
        let rows = queue::restore(&root.join("queue.json")).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].phase, Phase::Paused);
        draw_frame(&mut app, vec![]);
        click(&mut app, 1263., 387.);
        let running = queue::restore(&root.join("queue.json")).unwrap();
        assert_eq!(running[0].phase, Phase::Waiting);
        assert_eq!(running[0].after, rows[0].after);
        assert!(running[0].after > now());
    }

    // Render just the desktop widget tree in an empty, disposable profile.
    // No account, receipt, media jobs, network calls or production state.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "requires X11 and a working OpenGL context"]
    fn native_terminal_screens() {
        use winit::platform::x11::EventLoopBuilderExtX11;
        struct Capture {
            app: App,
            frame: usize,
            out: PathBuf,
            tab: usize,
        }
        impl eframe::App for Capture {
            fn update(&mut self, ctx: &Context, _: &mut eframe::Frame) {
                let frames = ctx.input(|i| {
                    i.events
                        .iter()
                        .filter_map(|event| {
                            if let eg::Event::Screenshot { image, .. } = event {
                                Some(image.clone())
                            } else {
                                None
                            }
                        })
                        .collect::<Vec<_>>()
                });
                if let Some(image) = frames.first() {
                    let bytes: Vec<u8> = image.pixels.iter().flat_map(|p| p.to_array()).collect();
                    let width = image.width() as u32;
                    let height = image.height() as u32;
                    assert!(width > 640 && height > 480);
                    let name = format!("rust-{}-{}.png", width, self.tab);
                    image::save_buffer(
                        self.out.join(name),
                        &bytes,
                        width,
                        height,
                        image::ColorType::Rgba8,
                    )
                    .unwrap();
                    if self.tab == 9 || width < 1200 {
                        ctx.send_viewport_cmd(ViewportCommand::Close);
                    } else {
                        self.tab += 1;
                        self.frame = 0;
                    }
                }
                self.app.tab = self.tab;
                self.app.workspace(ctx);
                self.frame += 1;
                if self.frame == 6 {
                    ctx.send_viewport_cmd(ViewportCommand::Screenshot(Default::default()));
                }
                assert!(self.frame < 120, "renderer did not return a screenshot");
                ctx.request_repaint();
            }
        }
        let out = PathBuf::from(std::env::var_os("LENLU_SHOTS").expect("set LENLU_SHOTS"));
        fs::create_dir_all(&out).unwrap();
        let profile = tempfile::tempdir().unwrap();
        let root = profile.path().to_owned();
        let width = std::env::var("LENLU_WIDTH")
            .unwrap_or_else(|_| "1366".into())
            .parse::<f32>()
            .unwrap();
        let options = eframe::NativeOptions {
            viewport: ViewportBuilder::default().with_inner_size([
                width,
                if width >= 1200. {
                    812.
                } else if width >= 900. {
                    700.
                } else {
                    540.
                },
            ]),
            event_loop_builder: Some(Box::new(|b| {
                b.with_any_thread(true);
            })),
            ..Default::default()
        };
        eframe::run_native(
            "LENLU layout check",
            options,
            Box::new(move |cc| {
                let app = App::create(
                    cc.egui_ctx.clone(),
                    root.clone(),
                    root.join("Downloads"),
                    json!({}),
                    vec![],
                );
                Ok(Box::new(Capture {
                    app,
                    frame: 0,
                    out,
                    tab: 0,
                }))
            }),
        )
        .unwrap();
    }
}
