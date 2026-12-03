//! Open the two-channel proof once, when an explicit request, spill or selected representation needs it.
use crate::proof::{Channel, Pending};
use std::io::{self, Write};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

struct Slots {
    ticket: Mutex<Option<Pending>>,
    channels: [Mutex<Option<Channel>>; 2],
}
pub struct Reservation<'a> {
    root: Option<&'a Path>,
    session: &'a str,
    id: &'a str,
    deadline: Instant,
    slots: OnceLock<Option<Slots>>,
}
impl<'a> Reservation<'a> {
    pub fn new(root: Option<&'a Path>, session: &'a str, id: &'a str, deadline: Instant) -> Self {
        Self {
            root,
            session,
            id,
            deadline,
            slots: OnceLock::new(),
        }
    }
    pub fn take(&self, which: usize) -> Option<Channel> {
        let slots = self
            .slots
            .get_or_init(|| {
                let (ticket, left, right) =
                    Pending::open(self.root?, self.session, self.id, self.deadline).ok()?;
                Some(Slots {
                    ticket: Mutex::new(Some(ticket)),
                    channels: [Mutex::new(Some(left)), Mutex::new(Some(right))],
                })
            })
            .as_ref()?;
        slots.channels[which].lock().ok()?.take()
    }
    pub fn ticket(&self) -> Option<Pending> {
        self.slots.get()?.as_ref()?.ticket.lock().ok()?.take()
    }
}
/// Capture writes here only when its in-memory identity must be forwarded.
pub struct Overflow<'a, W> {
    pub output: W,
    pub reservation: Option<(&'a Reservation<'a>, usize)>,
    pub channel: Option<Channel>,
}
impl<W: Write> Write for Overflow<'_, W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.is_empty() {
            return Ok(0);
        }
        if let Some((reservation, which)) = self.reservation.take() {
            self.channel = reservation.take(which);
        }
        let n = self.output.write(bytes)?;
        if let Some(channel) = self.channel.as_mut() {
            channel.record(&bytes[..n]);
        }
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.output.flush()
    }
}
