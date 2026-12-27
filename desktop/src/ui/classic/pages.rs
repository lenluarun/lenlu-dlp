// Controls shared by the original workspace modules.
use super::*;

pub(crate) fn heading(ui: &mut Ui, icon: &str, name: &str) {
    ui.horizontal(|ui| {
        let (r, _) = ui.allocate_exact_size(vec2(38., 38.), Sense::hover());
        ui.painter().rect_filled(r, 12, rgb([50, 48, 71]));
        glyph(
            ui.painter(),
            r.center(),
            icon,
            match icon {
                "Play" | "Library" => rgb([255, 190, 80]),
                "Settings" => rgb([139, 198, 215]),
                _ => WHITE,
            },
        );
        ui.label(RichText::new(name).font(bold(21.)));
    });
    ui.add_space(9.);
}

fn batch_lines(input: &str, skip: bool) -> (Vec<&str>, usize) {
    let mut unique = std::collections::HashSet::new();
    let mut selected = Vec::new();
    let mut repeated = 0;
    for line in input.lines().map(str::trim).filter(|s| !s.is_empty()) {
        if !unique.insert(line) {
            repeated += 1;
            if skip {
                continue;
            }
        }
        selected.push(line);
    }
    (selected, repeated)
}

#[test]
fn batch_review_preserves_order_and_distinct_queries() {
    let input = " a\r\nA\na \n\nx?1\nx?2\n";
    let (lines, repeated) = batch_lines(input, true);
    assert_eq!(lines, ["a", "A", "x?1", "x?2"]);
    assert_eq!(repeated, 1);
    assert_eq!(batch_lines(input, false).0.len(), 5);
    assert!(batch_lines("  \n", false).0.is_empty());
}

