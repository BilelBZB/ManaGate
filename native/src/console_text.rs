//! Decoding of command output that is not UTF-8 (Windows console code pages).
//!
//! Windows programs that write through the console (cmd.exe built-ins, `mvn.cmd`, many native
//! tools) emit text in the console's code page — 850 on a French OEM console, so `Accès refusé.`
//! arrives as `Acc\x8As refus\x82.`. Decoding it as UTF-8 stored `Acc�s refus�.`: the evidence lost
//! its letters for good. Here, line by line:
//! - a line that is valid UTF-8 is kept exactly (UTF-8 output is never altered);
//! - an invalid line is decoded with the active code page, then redacted like any other line;
//! - without an active code page (Linux, macOS, a UTF-8 console) nothing changes: the existing
//!   lossy UTF-8 path is used, byte for byte as before.
//!
//! Active code page: `MANA_OUTPUT_CODEPAGE` when set to a number (diagnosis and tests), else on
//! Windows the console output code page (`GetConsoleOutputCP`), or the OEM code page
//! (`GetOEMCP`) when the process has no console; 65001 (UTF-8) means none. Windows decodes through
//! `MultiByteToWideChar`; code pages 437 and 850 also have built-in tables, used on every platform
//! (tests) and as a fallback. A line that still cannot be decoded falls back to lossy UTF-8.

/// Code page 437 (US OEM), bytes 0x80 to 0xFF.
const CP437_HIGH: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u{00A0}";
/// Code page 850 (Western European OEM), bytes 0x80 to 0xFF.
const CP850_HIGH: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u{00AD}±‗¾¶§÷¸°¨·¹³²■\u{00A0}";

/// The code page to decode non-UTF-8 output with, if any.
pub fn active_code_page() -> Option<u32> {
    if let Ok(text) = std::env::var("MANA_OUTPUT_CODEPAGE") {
        return text
            .trim()
            .parse::<u32>()
            .ok()
            .filter(|cp| *cp != 65001 && *cp != 0);
    }
    platform_code_page()
}

#[cfg(windows)]
fn platform_code_page() -> Option<u32> {
    // SAFETY: both functions take no argument and only read process or system state.
    let console = unsafe { windows_sys::Win32::System::Console::GetConsoleOutputCP() };
    let cp = if console != 0 {
        console
    } else {
        unsafe { windows_sys::Win32::Globalization::GetOEMCP() }
    };
    Some(cp).filter(|cp| *cp != 65001 && *cp != 0)
}

#[cfg(not(windows))]
fn platform_code_page() -> Option<u32> {
    None
}

fn table_decode(bytes: &[u8], high: &str) -> String {
    let table: Vec<char> = high.chars().collect();
    bytes
        .iter()
        .map(|b| {
            if *b < 0x80 {
                *b as char
            } else {
                table[(*b - 0x80) as usize]
            }
        })
        .collect()
}

#[cfg(windows)]
fn system_decode(bytes: &[u8], cp: u32) -> Option<String> {
    use windows_sys::Win32::Globalization::{MultiByteToWideChar, MB_ERR_INVALID_CHARS};
    let len = i32::try_from(bytes.len()).ok()?;
    if len == 0 {
        return Some(String::new());
    }
    // SAFETY: the input pointer and length describe `bytes`; the first call only measures, the
    // second writes at most `wide.len()` UTF-16 units into `wide`.
    let needed = unsafe {
        MultiByteToWideChar(
            cp,
            MB_ERR_INVALID_CHARS,
            bytes.as_ptr(),
            len,
            std::ptr::null_mut(),
            0,
        )
    };
    if needed <= 0 {
        return None;
    }
    let mut wide = vec![0u16; needed as usize];
    let written = unsafe {
        MultiByteToWideChar(
            cp,
            MB_ERR_INVALID_CHARS,
            bytes.as_ptr(),
            len,
            wide.as_mut_ptr(),
            needed,
        )
    };
    if written <= 0 {
        return None;
    }
    String::from_utf16(&wide[..written as usize]).ok()
}

#[cfg(not(windows))]
fn system_decode(_bytes: &[u8], _cp: u32) -> Option<String> {
    None
}

/// One line (with its end of line, if any) as text: unchanged when valid UTF-8, else decoded
/// with `cp`, else lossy UTF-8.
pub fn decode_line(bytes: &[u8], cp: u32) -> String {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_owned();
    }
    if let Some(text) = system_decode(bytes, cp) {
        return text;
    }
    match cp {
        437 => table_decode(bytes, CP437_HIGH),
        850 => table_decode(bytes, CP850_HIGH),
        _ => String::from_utf8_lossy(bytes).into_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tables_cover_the_upper_half() {
        assert_eq!(CP437_HIGH.chars().count(), 128);
        assert_eq!(CP850_HIGH.chars().count(), 128);
    }

    #[test]
    fn oem_lines_are_decoded_and_utf8_lines_kept() {
        // The exact bytes Codex recorded from mvn.cmd on a French Windows console.
        let oem = [
            0x41, 0x63, 0x63, 0x8a, 0x73, 0x20, 0x72, 0x65, 0x66, 0x75, 0x73, 0x82, 0x2e, 0x0d,
            0x0a,
        ];
        assert_eq!(decode_line(&oem, 850), "Accès refusé.\r\n");
        assert_eq!(
            decode_line("déjà UTF-8 ✓\n".as_bytes(), 850),
            "déjà UTF-8 ✓\n"
        );
        assert_eq!(decode_line(&[0x82, 0x0a], 437), "é\n");
    }

    #[test]
    fn unresolved_code_page_falls_back_to_lossy_utf8() {
        let cp = u32::MAX;
        // Verify rejection in the actual decoder before asserting the fallback. In
        // particular, 1 is a Windows alias (CP_OEMCP), even if not an installed page.
        assert_eq!(system_decode(b"A", cp), None);
        assert_eq!(system_decode(b"A\xff\n", cp), None);
        assert_eq!(decode_line(b"A\xff\n", cp), "A\u{FFFD}\n");
    }

    #[cfg(windows)]
    #[test]
    fn windows_oem_alias_and_explicit_ansi_page() {
        use windows_sys::Win32::Globalization::{GetOEMCP, CP_OEMCP};
        // SAFETY: GetOEMCP only reads the system OEM page. Its value depends on
        // Windows locale, so do not assume 0xff is a non-breaking space everywhere.
        let oem = unsafe { GetOEMCP() };
        assert_eq!(CP_OEMCP, 1);
        assert_eq!(system_decode(b"A", CP_OEMCP).as_deref(), Some("A"));
        assert_eq!(
            system_decode(b"A\xff\n", CP_OEMCP),
            system_decode(b"A\xff\n", oem)
        );
        assert_eq!(
            decode_line(b"Acc\xe8s refus\xe9.\r\n", 1252),
            "Accès refusé.\r\n"
        );
    }
}
