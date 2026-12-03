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

resize(30, 104)
before = termios.tcgetattr(slave)
env = dict(os.environ, MANA_HOME=os.path.join(work, "proof store"), TERM="xterm-256color")
child = subprocess.Popen([exe], cwd=os.path.join(work, "project space"), stdin=slave, stdout=slave, stderr=slave, env=env, start_new_session=True)
try:
    until(b"MANA GATE")
    os.write(master, b"4")
    until(b"Local o200k")
    os.write(master, b"2")
    until(b"Codex minimal")
    os.write(master, b"c")
    until(b"confirm")
    os.write(master, b"\r")
    until(b"activated")
    guide = os.path.join(work, "project space", "AGENTS.md")
    assert os.path.isfile(guide)
    os.write(master, b"c")
    until(b"confirm")
    os.write(master, b"\r")
    until(b"deactivated")
    assert not os.path.exists(guide)
    resize(22, 50)
    os.kill(child.pid, signal.SIGWINCH)
    os.write(master, b"7")
    until(b"Historical Sol")
    os.write(master, b"q")
    assert child.wait(timeout=8) == 0
    assert termios.tcgetattr(slave) == before, "terminal modes changed after quit"
finally:
    if child.poll() is None:
        child.kill()
        child.wait()
    os.close(master)
    os.close(slave)
