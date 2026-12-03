mod data;
use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use data::Snapshot;
use ratatui::{
    layout::{Constraint, Layout, Margin},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::{Block, Paragraph, Wrap},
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
    "Settings & Doctor",
];
const BG: Color = Color::Rgb(15, 19, 25);
const PANEL: Color = Color::Rgb(24, 30, 39);
const MUTED: Color = Color::Rgb(160, 174, 191);
const INK: Color = Color::Rgb(230, 237, 243);
const ACCENT: Color = Color::Rgb(100, 224, 193);
fn safe(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(220).collect()
}

struct App {
    snapshot: Snapshot,
    screen: usize,
    scroll: u16,
    message: String,
    pending: Option<(usize, bool)>,
}
impl App {
    fn new() -> Self {
        Self {
            snapshot: Snapshot::load(),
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
        let [header, content, footer] = Layout::vertical([
            Constraint::Length(2),
            Constraint::Min(1),
            Constraint::Length(2),
        ])
        .areas(size.inner(Margin::new(1, 0)));
        let brand = Line::from(vec![
            Span::styled(
                " MANA GATE ",
                Style::default()
                    .fg(BG)
                    .bg(ACCENT)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(
                format!("  {}", safe(&self.snapshot.project)),
                Style::default().fg(MUTED),
            ),
        ]);
        f.render_widget(Paragraph::new(brand), header);
        let body = if size.width >= 78 {
            let [side, gap, body] = Layout::horizontal([
                Constraint::Length(23),
                Constraint::Length(1),
                Constraint::Min(1),
            ])
            .areas(content);
            let _ = gap;
            f.render_widget(Block::default().style(Style::default().bg(PANEL)), side);
            let menu = SCREENS
                .iter()
                .enumerate()
                .map(|(i, name)| {
                    let style = if i == self.screen {
                        Style::default().fg(ACCENT).add_modifier(Modifier::BOLD)
                    } else {
                        Style::default().fg(MUTED)
                    };
                    Line::styled(
                        format!(
                            "{} {}  {name}",
                            if i == self.screen { "▸" } else { " " },
                            i + 1
                        ),
                        style,
                    )
                })
                .collect::<Vec<_>>();
            f.render_widget(Paragraph::new(menu), side.inner(Margin::new(1, 1)));
            body
        } else {
            content
        };
        f.render_widget(Block::default().style(Style::default().bg(PANEL)), body);
        let [title, values] = Layout::vertical([Constraint::Length(2), Constraint::Min(1)])
            .areas(body.inner(Margin::new(1, 1)));
        f.render_widget(
            Paragraph::new(SCREENS[self.screen])
                .style(Style::default().fg(ACCENT).add_modifier(Modifier::BOLD)),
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
            "← →  views   1–8  jump   ↑ ↓  scroll   r  refresh   q  quit"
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
                let mut node = Command::new("node");
                node.arg(package.join("dist/cli/index.js"))
                    .arg(if enable { "activate" } else { "deactivate" })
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
        for width in [30, 110] {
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
}
