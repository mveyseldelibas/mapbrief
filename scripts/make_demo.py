"""Assemble the README demo (GIF + MP4) from real screenshots made by scripts/shots.mjs.

    python scripts/make_demo.py docs/frames docs/images/demo.gif docs/demo.mp4

Needs Pillow and imageio-ffmpeg (pip install pillow imageio-ffmpeg).
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

frames_dir = Path(sys.argv[1])
gif_out = Path(sys.argv[2])
mp4_out = Path(sys.argv[3]) if len(sys.argv) > 3 else None
W, H = 1280, 760


def font(size: int, bold: bool = False):
    for name in ("segoeuib.ttf" if bold else "segoeui.ttf", "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def caption(im: Image.Image, text: str) -> Image.Image:
    im = im.convert("RGB").copy()
    d = ImageDraw.Draw(im, "RGBA")
    f = font(30, True)
    w = d.textlength(text, font=f)
    d.rounded_rectangle([(W - w) / 2 - 24, H - 84, (W + w) / 2 + 24, H - 28], radius=16, fill=(20, 28, 40, 225))
    d.text((W / 2, H - 56), text, font=f, fill=(255, 255, 255), anchor="mm")
    return im


def phone(name: str, text: str) -> Image.Image:
    shot = Image.open(frames_dir / name).convert("RGB")
    bg = Image.new("RGB", (W, H), (232, 237, 244))
    h = H - 40
    w = int(shot.width * h / shot.height)
    shot = shot.resize((w, h), Image.LANCZOS)
    d = ImageDraw.Draw(bg)
    x = (W - w) // 2
    d.rounded_rectangle([x - 12, 8, x + w + 12, H - 8], radius=34, fill=(25, 30, 38))
    bg.paste(shot, (x, 20))
    d.text((60, H // 2 - 60), "Opened on a phone", font=font(40, True), fill=(26, 111, 212))
    d.text((60, H // 2 - 6), "Offline. No app. No account.", font=font(32), fill=(40, 50, 64))
    return caption(bg, text)


seq = [
    (Image.open(frames_dir / "p1.png"), "1. Drop a file (nothing is uploaded)", 2200),
    (Image.open(frames_dir / "p2.png"), "2. Pick colour and title, see the preview", 2600),
    (Image.open(frames_dir / "p3.png"), "3. Choose which columns go into the file", 2600),
    (phone("m1.png", "4. Download one .html file, send it"), "", 2400),
    (phone("m2.png", "Search works offline"), "", 2200),
    (phone("m3.png", "Tap for details"), "", 3000),
]
imgs = []
for im, text, ms in seq:
    im = im.convert("RGB")
    if text:
        im = caption(im, text)
    imgs.append((im.resize((W, H)), ms))

# GIF: 960 px wide, adaptive palette
gif_frames = [im.resize((960, int(H * 960 / W)), Image.LANCZOS).convert("P", palette=Image.ADAPTIVE, colors=128) for im, _ in imgs]
gif_out.parent.mkdir(parents=True, exist_ok=True)
gif_frames[0].save(gif_out, save_all=True, append_images=gif_frames[1:], duration=[ms for _, ms in imgs], loop=0, optimize=True)
print("gif", gif_out, round(gif_out.stat().st_size / 1024), "KB")

if mp4_out:
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    with tempfile.TemporaryDirectory() as td:
        n = 0
        for im, ms in imgs:
            for _ in range(max(1, round(ms / 1000 * 10))):
                im.save(Path(td) / f"f{n:04d}.png")
                n += 1
        subprocess.run([ff, "-y", "-loglevel", "error", "-framerate", "10", "-i", str(Path(td) / "f%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26", str(mp4_out)], check=True)
    print("mp4", mp4_out, round(mp4_out.stat().st_size / 1024), "KB")
