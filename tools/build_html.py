"""Bundle CSS, JS, icons and audio into one fully offline HTML file."""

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


def build() -> Path:
    meta = json.loads((ASSETS / "icons" / "meta.json").read_text(encoding="utf-8"))
    icon_data = {
        item["key"]: data_uri(ASSETS / "icons" / f"{item['key']}.webp", "image/webp")
        for item in meta["icons"]
    }
    bundle = {
        "meta": meta,
        "iconData": icon_data,
        "audio": {
            "bgm": data_uri(ASSETS / "audio" / "bgm.m4a", "audio/mp4"),
            "click": data_uri(ASSETS / "audio" / "click.mp3", "audio/mpeg"),
        },
    }
    assets_js = "window.__JELLY_ASSETS__ = " + json.dumps(bundle, ensure_ascii=False, separators=(",", ":")) + ";"
    template = (SRC / "index.template.html").read_text(encoding="utf-8")
    css = (SRC / "styles.css").read_text(encoding="utf-8")
    js = (SRC / "game.js").read_text(encoding="utf-8")
    for token in ("/*__STYLES__*/", "/*__ASSETS__*/", "/*__GAME__*/"):
        if token not in template:
            raise RuntimeError(f"missing token {token}")
    html = (
        template.replace("/*__STYLES__*/", css)
        .replace("/*__ASSETS__*/", assets_js)
        .replace("/*__GAME__*/", js)
    )
    DIST.mkdir(exist_ok=True)
    index = DIST / "index.html"
    index.write_text(html, encoding="utf-8", newline="\n")
    named = DIST / "兔兔果冻棋.html"
    shutil.copyfile(index, named)
    # GitHub Pages entry (serve from the repository root on the main branch).
    shutil.copyfile(index, ROOT / "index.html")
    (ROOT / ".nojekyll").write_text("", encoding="utf-8")
    print(f"built {named} ({named.stat().st_size / 1024 / 1024:.2f} MB)")
    return named


if __name__ == "__main__":
    build()