impl App {
    pub(crate) fn batch(&mut self, ui: &mut Ui) {
        heading(ui, "Workspace", "Batch Download Module");
        panel().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(label("MULTI_URL_INPUT  —  ONE URL PER LINE"));
            ui.separator();
            ui.label(label("PASTE_URLS"));
            ui.add(
                TextEdit::multiline(&mut self.batch)
                    .desired_width(f32::INFINITY)
                    .desired_rows(8)
                    .font(TextStyle::Monospace)
                    .hint_text("Paste one link per line"),
            );
            ui.horizontal_wrapped(|ui| {
                ui.checkbox(&mut self.terminal.skip_duplicates, "Skip duplicate lines");
                let (lines, repeated) = batch_lines(&self.batch, self.terminal.skip_duplicates);
                let total = lines.len();
                ui.label(label(format!("{total} to run · {repeated} repeated")));
            });
            ui.label(label("BATCH_FORMAT"));
            self.format_select(ui);
            ui.horizontal_wrapped(|ui| {
                if button(ui, "START_BATCH_DOWNLOAD", self.accent()) {
                    let sources = self.batch.clone();
                    let (lines, _) = batch_lines(&sources, self.terminal.skip_duplicates);
                    for line in lines {
                        self.enqueue(line.into(), self.format.clone(), false)
                    }
                }
                if ui.button("CLEAR_LIST").clicked() {
                    self.batch.clear()
                }
            });
        });
    }

    pub(crate) fn stream_filters(&mut self, ui: &mut Ui) {
        if let Some(name) = self.info["title"].as_str() {
            ui.add(Label::new(RichText::new(name).color(self.accent())).truncate());
        }
        ui.horizontal_wrapped(|ui| {
            for (i, s) in ["ALL", "VIDEO", "AUDIO", "BEST"].into_iter().enumerate() {
                ui.selectable_value(&mut self.terminal.stream_kind, i, s);
            }
        });
    }
    pub(crate) fn filter_kind(&self, row: &Value) -> bool {
        let has_video = row["vcodec"].as_str().is_some_and(|s| s != "none");
        let has_audio = row["acodec"].as_str().is_some_and(|s| s != "none");
        match self.terminal.stream_kind {
            1 => has_video,
            2 => has_audio && !has_video,
            3 => {
                self.info["format_id"] == row["format_id"]
                    || self.info["requested_formats"]
                        .as_array()
                        .is_some_and(|items| {
                            items
                                .iter()
                                .any(|item| item["format_id"] == row["format_id"])
                        })
            }
            _ => true,
        }
    }

    pub(crate) fn stage_download(&mut self, src: String) {
        let before = self.jobs.len();
        self.enqueue_with_phase(src, self.format.clone(), false, Phase::Paused);
        if self.jobs.len() > before {
            self.log("Added to queue. Select Run Queue to start.")
        }
    }

    pub(crate) fn queue_header(&mut self, ui: &mut Ui) {
        heading(ui, "Batch", "Download Queue Manager");
        panel().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(label("QUICK_ADD_TO_QUEUE"));
            ui.separator();
            ui.horizontal(|ui| {
                let width = ui.available_width() - 156.;
                let field = ui.add(
                    TextEdit::singleline(&mut self.terminal.queued_url)
                        .desired_width(width)
                        .hint_text("https://…  —  Add URL to queue"),
                );
                if ui.button("ADD_TO_QUEUE").clicked()
                    || (field.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)))
                {
                    let old = self.jobs.len();
                    self.stage_download(self.terminal.queued_url.clone());
                    if self.jobs.len() > old {
                        self.terminal.queued_url.clear();
                    }
                }
            });
            self.format_select(ui);
        });
        let count = self.jobs.iter().filter(|j| !j.phase.done()).count();
        let paused = self.jobs.iter().any(|j| j.phase == Phase::Paused);
        ui.horizontal_wrapped(|ui| {
            ui.label(label(format!("Queue  ·  {count} items")));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui
                    .add_enabled(paused, Button::new("RUN_QUEUE").fill(self.primary()))
                    .on_hover_text("Resume all paused downloads")
                    .clicked()
                {
                    for job in &mut self.jobs {
                        if job.phase == Phase::Paused {
                            job.phase = Phase::Waiting;
                            job.tries = 0;
                            job.error.clear();
                        }
                    }
                    self.persist();
                }
            });
        });
    }

    pub(crate) fn monitor(&self, ui: &mut Ui) {
        heading(ui, "Play", "Process Monitor Console");
        let active = self.jobs.iter().find(|j| j.phase.active());
        let progress = active.map(|job| &job.progress);
        let rate = progress
            .and_then(|p| p.rate)
            .map(|n| format!("{}/s", bytes(n as u64)))
            .unwrap_or_else(|| "—".to_owned());
        let eta = progress
            .and_then(|p| p.eta)
            .map(|s| format!("{:02}:{:02}", s / 60, s % 60))
            .unwrap_or_else(|| "—".to_owned());
        let (got, total, estimated) = progress.map(|p| p.totals()).unwrap_or_default();
        let size = total
            .map(|t| format!("{}{}", if estimated { "~" } else { "" }, bytes(t)))
            .unwrap_or_else(|| "—".to_owned());
        let stage = progress.map_or("Idle", |p| {
            if p.stage.is_empty() {
                "Preparing"
            } else {
                &p.stage
            }
        });
        panel().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.columns(4, |columns| {
                for (col, (k, v)) in columns.iter_mut().zip([
                    ("DOWNLOADING", stage),
                    ("SPEED", &rate),
                    ("ETA", &eta),
                    ("SIZE", &size),
                ]) {
                    col.label(label(k));
                    col.add(Label::new(RichText::new(v).size(14.)).truncate())
                        .on_hover_text(v);
                }
            });
            let part = progress
                .and_then(|p| p.conversion)
                .or_else(|| total.map(|t| got as f32 / t.max(1) as f32));
            let (r, _) = ui.allocate_exact_size(vec2(ui.available_width(), 22.), Sense::hover());
            glass(ui.painter(), r, 12, Color32::from_black_alpha(140));
            if let Some(fraction) = part.filter(|v| *v > 0.) {
                ui.painter().rect_filled(
                    area(r.left(), r.top(), r.width() * fraction.min(1.), r.height()),
                    12,
                    self.primary(),
                );
            }
            let percent = part.map_or_else(
                || if active.is_some() { "—" } else { "0%" }.to_owned(),
                |v| format!("{:.0}%", 100. * v.min(1.)),
            );
            mid(ui.painter(), r.center(), &percent, bold(12.), WHITE);
            ui.label(label(if active.is_none() {
                "●  SYSTEM IDLE"
            } else {
                "●  PROCESS ACTIVE"
            }));
        });
    }

    pub(crate) fn stats_header(&self, ui: &mut Ui) {
        heading(ui, "Stats", "Session Stats Dashboard");
        let t = self.terminal.opened.elapsed().as_secs();
        let metrics = [
            (
                "TOTAL DOWNLOADS",
                (self.terminal.count + self.terminal.failed).to_string(),
                WHITE,
            ),
            ("SUCCESSFUL", self.terminal.count.to_string(), GOOD),
            ("FAILED", self.terminal.failed.to_string(), PINK),
            ("DATA TRANSFERRED", bytes(self.terminal.total), WHITE),
            (
                "SESSION DURATION",
                format!("{:02}:{:02}:{:02}", t / 3600, t / 60 % 60, t % 60),
                WHITE,
            ),
        ];
        let cols = if ui.available_width() >= 850. { 5 } else { 3 };
        let w =
            (ui.available_width() - (cols - 1) as f32 * ui.spacing().item_spacing.x) / cols as f32;
        for row in metrics.chunks(cols) {
            ui.horizontal(|ui| {
                for (title, value, color) in row {
                    let (r, _) = ui.allocate_exact_size(vec2(w, 112.), Sense::hover());
                    glass(ui.painter(), r, 19, GLASS);
                    text(
                        ui.painter(),
                        r.min + vec2(14., 26.),
                        title,
                        FontId::monospace(10.5),
                        MUTED,
                    );
                    text(
                        ui.painter(),
                        r.min + vec2(14., 68.),
                        value,
                        bold(if value.len() > 6 { 21. } else { 29. }),
                        *color,
                    );
                }
            });
        }
        ui.add_space(8.);
    }
}
