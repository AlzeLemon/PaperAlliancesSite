"""Package the current Windows x64 player build for the website download.

Runs from anywhere; paths are resolved relative to the repository root.
Writes website/downloads/PaperAlliances-Windows-x64.zip and a progress log.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / "Build" / "Current"
OUT_DIR = ROOT / "website" / "downloads"
ZIP_PATH = OUT_DIR / "PaperAlliances-Windows-x64.zip"
LOG_PATH = OUT_DIR / "package.log"

READ_ME = """PAPER ALLIANCES
Windows x64 player - Europa 1901
================================

1. Extract this archive completely. Keep the folder together.
2. Run PaperAlliances.exe.
3. Choose Pass and Play for a local campaign, or Multiplayer for a network campaign.

If Windows SmartScreen appears, only continue if you trust where this build came
from; the executable is not accompanied by a commercial publisher certificate.

PASS AND PLAY
Choose 2-7 cabinets to share one computer. The AI plays the remaining cabinets.
Hand the device over at each handoff screen. Orders are resolved after the last
player submits.

MULTIPLAYER
- Host this computer: open a lobby on TCP port 47777. Players on your network
  can find it under Available lobbies (UDP discovery on 47778).
- Connect via IP: enter the host's IPv4 address and TCP port.
- Dedicated server: enter the server address and invite code for a saved match.
Live sessions use unencrypted TCP. Play with trusted peers.

CONTROLS
- Pan: move the pointer to a window edge, or use WASD.
- Zoom: mouse wheel. Middle-drag also pans. Right-drag rotates the map.
- P switches between the political map and terrain without tints.
- Enter confirms a previewed order or opens phase confirmation.
- Escape goes back or pauses. F1 opens the field guide. R opens Cabinet Radio.
- Ctrl+Z undoes the last draft.

CABINET RADIO
Press R, or open Radio from the in-game menu. The offline catalogue contains
105 recordings across seven country stations, with favourites, filtering and
shuffle.

This archive is the complete Windows x64 build from Build/Current. The
Linux/macOS player builds do not exist in this project yet. The rules
adjudicator bundled with this player is a Windows executable.

For full credits and licences, see the project README and the licence files
inside PaperAlliances_Data/StreamingAssets.
"""

# Extensions that are already compressed; storing them makes packaging much faster.
STORE_EXT = {
    ".ogg", ".jpg", ".jpeg", ".png", ".webp", ".zip", ".gz", ".mp3", ".mp4", ".gz",
}


def human(n: int) -> str:
    return f"{n / (1024 * 1024):.1f} MB"


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if not (BUILD / "PaperAlliances.exe").exists():
        print("ERROR: Build/Current/PaperAlliances.exe not found", file=sys.stderr)
        return 1

    files: list[Path] = [p for p in sorted(BUILD.rglob("*")) if p.is_file()]
    total = sum(p.stat().st_size for p in files)
    started = time.time()

    def log(message: str) -> None:
        line = f"[{time.time() - started:6.1f}s] {message}"
        print(line, flush=True)
        with LOG_PATH.open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")

    LOG_PATH.write_text("", encoding="utf-8")
    log(f"Packaging {len(files)} files, {human(total)} uncompressed")

    tmp_path = ZIP_PATH.with_suffix(".zip.partial")
    if tmp_path.exists():
        tmp_path.unlink()

    with zipfile.ZipFile(
        tmp_path, "w", allowZip64=True, compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as zf:
        # A little orientation note lives alongside the game files.
        zf.writestr("READ_ME_FIRST.txt", READ_ME.encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED)
        for i, path in enumerate(files, 1):
            rel = path.relative_to(BUILD).as_posix()
            compression = zipfile.ZIP_STORED if path.suffix.lower() in STORE_EXT else zipfile.ZIP_DEFLATED
            zf.write(path, "PaperAlliances/" + rel, compress_type=compression, compresslevel=6)
            if i % 25 == 0 or i == len(files):
                size = tmp_path.stat().st_size if tmp_path.exists() else 0
                log(f"{i}/{len(files)}  {rel}  ->  {human(size)} on disk")

    tmp_path.replace(ZIP_PATH)
    log(f"Zip written: {human(ZIP_PATH.stat().st_size)}")

    # SHA-256 for the download card and a sidecar file for independent checks.
    digest = hashlib.sha256()
    with ZIP_PATH.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    sha = digest.hexdigest()
    (OUT_DIR / "PaperAlliances-Windows-x64.zip.sha256").write_text(
        f"{sha}  {ZIP_PATH.name}\n", encoding="utf-8"
    )
    meta = {
        "file": ZIP_PATH.name,
        "bytes": ZIP_PATH.stat().st_size,
        "sha256": sha,
        "source": "Build/Current",
        "packagedUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "fileCount": len(files) + 1,
    }
    (OUT_DIR / "build.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    log(f"SHA-256: {sha}")
    log("DONE")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
