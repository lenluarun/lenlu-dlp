"""Desktop launcher for LENLU DLP v4.1.3."""

from __future__ import annotations

import ctypes
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser

APP_VERSION = "4.1.3"
DEFAULT_PORT = 3000


def get_app_dir() -> str:
    """Return the root directory containing server.mjs and bundled binaries."""
    if getattr(sys, "frozen", False):
        return os.path.dirname(sys.executable)
    return os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def show_error(title: str, message: str) -> None:
    """Display a native Windows error dialog (or print to stderr)."""
    if sys.platform == "win32":
        ctypes.windll.user32.MessageBoxW(None, message, title, 0x10)
    else:
        print(f"{title}: {message}", file=sys.stderr)


def is_lenlu_running(port: int) -> bool:
    """Return True if a LENLU DLP server is responding on the given port."""
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{port}/api/version", timeout=1.0
        ) as resp:
            return resp.status == 200
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def is_port_free(port: int) -> bool:
    """Return True if TCP port is unbound on localhost."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        return sock.connect_ex(("127.0.0.1", port)) != 0


def find_free_port(preferred: int = DEFAULT_PORT) -> int:
    """Return preferred port if free, otherwise an OS-assigned free port."""
    if is_port_free(preferred):
        return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def prepend_bin_to_path(app_dir: str) -> None:
    """Ensure bundled bin/ tools (node, ffmpeg, yt-dlp) take precedence on PATH."""
    bin_dir = os.path.join(app_dir, "bin")
    parts = [p for p in (bin_dir, app_dir) if os.path.isdir(p)]
    existing = os.environ.get("PATH", "")
    if existing:
        parts.append(existing)
    os.environ["PATH"] = os.pathsep.join(parts)


def find_node_exe(app_dir: str) -> str | None:
    """Locate bundled node.exe or fall back to system node."""
    bundled = os.path.join(app_dir, "bin", "node.exe")
    if os.path.isfile(bundled):
        return bundled
    return shutil.which("node")


def start_server(app_dir: str, node_exe: str, port: int) -> subprocess.Popen:
    """Launch server.mjs in the background without a console window."""
    server_js = os.path.join(app_dir, "server.mjs")
    if not os.path.isfile(server_js):
        raise FileNotFoundError(f"server.mjs not found at: {server_js}")

    env = os.environ.copy()
    env["PORT"] = str(port)

    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    return subprocess.Popen(
        [node_exe, server_js],
        cwd=app_dir,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )


def wait_for_server(port: int, proc: subprocess.Popen, timeout: float = 15.0) -> bool:
    """Wait until the HTTP server responds or the process exits."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            return False
        if is_lenlu_running(port):
            return True
        time.sleep(0.2)
    return False


def open_ui(url: str) -> None:
    """Open the app in a pywebview desktop window, falling back to browser."""
    try:
        import webview

        webview.create_window(
            f"LENLU DLP v{APP_VERSION}",
            url,
            width=1280,
            height=820,
            min_size=(960, 640),
        )
        webview.start()
    except Exception:
        webbrowser.open(url)


def main() -> int:
    app_dir = get_app_dir()
    prepend_bin_to_path(app_dir)

    if is_lenlu_running(DEFAULT_PORT):
        open_ui(f"http://127.0.0.1:{DEFAULT_PORT}/app")
        return 0

    node_exe = find_node_exe(app_dir)
    if not node_exe:
        show_error(
            "LENLU DLP - Missing Runtime",
            "Bundled Node.js runtime (bin/node.exe) was not found.",
        )
        return 1

    port = find_free_port(DEFAULT_PORT)
    try:
        proc = start_server(app_dir, node_exe, port)
    except Exception as exc:
        show_error("LENLU DLP - Startup Error", f"Failed to start server:\n{exc}")
        return 1

    try:
        if not wait_for_server(port, proc):
            show_error(
                "LENLU DLP - Startup Timeout",
                "The local LENLU DLP server failed to start.",
            )
            return 1
        open_ui(f"http://127.0.0.1:{port}/app")
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
