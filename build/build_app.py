"""Build dist/main_app.exe using PyInstaller with the app icon."""

from __future__ import annotations

import os
import subprocess
import sys

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ENTRY_SCRIPT = os.path.join(ROOT_DIR, "build", "main_app.py")
ICON_PATH = os.path.join(ROOT_DIR, "landing", "assets", "icons", "app_icon.ico")
DIST_DIR = os.path.join(ROOT_DIR, "dist")
WORK_DIR = os.path.join(ROOT_DIR, "build", "pyinstaller_work")
SPEC_DIR = os.path.join(ROOT_DIR, "build")


def main() -> int:
    if not os.path.isfile(ENTRY_SCRIPT):
        raise FileNotFoundError(f"Entry script not found: {ENTRY_SCRIPT}")
    if not os.path.isfile(ICON_PATH):
        raise FileNotFoundError(f"App icon not found: {ICON_PATH}")

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--windowed",
        "--name",
        "main_app",
        "--icon",
        ICON_PATH,
        "--distpath",
        DIST_DIR,
        "--workpath",
        WORK_DIR,
        "--specpath",
        SPEC_DIR,
        "--collect-all",
        "webview",
        ENTRY_SCRIPT,
    ]

    print("Running:", " ".join(cmd))
    result = subprocess.run(cmd, cwd=ROOT_DIR)
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
