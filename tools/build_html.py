"""Bundle the game twice: a lightweight online build and a single-file offline build.

Both builds embed every icon (and the short click SFX). The online build keeps
the 1.8 MB BGM as a separate low-priority asset that the game downloads in the
background after the first paint. The offline build embeds the BGM too so its
single HTML file can still be played with no accompanying files.
"""

from __future__ import annotations

import base64
import json
import shutil
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
ASSETS = ROOT / "assets"
DIST = ROOT / "dist"


def data_uri(path: Path, mime: str) -> str:
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def make_html(embed_bgm: bool, mode: str) -> str:
    meta = json.loads((ASSETS / "icons" / "meta.json").read_text(encoding="utf-8"))
    icon_data = {
        item["key"]: data_uri(ASSETS / "icons" / f"{item['key']}.webp", "image/webp")
        for item in meta["icons"]
    }
    bgm_value = data_uri(ASSETS / "audio" / "bgm.m4a", "audio/mp4") if embed_bgm else "assets/audio/bgm.m4a"
    bundle = {
        "meta": meta,
        "iconData": icon_data,
        "audio": {
            "bgm": bgm_value,
            "click": data_uri(ASSETS / "audio" / "click.mp3", "audio/mpeg"),
        },
        "mode": mode,
    }
    assets_js = "window.__JELLY_ASSETS__ = " + json.dumps(bundle, ensure_ascii=False, separators=(",", ":")) + ";"
    template = (SRC / "index.template.html").read_text(encoding="utf-8")
    css = (SRC / "styles.css").read_text(encoding="utf-8")
    js = (SRC / "game.js").read_text(encoding="utf-8")
    for token in ("/*__STYLES__*/", "/*__ASSETS__*/", "/*__GAME__*/"):
        if token not in template:
            raise RuntimeError(f"missing token {token}")
    return (
        template.replace("/*__STYLES__*/", css)
        .replace("/*__ASSETS__*/", assets_js)
        .replace("/*__GAME__*/", js)
    )


def build() -> Path:
    offline_html = make_html(embed_bgm=True, mode="offline")
    DIST.mkdir(exist_ok=True)
    index = DIST / "index.html"
    index.write_text(offline_html, encoding="utf-8", newline="\n")
    named = DIST / "兔兔果冻棋.html"
    shutil.copyfile(index, named)

    # GitHub Pages entry: lightweight first load; the BGM is fetched in the
    # background from assets/audio/bgm.m4a after the interface has painted.
    online_html = make_html(embed_bgm=False, mode="online")
    (ROOT / "index.html").write_text(online_html, encoding="utf-8", newline="\n")
    (ROOT / ".nojekyll").write_text("", encoding="utf-8")
    print(
        f"built online {ROOT / 'index.html'} ({len(online_html.encode('utf-8')) / 1024:.0f} KB) · "
        f"offline {named} ({named.stat().st_size / 1024 / 1024:.2f} MB)"
    )
    return named


if __name__ == "__main__":
    build()
