"""Build the offline game assets from the user's local downloads.

Every picture is center-cropped to a square, colour-tuned for tiny screens,
resized to 256 px, and given a soft, rounded alpha feather before being saved
as a lightweight WebP.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps


ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parent
ICON_SOURCE = Path(r"F:\下载\图标素材库")
DOWNLOAD = Path(r"F:\下载")
BGM_NAME = "Bilibili BV1HP4y1C7Lc · 5.いつも何度でも - bibz.me - 音质.m4a"
SFX_NAME = "像果冻一样变出来_爱给网_aigei_com.mp3"

ICON_SPECS = [
    # key, source filename, label, jelly shell palette [base, light, deep]
    ("whale", "747738344430682912.jpg", "蓝鲸", ["#53c4ee", "#a8efff", "#1e79aa"]),
    ("boba", "759278818477038310.jpg", "草莓波波", ["#f27fa8", "#ffc3d9", "#a43c66"]),
    ("mushroom", "759278818477183342.jpg", "蘑菇", ["#d99a62", "#ffe0bb", "#8d5632"]),
    ("cool", "Just the facts M'aam.jpg", "墨镜", ["#9390f2", "#d7d3ff", "#5140ab"]),
    ("bow", "1131810950141032302.jpg", "蝴蝶结", ["#ff98a7", "#ffd0d5", "#b94b60"]),
    ("carrot", "759278818476202593.jpg", "胡萝卜", ["#ffb347", "#ffe2a1", "#b66919"]),
    ("wink", "759278818477038318.jpg", "眨眼", ["#f4db63", "#fff6b5", "#a68620"]),
    ("dwarf", "baby bunny.jpg", "小灰兔", ["#c4a2ee", "#ebd9ff", "#7750a6"]),
    ("scarf", "กระต่ายใส่เเวน.jpg", "蓝围巾", ["#64d5bb", "#baf5e8", "#268a76"]),
    # The three earlier story pictures, now brought into the full set.
    ("doodle", "1142436630521507233.jpg", "涂鸦兔", ["#ffa6c9", "#ffe0ee", "#b85883"]),
    ("lilac", "759278818476795092.jpg", "紫帽兔", ["#b391d6", "#ecdcff", "#72509a"]),
    ("marshmallow", "759278818477038312.jpg", "棉花糖", ["#efd3a4", "#fff4db", "#ad8251"]),
    # New pictures added for the expanded 15 × 15 challenge.
    ("bluebow", "1028509633680172003.jpg", "蓝蝴蝶结", ["#55d6e7", "#bcffff", "#187e98"]),
    ("pawup", "1098737640386544370.jpg", "举爪爪", ["#a7b9e8", "#e5e9ff", "#596a99"]),
    ("strawberry", "1103663452472500408.jpg", "草莓兔", ["#ff6b80", "#ffd1d7", "#ad3148"]),
    ("blep", "604960162494922847.jpg", "吐舌头", ["#f68fd7", "#ffd5f3", "#a64a87"]),
    ("pillow", "727401777362992565.jpg", "糯米团", ["#9cc47d", "#dff5c6", "#567a41"]),
    ("berryroll", "759278818476688808.jpg", "莓莓卷", ["#e5b562", "#ffedc0", "#8d5d27"]),
]

TUTORIAL_KEYS = ["whale", "boba", "mushroom", "cool"]
ICON_SIZE = 256


def feather_mask(size: int = ICON_SIZE) -> Image.Image:
    """Rounded-square alpha mask with a genuinely feathered rim."""
    inset, radius, blur = 5, 56, 4.2
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle(
        [inset, inset, size - inset - 1, size - inset - 1],
        radius=radius,
        fill=255,
    )
    return mask.filter(ImageFilter.GaussianBlur(blur))


def process_icon(source: Path) -> Image.Image:
    with Image.open(source) as opened:
        im = ImageOps.exif_transpose(opened).convert("RGB")
        # Exact center-crop before the uniform resize.
        im = ImageOps.fit(im, (ICON_SIZE, ICON_SIZE), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
        im = ImageEnhance.Color(im).enhance(1.1)
        im = ImageEnhance.Contrast(im).enhance(1.045)
        im = ImageEnhance.Sharpness(im).enhance(1.12)
        im = im.convert("RGBA")
        im.putalpha(feather_mask(ICON_SIZE))
        return im


def make_contact_sheet(icons: list[dict]) -> None:
    cols, cell_w, cell_h = 6, 248, 254
    rows = (len(icons) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cell_w, rows * cell_h), "#073f47")
    draw = ImageDraw.Draw(sheet)
    try:
        title_font = ImageFont.truetype(r"C:\Windows\Fonts\msyhbd.ttc", 17)
        small_font = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 13)
    except OSError:
        title_font = small_font = ImageFont.load_default()
    for index, item in enumerate(icons):
        cx = (index % cols) * cell_w
        cy = (index // cols) * cell_h
        base, light, deep = item["palette"]
        # A miniature version of the jelly shell used in the game.
        tile = 148
        x, y = cx + (cell_w - tile) // 2, cy + 12
        draw.rounded_rectangle((x, y + 7, x + tile, y + tile + 7), radius=38, fill=deep)
        draw.rounded_rectangle((x, y, x + tile, y + tile), radius=38, fill=base)
        draw.ellipse((x + 15, y + 10, x + tile - 30, y + 58), fill=light)
        with Image.open(ROOT / "assets" / "icons" / f"{item['key']}.webp") as icon:
            icon = icon.resize((118, 118), Image.Resampling.LANCZOS)
            # White picture-window frame, then the feathered photo.
            px, py = x + 15, y + 15
            draw.rounded_rectangle((px - 3, py - 3, px + 121, py + 121), radius=35, fill="#ffffff")
            sheet.paste(icon, (px, py), icon)
        # Tiny highlight on the rim.
        draw.arc((x + 14, y + 12, x + 86, y + 70), 196, 256, fill="#ffffff", width=4)
        name = f"{index + 1:02d}  {item['label']}  ·  {item['key']}"
        draw.text((cx + 16, cy + 174), name, font=title_font, fill="#ecfff8")
        draw.text((cx + 16, cy + 203), "center crop · 256 × 256 · WebP", font=small_font, fill="#8ec8c3")
        draw.text((cx + 16, cy + 223), "圆角 56px · 羽化 4.2px · 白描边", font=small_font, fill="#67a8a7")
    sheet.save(ROOT / "preview" / "icon-tiles.jpg", quality=92)


def main() -> None:
    sources_on_disk = {
        p.name for p in ICON_SOURCE.iterdir()
        if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}
    }
    configured = {spec[1] for spec in ICON_SPECS}
    missing = sources_on_disk - configured
    stale = configured - sources_on_disk
    if missing or stale:
        raise RuntimeError(f"icon coverage mismatch; unconfigured={sorted(missing)}, missing={sorted(stale)}")
    if len(ICON_SPECS) != len(configured):
        raise RuntimeError("duplicate source image in ICON_SPECS")
    icons = []
    for key, filename, label, palette in ICON_SPECS:
        source = ICON_SOURCE / filename
        if not source.exists():
            raise FileNotFoundError(source)
        processed = process_icon(source)
        processed.save(ROOT / "assets" / "icons" / f"{key}.webp", "WEBP", quality=90, method=6)
        icons.append({"key": key, "label": label, "source": filename, "palette": palette})
        print(f"icon {key:<9} <- {filename}")
    (ROOT / "assets" / "icons" / "meta.json").write_text(
        json.dumps({"tutorial": TUTORIAL_KEYS, "icons": icons}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    # Copy the two supplied sounds so the build is reproducible even if the
    # original downloads move. They are embedded in the final HTML.
    shutil.copyfile(DOWNLOAD / BGM_NAME, ROOT / "assets" / "audio" / "bgm.m4a")
    shutil.copyfile(DOWNLOAD / SFX_NAME, ROOT / "assets" / "audio" / "click.mp3")
    make_contact_sheet(icons)
    print("done ->", ROOT / "assets")


if __name__ == "__main__":
    main()
