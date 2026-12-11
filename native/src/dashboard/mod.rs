mod brand;
mod data;
use brand::{ACCENT, BG, INK, MUTED, OLIVE, PANEL};
use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use data::Snapshot;
use ratatui::{
    layout::{Constraint, Layout, Margin, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::{Block, Borders, Paragraph, Wrap},
    Frame,
};
use std::{
    io,
    path::Path,
    process::Command,
    time::{Duration, Instant},
};

const SCREENS: [&str; 8] = [
    "Overview",
    "Projects & Agents",
    "Live Sessions",
    "Token Analytics",
    "Context & Memory",
    "Mana Bridge",
    "Benchmark Lab",
    "Settings & Diagnostics",
];
fn safe(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(220).collect()
}

struct App {
    snapshot: Snapshot,
    truecolor: bool,
    mono: bool,
    screen: usize,
    scroll: u16,
    message: String,
    pending: Option<(usize, bool)>,
}
impl App {
    fn new() -> Self {
        Self {
            snapshot: Snapshot::load(),
            truecolor: std::env::var_os("WT_SESSION").is_some()
                || std::env::var("COLORTERM")
                    .is_ok_and(|v| matches!(v.as_str(), "truecolor" | "24bit")),
            mono: std::env::var_os("NO_COLOR").is_some()
                || std::env::var("TERM").as_deref() == Ok("dumb"),
            screen: 0,
            scroll: 0,
            message: String::new(),
            pending: None,
        }
    }
    fn select(&mut self, screen: usize) {
        self.screen = screen;
        self.scroll = 0;
        self.message.clear();
        self.pending = None
    }
    fn draw(&self, f: &mut Frame) {
        let size = f.area();
        f.render_widget(
            Block::default().style(Style::default().bg(BG).fg(INK)),
            size,
        );
        let wide = size.width >= 84;
        let header_height = if !wide && size.height >= 20 && self.truecolor && !self.mono {
            4
        } else {
            1
        };
        let [header, content, footer] = Layout::vertical([
            Constraint::Length(header_height),
            Constraint::Fill(1),
            Constraint::Length(1),
        ])
        .areas(size);
        brand::panel(f, header);
        let mut brand_rect = header.inner(Margin::new(1, 0));
        if header_height == 4 {
            brand::draw(f, brand_rect, true, true);
            brand_rect.x = brand_rect.x.saturating_add(9);
            brand_rect.width = brand_rect.width.saturating_sub(9);
            brand_rect.y += 1;
            brand_rect.height = 1;
        }
        let project = Path::new(&self.snapshot.project)
            .file_name()
            .and_then(|v| v.to_str())
            .unwrap_or("Project");
        f.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled(
                    "MANA GATE",
                    Style::default().fg(ACCENT).add_modifier(Modifier::BOLD),
                ),
                Span::styled(
                    format!("   /   {}", safe(project)),
                    Style::default().fg(MUTED),
                ),
            ])),
            brand_rect,
        );
        let body = if wide {
            let [side, body] =
                Layout::horizontal([Constraint::Length(29), Constraint::Fill(1)]).areas(content);
            brand::panel(f, side);
            let area = side.inner(Margin::new(1, 1));
            let logo_height = if area.height >= 20 { 10 } else { 0 };
            let [art, menu] =
                Layout::vertical([Constraint::Length(logo_height), Constraint::Fill(1)])
                    .areas(area);
            if logo_height > 0 {
                let center = Rect::new(art.x + 4, art.y, art.width.saturating_sub(4), art.height);
                brand::draw(f, center, self.truecolor && !self.mono, false);
            }
            let lines = SCREENS
                .iter()
                .enumerate()
                .map(|(i, name)| {
                    let selected = i == self.screen;
                    let marker = if selected { ">" } else { " " };
                    Line::styled(
                        format!("{marker} {}  {name}", i + 1),
                        if selected {
                            Style::default()
                                .fg(ACCENT)
                                .bg(OLIVE)
                                .add_modifier(Modifier::BOLD)
                        } else {
                            Style::default().fg(MUTED)
                        },
                    )
                })
                .collect::<Vec<_>>();
            f.render_widget(Paragraph::new(lines), menu);
            body
        } else {
            content
        };
        let inside = body.inner(Margin::new(
            if wide { 2 } else { 1 },
            if size.height >= 16 { 1 } else { 0 },
        ));
        let [title, values] =
            Layout::vertical([Constraint::Length(2), Constraint::Fill(1)]).areas(inside);
        f.render_widget(
            Paragraph::new(SCREENS[self.screen])
                .style(Style::default().fg(INK).add_modifier(Modifier::BOLD))
                .block(
                    Block::default()
                        .borders(Borders::BOTTOM)
                        .border_style(Style::default().fg(OLIVE)),
                ),
            title,
        );
        let mut lines = Vec::new();
        if self.screen == 6 {
            lines.push(Line::styled(
                if std::env::var_os("MANA_BENCH_REPORT").is_some() {
                    "Selected local report"
                } else {
                    "Historical Sol pilot · one trial per arm"
                },
                Style::default().fg(MUTED),
            ));
            lines.push(Line::default());
        }
        for (label, value) in self.snapshot.rows(self.screen) {
            if size.width < 56 {
                lines.push(Line::styled(safe(&label), Style::default().fg(MUTED)));
                lines.push(Line::styled(safe(&value), Style::default().fg(INK)));
            } else {
                lines.push(Line::from(vec![
                    Span::styled(format!("{:<24} ", safe(&label)), Style::default().fg(MUTED)),
                    Span::styled(safe(&value), Style::default().fg(INK)),
                ]));
            }
        }
        for msg in &self.snapshot.notices {
            lines.push(Line::styled(safe(msg), Style::default().fg(Color::Yellow)))
        }
        f.render_widget(
            Paragraph::new(lines)
                .wrap(Wrap { trim: false })
                .scroll((self.scroll, 0)),
            values,
        );
        let status = if !self.message.is_empty() {
            self.message.as_str()
        } else {
            if size.width < 55 {
                "Tab views   j/k scroll   q quit"
            } else {
                "Tab  next view     1–8  jump     j/k  scroll     r  refresh     q  quit"
            }
        };
        f.render_widget(
            Paragraph::new(safe(status))
                .wrap(Wrap { trim: false })
                .style(Style::default().fg(if self.pending.is_some() {
                    Color::Yellow
                } else {
                    MUTED
                })),
            footer,
        );
        // Apply the terminal's colour capability to the completed frame, including the sidebar.
        if self.mono || !self.truecolor {
            let buf = f.buffer_mut();
            for cell in &mut buf.content {
                if self.mono {
                    cell.fg = Color::Reset;
                    cell.bg = Color::Reset;
                } else {
                    cell.fg = match cell.fg {
                        c if c == ACCENT => Color::Yellow,
                        c if c == MUTED => Color::Gray,
                        c if c == OLIVE => Color::DarkGray,
                        c if c == INK => Color::White,
                        c => c,
                    };
                    cell.bg = match cell.bg {
                        c if c == BG || c == PANEL => Color::Black,
                        c if c == OLIVE => Color::DarkGray,
                        c => c,
                    };
                }
            }
        }
    }
    fn action(&mut self, i: usize) {
        let enable = !self.snapshot.agents[i];
        let client = if i == 0 { "Codex" } else { "Claude Code" };
        self.pending = Some((i, enable));
        self.message = format!(
            "{} {client} for this project?  Enter  confirm   Esc  cancel",
            if enable { "Activate" } else { "Deactivate" }
        );
    }
    fn key(&mut self, code: KeyCode, package: &Path) -> bool {
        if let Some((i, enable)) = self.pending {
            if code == KeyCode::Enter {
                let client = if i == 0 { "codex" } else { "claude" };
                // Activation is native: run this launcher itself, never Node.
                let launcher = std::env::current_exe().unwrap_or_else(|_| {
                    package.join(if cfg!(windows) { "mana.exe" } else { "mana" })
                });
                let mut node = Command::new(launcher);
                node.arg(if enable { "activate" } else { "deactivate" })
                    .arg(client);
                if enable && i == 0 {
                    node.arg("--minimal");
                }
                self.message = match node.output() {
                    Ok(r) if r.status.success() => format!(
                        "{client} · {}",
                        if enable { "activated" } else { "deactivated" }
                    ),
                    Ok(r) => safe(&String::from_utf8_lossy(&r.stderr)),
                    Err(e) => format!("Action failed · {e}"),
                };
                self.snapshot = Snapshot::load();
                self.pending = None;
            } else if code == KeyCode::Esc {
                self.pending = None;
                self.message.clear()
            }
            return true;
        }
        match code {
            KeyCode::Char('q') | KeyCode::Esc => return false,
            KeyCode::Tab | KeyCode::Right => self.select((self.screen + 1) % 8),
            KeyCode::BackTab | KeyCode::Left => self.select((self.screen + 7) % 8),
            KeyCode::Char(n @ '1'..='8') => self.select(n as usize - '1' as usize),
            KeyCode::Down | KeyCode::Char('j') => {
                self.scroll = self.scroll.saturating_add(1).min(
                    (self.snapshot.rows(self.screen).len() * 2 + self.snapshot.notices.len())
                        as u16,
                )
            }
            KeyCode::Up | KeyCode::Char('k') => self.scroll = self.scroll.saturating_sub(1),
            KeyCode::Char('r') => {
                self.snapshot = Snapshot::load();
                self.message = "Refreshed".into()
            }
            KeyCode::Char('c') if self.screen == 1 => self.action(0),
            KeyCode::Char('a') if self.screen == 1 => self.action(1),
            _ => {}
        }
        true
    }
}
pub fn run(package: &Path) -> io::Result<()> {
    struct Restore;
    impl Drop for Restore {
        fn drop(&mut self) {
            let _ = ratatui::try_restore();
        }
    }
    let _guard = Restore;
    let mut term = ratatui::try_init()?;
    term.draw(|f| {
        f.render_widget(
            Paragraph::new("MANA GATE   Reading local session…"),
            f.area(),
        )
    })?;
    let mut app = App::new();
    let mut refreshed = Instant::now();
    loop {
        term.draw(|f| app.draw(f))?;
        if app.screen == 2 && refreshed.elapsed() >= Duration::from_secs(3) {
            app.snapshot = Snapshot::load();
            refreshed = Instant::now();
        }
        if app.screen == 2 && !event::poll(Duration::from_secs(1))? {
            continue;
        }
        if let Event::Key(k) = event::read()? {
            if k.kind == KeyEventKind::Press {
                if k.modifiers.contains(KeyModifiers::CONTROL) && k.code == KeyCode::Char('c') {
                    break;
                }
                if !app.key(k.code, package) {
                    break;
                }
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_views_and_resize() {
        use ratatui::{backend::TestBackend, Terminal};
        let mut app = App::new();
        for width in [30, 56, 84, 110] {
            let mut t = Terminal::new(TestBackend::new(width, 22)).unwrap();
            for (i, title) in SCREENS.iter().enumerate() {
                app.select(i);
                t.draw(|f| app.draw(f)).unwrap();
                let displayed = t
                    .backend()
                    .buffer()
                    .content
                    .iter()
                    .map(|c| c.symbol())
                    .collect::<String>();
                assert!(displayed.contains(title));
            }
        }
        app.select(1);
        app.key(KeyCode::Char('c'), Path::new("."));
        assert!(app.pending.is_some());
        app.key(KeyCode::Esc, Path::new("."));
        assert!(app.pending.is_none());
    }

    #[test]
    fn colors_and_local_benchmark_labels() {
        use ratatui::{backend::TestBackend, Terminal};
        let mut app = App::new();
        app.truecolor = true;
        app.mono = false;
        for (w, h) in [(48, 18), (68, 24), (118, 32), (20, 6)] {
            let mut t = Terminal::new(TestBackend::new(w, h)).unwrap();
            t.draw(|f| app.draw(f)).unwrap();
            assert!(t
                .backend()
                .buffer()
                .content
                .iter()
                .all(|c| !c.symbol().contains('\x1b')));
            if h >= 20 {
                assert!(t
                    .backend()
                    .buffer()
                    .content
                    .iter()
                    .any(|c| c.symbol() == "▀" || c.symbol() == "▄"));
            }
        }
        app.mono = true;
        let mut t = Terminal::new(TestBackend::new(100, 30)).unwrap();
        t.draw(|f| app.draw(f)).unwrap();
        assert!(t
            .backend()
            .buffer()
            .content
            .iter()
            .all(|c| c.fg == Color::Reset && c.bg == Color::Reset));
    }

    /// Save the buffer actually drawn by the interactive terminal when running the explicit Windows smoke.
    #[test]
    #[ignore = "requires an interactive terminal and a private capture directory"]
    fn capture_terminal_frames() {
        let dir =
            std::env::var_os("MANA_TUI_CAPTURE_DIR").expect("explicit private capture directory");
        use std::{io::IsTerminal, path::PathBuf};
        assert!(std::io::stdout().is_terminal() && std::io::stdin().is_terminal());
        let dir = PathBuf::from(dir);
        struct Restore;
        impl Drop for Restore {
            fn drop(&mut self) {
                let _ = ratatui::try_restore();
            }
        }
        let _restore = Restore;
        let mut terminal = ratatui::try_init().unwrap();
        let mut app = App::new();
        for (screen, name) in [(0, "overview"), (6, "benchmark"), (7, "diagnostics")] {
            app.select(screen);
            let frame = terminal.draw(|f| app.draw(f)).unwrap();
            let rgb = |c: Color| match c {
                Color::Rgb(r, g, b) => format!("#{r:02x}{g:02x}{b:02x}"),
                Color::Yellow => "#dab023".to_owned(),
                Color::White => "#ffffff".to_owned(),
                _ => String::new(),
            };
            let cells: Vec<_> = frame
                .buffer
                .content
                .iter()
                .map(|c| (c.symbol(), rgb(c.fg), rgb(c.bg)))
                .collect();
            let capture = serde_json::json!({"width":frame.area.width,"height":frame.area.height,"cells":cells,"terminal":std::env::var_os("WT_SESSION").is_some()});
            std::fs::write(
                dir.join(format!("{name}.json")),
                serde_json::to_vec(&capture).unwrap(),
            )
            .unwrap();
        }
    }
}
