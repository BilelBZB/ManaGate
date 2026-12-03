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
    if termios.tcgetattr(0) != before:
        raise AssertionError("terminal modes changed after quit")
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
    resize(22, 50)
    os.write(master, b"7")
    until(b"pilot")
    os.write(master, b"q")
    # Keep consuming terminal output during the final repaint and terminal restoration.
    deadline = time.monotonic() + 8
    while child.poll() is None and time.monotonic() < deadline:
        if select.select([master], [], [], 0.1)[0]:
            os.read(master, 16384)
    assert child.poll() == 0, 'dashboard did not exit cleanly after quit'
finally:
    if child.poll() is None:
        os.killpg(child.pid, signal.SIGKILL)
        child.wait()
    os.close(master)
    os.close(slave)
