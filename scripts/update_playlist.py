#!/usr/bin/env python3
"""Generate a deterministic playlist from music files, optionally using ffprobe."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
MUSIC = ROOT / "music"

def metadata(path):
    if not shutil.which("ffprobe"):
        return {}
    try:
        result = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries",
             "format=duration:format_tags=title,artist", "-of", "json", str(path)],
            capture_output=True, text=True, check=True, timeout=30)
        return json.loads(result.stdout).get("format", {})
    except (OSError, ValueError, subprocess.SubprocessError):
        return {}

def main():
    tracks = []
    for path in sorted(MUSIC.rglob("*"), key=lambda p: (str(p).casefold(), str(p))):
        if not path.is_file() or path.suffix.lower() != ".mp3":
            continue
        relative = path.relative_to(ROOT).as_posix()
        info = metadata(path)
        tags = {key.lower(): value for key, value in info.get("tags", {}).items()}
        track = {
            "id": hashlib.sha256(relative.encode()).hexdigest()[:32],
            "title": tags.get("title", "").strip() or path.stem,
            "url": quote(relative, safe="/"),
            "bytes": path.stat().st_size,
        }
        if tags.get("artist", "").strip():
            track["artist"] = tags["artist"].strip()
        try:
            duration = float(info.get("duration", 0))
            if 0 < duration < float("inf"):
                track["duration"] = round(duration, 3)
        except (ValueError, TypeError):
            pass
        tracks.append(track)
    output = ROOT / "playlist.json"
    output.write_text(json.dumps(tracks, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(tracks)} tracks, {sum(t['bytes'] for t in tracks):,} bytes, "
          f"{sum(t.get('duration', 0) for t in tracks)/3600:.2f} hours")

if __name__ == "__main__":
    main()
