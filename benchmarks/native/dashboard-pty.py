"""Exercise the unpacked CLI in a real Unix terminal and restore its input settings."""
import fcntl
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios
import time

if sys.argv[1] == "--foreground":
    # Keep the controlling session alive until the same terminal modes have been checked.
    before = termios.tcgetattr(0)
    code = subprocess.call([sys.argv[2]])
    # Darwin sets PENDIN when restoring ICANON. A real foreground-shell read
    # processes pending input before we compare every termios field (XNU tty.c).
    print("MANA_FOREGROUND_READY", flush=True)
    if os.read(0, 64) != b"mana-input-probe\n":
        raise AssertionError("foreground input was not restored")
    after = termios.tcgetattr(0)
    if after != before:
        changed = [(i, old, new) for i, (old, new) in enumerate(zip(before, after)) if old != new]
        raise AssertionError(f"terminal modes changed after quit: {changed!r}")
    sys.exit(code)

exe, work = sys.argv[1:]
master, slave = pty.openpty()
def resize(rows, cols):
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
def until(needle):
    buf = b""
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if select.select([master], [], [], 0.2)[0]:
            buf = (buf + os.read(master, 16384))[-262144:]
            if needle in buf:
                return
    raise AssertionError(f"terminal did not display {needle!r}")

def wait_file(path, present):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if os.path.isfile(path) == present:
            return
        if select.select([master], [], [], 0.1)[0]:
            os.read(master, 16384)
    raise AssertionError("activation did not reach expected filesystem state")

resize(30, 104)
env = dict(os.environ, MANA_HOME=os.path.join(work, "proof store"), TERM="xterm-256color")
def claim_tty():
    os.setsid()
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)

child = subprocess.Popen([sys.executable, os.path.abspath(__file__), "--foreground", exe], cwd=os.path.join(work, "project space"), stdin=slave, stdout=slave, stderr=slave, env=env, preexec_fn=claim_tty)
try:
    until(b"MANA GATE")
    os.write(master, b"4")
    until(b"Local o200k")
    guide = os.path.join(work, "project space", "AGENTS.md")
    os.write(master, b"2c\r")
    wait_file(guide, True)
    os.write(master, b"c\r")
    wait_file(guide, False)
    os.write(master, b"7")
    until(b"pilot")
    resize(22, 50)
    until(b"pilot")  # Full repaint at the narrower width before the next key.
    os.write(master, b"q")
    until(b"MANA_FOREGROUND_READY")
    os.write(master, b"mana-input-probe\n")
    # Keep consuming terminal output during the final repaint and terminal restoration.
    tail = b""
    deadline = time.monotonic() + 12
    while child.poll() is None and time.monotonic() < deadline:
        if select.select([master], [], [], 0.1)[0]:
            tail = (tail + os.read(master, 16384))[-8192:]
    status = child.poll()
    if status != 0:
        print(f"foreground supervisor exit={status}; terminal tail={tail[-2500:]!r}", file=sys.stderr)
        if status is None:
            entries = subprocess.check_output(['ps','-ax','-o','pid=,ppid=,pgid=,stat=,comm='], text=True)
            for entry in entries.splitlines():
                fields = entry.split(None, 4)
                if len(fields) >= 4 and fields[2] == str(child.pid):
                    print(entry, file=sys.stderr)
        raise AssertionError('dashboard or terminal restoration failed')
finally:
    if child.poll() is None:
        os.killpg(child.pid, signal.SIGKILL)
        child.wait()
    os.close(master)
    os.close(slave)
