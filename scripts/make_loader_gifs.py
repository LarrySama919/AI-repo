"""Builds the page-transition mascot GIFs (running + waving) from the idle GIF art.

Run:  python scripts/make_loader_gifs.py
Outputs: frontend/landing/assets/loader-run.gif, loader-wave.gif
The run cycle is assembled from cut-out parts: the body hops, leans and squashes while
the two feet are animated separately in an alternating stride, with speed lines trailing.
"""
import math
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "frontend/User/assets/skinwise-nav-pet-idle.gif"
OUT = ROOT / "frontend/landing/assets"
W, H = 300, 230            # output canvas
SC = 0.5                   # source -> output scale (mascot ~150x196)
SS = 3                     # supersample factor
FEET_Y = 358               # source row where the feet start
FEET_TOP = 358             # feet pieces start at the cut line and travel with the body
LEFT_FOOT = (88, 152)      # source x ranges of the feet
RIGHT_FOOT = (168, 232)


def load(i):
    im = Image.open(SRC)
    im.seek(i)
    return im.convert("RGBA")


def split_parts(frame):
    body = frame.copy()
    clear = Image.new("RGBA", (1, 1), (0, 0, 0, 0))
    feet = []
    for x0, x1 in (LEFT_FOOT, RIGHT_FOOT):
        piece = Image.new("RGBA", frame.size, (0, 0, 0, 0))
        region = frame.crop((x0, FEET_TOP, x1, frame.height))
        piece.paste(region, (x0, FEET_TOP))
        feet.append(piece)
        body.paste(Image.new("RGBA", (x1 - x0, frame.height - FEET_Y), (0, 0, 0, 0)), (x0, FEET_Y))
        body.paste(Image.new("RGBA", (x1 - x0, 9), (10, 14, 10, 255)), (x0, FEET_Y))  # keeps a solid outline under the base
    return body, feet


def place(canvas, layer, dx, dy, scale_x=1.0, scale_y=1.0, rot=0.0, pivot=None):
    """Composite `layer` (source-sized) onto the supersampled canvas."""
    w, h = layer.size
    k = SC * SS
    img = layer.resize((int(w * k * scale_x), int(h * k * scale_y)), Image.LANCZOS)
    if rot:
        img = img.rotate(rot, resample=Image.BICUBIC, expand=True, center=pivot)
    canvas.alpha_composite(img, (int(dx), int(dy)))


def speed_lines(draw, t, base_x):
    # horizontal streaks sliding backwards; solid colours only (GIF has 1-bit alpha)
    for i, (y, ln, ph) in enumerate([(66, 46, 0.0), (104, 62, .35), (142, 40, .7), (172, 54, .15)]):
        u = (t + ph) % 1.0
        vis = math.sin(math.pi * u)
        if vis < .2:
            continue
        x_end = base_x + 6 - u * 56
        x_start = x_end - ln * vis
        col = (159, 220, 176, 255) if i % 2 == 0 else (232, 184, 120, 255)
        draw.line([(x_start * SS, y * SS), (x_end * SS, y * SS)], fill=col, width=int(3.4 * SS))
        r = 1.7 * SS
        draw.ellipse([x_start * SS - r, y * SS - r, x_start * SS + r, y * SS + r], fill=col)


def finalize(frames, path, duration):
    """Share one palette across frames; alpha becomes index 255 (transparent)."""
    rgb = []
    for f in frames:
        bg = Image.new("RGB", f.size, (20, 40, 30))
        bg.paste(f.convert("RGB"), mask=f.getchannel("A").point(lambda a: 255 if a > 128 else 0))
        rgb.append(bg)
    strip = Image.new("RGB", (rgb[0].width, rgb[0].height * len(rgb)))
    for i, r in enumerate(rgb):
        strip.paste(r, (0, i * r.height))
    pal = strip.quantize(colors=255, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out = []
    for f, r in zip(frames, rgb):
        q = r.quantize(palette=pal, dither=Image.Dither.NONE)
        mask = f.getchannel("A").point(lambda a: 255 if a <= 128 else 0)
        q.paste(255, mask=mask)
        out.append(q)
    p = pal.getpalette()[: 255 * 3] + [0, 0, 0]
    for q in out:
        q.putpalette(p)
    out[0].save(path, save_all=True, append_images=out[1:], duration=duration, loop=0, transparency=255, disposal=2, optimize=False)
    print(path, len(out), "frames", path.stat().st_size // 1024, "KB")


def run_gif(n=16):
    body, feet = split_parts(load(0))
    frames = []
    ox, oy = 118, 16   # where the source origin sits on the canvas (px, output space)
    for k in range(n):
        t = k / n
        cv = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
        d = ImageDraw.Draw(cv)
        speed_lines(d, t, ox)
        ground_y = (oy + 399 * SC) * SS
        hop = abs(math.sin(2 * math.pi * t))
        dy = -hop * 11 * SS
        land = 1 - hop                          # 1 when touching down
        sx, sy = 1 + land * .05 - hop * .02, 1 - land * .06 + hop * .03
        lean = -7 + math.sin(2 * math.pi * t * 2) * 2.2   # PIL: negative = clockwise (forward)
        # assemble the character in source space (feet behind body), then transform it as one piece
        comp = Image.new("RGBA", body.size, (0, 0, 0, 0))
        for idx, fp in enumerate(feet):
            th = 2 * math.pi * (t + idx * .5)
            fx = -16 * math.cos(th)
            lift = 20 * max(0, math.sin(th))
            comp.alpha_composite(fp, (int(round(fx)), int(round(-lift))))
        comp.alpha_composite(body)
        bw, bh = comp.size
        k_ = SC * SS
        scaled = comp.resize((int(bw * k_ * sx), int(bh * k_ * sy)), Image.LANCZOS)
        scaled = scaled.rotate(lean, resample=Image.BICUBIC, expand=True, center=(scaled.width / 2, scaled.height * .92))
        bx = ox * SS - (scaled.width - bw * k_) / 2
        by = (oy + bh * SC) * SS - scaled.height + dy
        cv.alpha_composite(scaled, (int(bx), int(by)))
        frames.append(cv.resize((W, H), Image.LANCZOS))
    finalize(frames, OUT / "loader-run.gif", 48)


def wave_gif():
    src = Image.open(SRC)
    idx = list(range(50, 82)) + list(range(80, 50, -1))
    ox, oy = 118, 16
    frames = []
    for i in idx:
        cv = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
        place(cv, load(i), ox * SS, oy * SS)
        frames.append(cv.resize((W, H), Image.LANCZOS))
    finalize(frames, OUT / "loader-wave.gif", 45)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    run_gif()
    wave_gif()
