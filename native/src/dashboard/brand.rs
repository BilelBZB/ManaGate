//! The official terminal artwork is embedded once. Rendering never writes raw escape sequences.
use ratatui::{
    layout::Rect,
    style::{Color, Style},
    widgets::{Block, Paragraph},
    Frame,
};
use serde::Deserialize;
use std::sync::OnceLock;

pub(super) const BG: Color = Color::Rgb(19, 23, 12);
pub(super) const PANEL: Color = Color::Rgb(29, 34, 20);
pub(super) const MUTED: Color = Color::Rgb(190, 195, 164);
pub(super) const INK: Color = Color::Rgb(245, 241, 235);
pub(super) const ACCENT: Color = Color::Rgb(241, 211, 79);
pub(super) const OLIVE: Color = Color::Rgb(45, 57, 14);
const ASCII: &str = include_str!("../../../assets/branding/terminal/logo-ascii.txt");
#[derive(Deserialize)]
struct Cell {
    top: Option<[u8; 3]>,
    bottom: Option<[u8; 3]>,
}
#[derive(Deserialize)]
struct Art {
    cells: Vec<Vec<Cell>>,
}

/// Decode only the fixed RGB/reset SGR subset in the shipped compact asset.
fn compact_logo() -> &'static Vec<Vec<(char, Color, Color)>> {
    static DATA: OnceLock<Vec<Vec<(char, Color, Color)>>> = OnceLock::new();
    DATA.get_or_init(|| {
        include_str!("../../../assets/branding/terminal/logo-compact.ansi")
            .lines()
            .map(|line| {
                let mut chars = line.chars();
                let mut cells = Vec::new();
                let (mut fg, mut bg) = (INK, PANEL);
                while let Some(c) = chars.next() {
                    if c == '\x1b' {
                        if chars.next() != Some('[') {
                            break;
                        }
                        let code = chars.by_ref().take_while(|c| *c != 'm').collect::<String>();
                        let values = code
                            .split(';')
                            .filter_map(|s| s.parse::<u8>().ok())
                            .collect::<Vec<_>>();
                        match values.as_slice() {
                            [0] => {
                                fg = INK;
                                bg = PANEL
                            }
                            [38, 2, r, g, b] => fg = Color::Rgb(*r, *g, *b),
                            [48, 2, r, g, b] => bg = Color::Rgb(*r, *g, *b),
                            _ => {}
                        }
                    } else if cells.len() < 7 {
                        cells.push((c, fg, bg));
                    } else {
                        break;
                    }
                }
                cells
            })
            .collect()
    })
}
/// Render the supplied RGB artwork or its authored compact variant.
pub(super) fn draw(f: &mut Frame, rect: Rect, color: bool, compact: bool) {
    if !color {
        if !compact {
            f.render_widget(
                Paragraph::new(ASCII.lines().take(8).collect::<Vec<_>>().join("\n")),
                rect,
            );
        }
        return;
    }
    if compact {
        for (y, line) in compact_logo().iter().take(rect.height as usize).enumerate() {
            for (x, (glyph, fg, bg)) in line.iter().take(rect.width as usize).enumerate() {
                f.buffer_mut()[(rect.x + x as u16, rect.y + y as u16)]
                    .set_char(*glyph)
                    .set_style(Style::default().fg(*fg).bg(*bg));
            }
        }
        return;
    }
    static LOGO: OnceLock<Art> = OnceLock::new();
    let logo = LOGO.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../../assets/branding/terminal/logo-cells.json"
        ))
        .expect("validated brand artwork")
    });
    let (w, h) = (15u16, 10u16);
    let rgb = |v: [u8; 3]| Color::Rgb(v[0], v[1], v[2]);
    for y in 0..h.min(rect.height) {
        for x in 0..w.min(rect.width) {
            let line = &logo.cells[y as usize * logo.cells.len() / h as usize];
            let c = &line[x as usize * line.len() / w as usize];
            let (glyph, fg, bg) = match (c.top, c.bottom) {
                (Some(a), Some(b)) => ("▀", rgb(a), rgb(b)),
                (Some(a), None) => ("▀", rgb(a), PANEL),
                (None, Some(b)) => ("▄", rgb(b), PANEL),
                (None, None) => (" ", INK, PANEL),
            };
            f.buffer_mut()[(rect.x + x, rect.y + y)]
                .set_symbol(glyph)
                .set_style(Style::default().fg(fg).bg(bg));
        }
    }
}

pub(super) fn panel(f: &mut Frame, area: Rect) {
    f.render_widget(
        Block::default().style(Style::default().bg(PANEL).fg(INK)),
        area,
    );
}
