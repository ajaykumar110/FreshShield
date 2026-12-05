"""
FRESHSHIELD — cinematic industrial explainer (motion graphic, 1920x1080, ~90 s).

usage:
  python cinematic.py <out.mp4> <logo.png>             render full video
  python cinematic.py <out.mp4> <logo.png> 3,12.5,40   render preview stills
"""
import math
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

OUT, LOGO = sys.argv[1], sys.argv[2]
W, H, S, FPS = 1920, 1080, 2, 30
DUR = 90.0

# ------------------------------------------------------------------ palette
DARK = (6, 11, 21)
BG_TOP, BG_BOT = (10, 18, 34), (3, 7, 14)
PANEL, PANEL2 = (11, 21, 37), (15, 29, 49)
EDGE = (40, 66, 104)
TEXT, MUTED, DIM = (230, 238, 250), (128, 150, 180), (64, 86, 116)
BLUE, CYAN = (52, 168, 255), (96, 224, 255)
ORANGE, RED, GREEN, AMBER = (255, 140, 36), (255, 76, 76), (52, 226, 150), (255, 196, 64)
WHITE = (255, 255, 255)

# ------------------------------------------------------------------ fonts
_fc = {}


def font(px, weight="Regular", face="bahn"):
    px = max(1, int(round(px)))
    key = (px, weight, face)
    if key not in _fc:
        if face == "mono":
            f = ImageFont.truetype(r"C:\Windows\Fonts\consola.ttf", px)
        elif face == "segoe":
            name = "segoeuib.ttf" if weight == "Bold" else "seguisb.ttf" if weight == "SemiBold" else "segoeui.ttf"
            f = ImageFont.truetype(r"C:\Windows\Fonts" + "\\" + name, px)
        else:
            f = ImageFont.truetype(r"C:\Windows\Fonts\bahnschrift.ttf", px)
            try:
                f.set_variation_by_name(weight)
            except Exception:
                pass
        _fc[key] = f
    return _fc[key]


# ------------------------------------------------------------------ math utils
def clamp(x, a=0.0, b=1.0): return a if x < a else b if x > b else x
def prog(t, a, b): return clamp((t - a) / (b - a)) if b != a else (1.0 if t >= b else 0.0)
def ease(x): x = clamp(x); return x * x * (3 - 2 * x)
def eo(x): x = clamp(x); return 1 - (1 - x) ** 3
def lerp(a, b, x): return a + (b - a) * x
def mix(c1, c2, x): x = clamp(x); return tuple(int(c1[i] + (c2[i] - c1[i]) * x) for i in range(3))
def fa(c, a, base=DARK): return mix(base, c, a)
def ga(c, a): return mix((0, 0, 0), c, a)  # glow colour (screen blend: black = nothing)


def keys(t, ks):
    if t <= ks[0][0]:
        return ks[0][1]
    for (t0, v0), (t1, v1) in zip(ks, ks[1:]):
        if t <= t1:
            x = ease((t - t0) / (t1 - t0)) if t1 > t0 else 1.0
            return tuple(lerp(a, b, x) for a, b in zip(v0, v1))
    return ks[-1][1]


def fmt_clock(sec):
    sec = int(sec)
    return f"14:{32 + sec // 60:02d}:{sec % 60:02d}"


# ------------------------------------------------------------------ renderer
class R:
    def __init__(self, img):
        self.img = img
        self.d = ImageDraw.Draw(img)
        self.cam = (960.0, 540.0, 1.0)
        self.shake = (0.0, 0.0)
        self.glows = []

    def scr(self, x, y):
        cx, cy, z = self.cam
        return ((x - cx) * z + 960 + self.shake[0], (y - cy) * z + 540 + self.shake[1])

    def cv(self, x, y):
        a, b = self.scr(x, y)
        return (a * S, b * S)

    @property
    def z(self): return self.cam[2]

    def lw(self, w):
        z = self.cam[2]
        zz = z if z < 1.4 else 1.4 + (z - 1.4) * 0.4
        return max(1, int(round(w * S * zz)))

    def poly(self, pts, fill=None, outline=None, w=1.0):
        self.d.polygon([self.cv(*p) for p in pts], fill=fill, outline=outline,
                       width=self.lw(w) if outline else 0)

    def line(self, pts, col, w=1.0):
        self.d.line([self.cv(*p) for p in pts], fill=col, width=self.lw(w), joint="curve")

    def rect(self, x0, y0, x1, y1, rad=0, fill=None, outline=None, w=1.0):
        a = self.cv(x0, y0); b = self.cv(x1, y1)
        if b[0] < a[0] or b[1] < a[1]:
            return
        self.d.rounded_rectangle([a[0], a[1], b[0], b[1]], radius=rad * S * self.z, fill=fill,
                                 outline=outline, width=self.lw(w) if outline else 0)

    def circ(self, x, y, rad, fill=None, outline=None, w=1.0):
        cx, cy = self.cv(x, y); rr = rad * S * self.z
        self.d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=fill, outline=outline,
                       width=self.lw(w) if outline else 0)

    def arc(self, x, y, rad, a0, a1, col, w=1.0):
        cx, cy = self.cv(x, y); rr = rad * S * self.z
        self.d.arc([cx - rr, cy - rr, cx + rr, cy + rr], a0, a1, fill=col, width=self.lw(w))

    @staticmethod
    def _face(s, face):
        # Bahnschrift has no arrow / minus glyphs — fall back to Segoe UI for those strings
        return "segoe" if face == "bahn" and any(c in s for c in "→−") else face

    def text(self, x, y, s, px, col, weight="Regular", anchor="la", face="bahn"):
        self.d.text(self.cv(x, y), s, font=font(px * S * self.z, weight, self._face(s, face)), fill=col, anchor=anchor)

    def tw(self, s, px, weight="Regular", face="bahn"):
        return self.d.textlength(s, font=font(px * S, weight, self._face(s, face))) / S

    def glow(self, kind, *a):
        if kind == "c":
            x, y, rad, col = a
            sx, sy = self.scr(x, y)
            self.glows.append(("c", sx, sy, rad * self.z, col))
        elif kind == "l":
            pts, w, col = a
            self.glows.append(("l", [self.scr(*p) for p in pts], w * self.z, col))
        elif kind == "p":
            pts, col = a
            self.glows.append(("p", [self.scr(*p) for p in pts], col))


class ui:
    def __init__(self, r): self.r = r
    def __enter__(self):
        self.saved = (self.r.cam, self.r.shake)
        self.r.cam = (960.0, 540.0, 1.0); self.r.shake = (0.0, 0.0)
    def __exit__(self, *e): self.r.cam, self.r.shake = self.saved


_BG = None


def background():
    global _BG
    if _BG is None:
        h, w = 270, 480
        yy = np.linspace(0, 1, h)[:, None]
        xx = np.linspace(-1, 1, w)[None, :]
        top = np.array(BG_TOP, float); bot = np.array(BG_BOT, float)
        g = top * (1 - yy[..., None]) + bot * yy[..., None]
        g = np.broadcast_to(g, (h, w, 3)).copy()
        rr = np.sqrt(xx ** 2 * 0.55 + (yy - 0.42) ** 2 * 1.8)
        g += (np.clip(1 - rr, 0, 1) ** 2)[..., None] * np.array([8, 18, 34], float)
        vign = np.clip(1 - 0.5 * (xx ** 2 + ((yy * 2 - 1) ** 2) * 0.7), 0.4, 1)
        g *= vign[..., None]
        im = Image.fromarray(np.clip(g, 0, 255).astype(np.uint8)).resize((W * S, H * S), Image.BICUBIC)
        d = ImageDraw.Draw(im)
        for x in range(0, W * S, 96 * S):
            d.line([(x, 0), (x, H * S)], fill=(12, 21, 37), width=1)
        for y in range(0, H * S, 96 * S):
            d.line([(0, y), (W * S, y)], fill=(12, 21, 37), width=1)
        _BG = im
    return _BG.copy()


def finalize(r):
    small = r.img.resize((W, H), Image.LANCZOS)
    if r.glows:
        q = 4
        g = Image.new("RGB", (W // q, H // q), (0, 0, 0))
        gd = ImageDraw.Draw(g)
        for item in r.glows:
            k = item[0]
            if k == "c":
                _, x, y, rad, col = item
                gd.ellipse([x / q - rad / q, y / q - rad / q, x / q + rad / q, y / q + rad / q], fill=col)
            elif k == "l":
                _, pts, w, col = item
                gd.line([(x / q, y / q) for x, y in pts], fill=col, width=max(1, int(w / q)))
            elif k == "p":
                _, pts, col = item
                gd.polygon([(x / q, y / q) for x, y in pts], fill=col)
        g = g.filter(ImageFilter.GaussianBlur(5)).resize((W, H), Image.BILINEAR)
        small = ImageChops.screen(small, g)
    return small


# ------------------------------------------------------------------ iso 3d
class Iso:
    def __init__(self, ox, oy, u): self.ox, self.oy, self.u = ox, oy, u
    def p(self, X, Y, Z=0.0):
        return (self.ox + (X - Y) * 0.8660254 * self.u, self.oy + (X + Y) * 0.5 * self.u - Z * self.u)


def iso_circle(iso, X, Y, Z, rad, plane="z", n=18):
    pts = []
    for k in range(n):
        a = 2 * math.pi * k / n
        c, s = math.cos(a) * rad, math.sin(a) * rad
        if plane == "z":
            pts.append(iso.p(X + c, Y + s, Z))
        elif plane == "y":
            pts.append(iso.p(X + c, Y, Z + s))
        else:
            pts.append(iso.p(X, Y + c, Z + s))
    return pts


def faces(iso, X, Y, Z, dx, dy, dz):
    P = iso.p
    top = [P(X, Y, Z + dz), P(X + dx, Y, Z + dz), P(X + dx, Y + dy, Z + dz), P(X, Y + dy, Z + dz)]
    fy = [P(X, Y + dy, Z), P(X + dx, Y + dy, Z), P(X + dx, Y + dy, Z + dz), P(X, Y + dy, Z + dz)]
    fx = [P(X + dx, Y, Z), P(X + dx, Y + dy, Z), P(X + dx, Y + dy, Z + dz), P(X + dx, Y, Z + dz)]
    return top, fy, fx


def cuboid(r, iso, X, Y, Z, dx, dy, dz, ct, cy, cx, edge=None, ew=1.0):
    top, fy, fx = faces(iso, X, Y, Z, dx, dy, dz)
    r.poly(fy, fill=cy); r.poly(fx, fill=cx); r.poly(top, fill=ct)
    if edge:
        for f in (top, fy, fx):
            r.poly(f, outline=edge, w=ew)
    return top, fy, fx


# ------------------------------------------------------------------ logo / branding
_LOGO = None
_logo_cache = {}


def logo_img(width_px):
    global _LOGO
    if _LOGO is None:
        _LOGO = Image.open(LOGO).convert("RGB")
    if width_px not in _logo_cache:
        h = int(_LOGO.height * width_px / _LOGO.width)
        im = _LOGO.resize((width_px, h), Image.LANCZOS)
        m = Image.new("L", (width_px, h), 0)
        ImageDraw.Draw(m).rounded_rectangle([0, 0, width_px - 1, h - 1], radius=int(width_px * 0.1), fill=255)
        _logo_cache[width_px] = (im, m)
    return _logo_cache[width_px]


def paste_logo(r, cx, cy, width, a):
    im, m = logo_img(int(width * S))
    if a < 1:
        m = m.point(lambda p: int(p * a))
    r.img.paste(im, (int(cx * S - im.width / 2), int(cy * S - im.height / 2)), m)


_SIDE = None


def side_text():
    global _SIDE
    if _SIDE is None:
        w, h = 2600, 440
        im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        f = font(250, "Bold")
        d.text((30, 0), "FRESH", font=f, fill=(32, 150, 72, 255))
        fw = d.textlength("FRESH", font=f)
        d.text((30 + fw, 0), "SHIELD", font=f, fill=(28, 84, 178, 255))
        d.text((40, 300), "INTELLIGENT FRESH PRODUCE TRANSIT", font=font(84, "SemiBold"), fill=(70, 82, 100, 255))
        _SIDE = im
    return _SIDE


def paste_face(r, src, o, u, v):
    """Paste src so its (0,0),(w,0),(0,h) land on canvas points o,u,v (affine)."""
    w, h = src.size
    U = (u[0] - o[0], u[1] - o[1]); V = (v[0] - o[0], v[1] - o[1])
    cs = [o, u, v, (u[0] + V[0], u[1] + V[1])]
    x0 = max(0, int(min(c[0] for c in cs))); x1 = min(r.img.width, int(max(c[0] for c in cs)) + 1)
    y0 = max(0, int(min(c[1] for c in cs))); y1 = min(r.img.height, int(max(c[1] for c in cs)) + 1)
    if x1 - x0 < 2 or y1 - y0 < 2:
        return
    a, b, c, d = U[0] / w, V[0] / h, U[1] / w, V[1] / h
    det = a * d - b * c
    if abs(det) < 1e-9:
        return
    ia, ib, ic, id_ = d / det, -b / det, -c / det, a / det
    ox, oy = o[0] - x0, o[1] - y0
    coeffs = (ia, ib, -(ia * ox + ib * oy), ic, id_, -(ic * ox + id_ * oy))
    patch = src.transform((x1 - x0, y1 - y0), Image.AFFINE, coeffs, resample=Image.BILINEAR)
    r.img.paste(patch, (x0, y0), patch)


# ------------------------------------------------------------------ UI widgets
def panel(r, x0, y0, x1, y1, a=1.0, edge=EDGE, accent=None, fill=PANEL, title=None, rad=10):
    r.rect(x0, y0, x1, y1, rad, fill=fa(fill, a), outline=fa(edge, a), w=1.2)
    if accent:
        r.rect(x0, y0 + 10, x0 + 4, y1 - 10, 2, fill=fa(accent, a))
    if title:
        r.text(x0 + 20, y0 + 16, title, 15, fa(MUTED, a), "SemiBold")


def callout(r, anchor, box, title, sub, col, a, wmin=0):
    if a <= 0.01:
        return
    ax, ay = anchor; bx, by = box
    w = max(wmin, r.tw(title, 17, "SemiBold") + 36, (r.tw(sub, 13) + 36) if sub else 0)
    h = 60 if sub else 42
    right = bx > ax
    tx = bx if right else bx + w
    ty = by + h / 2
    ex = tx - 34 if right else tx + 34
    r.line([(ax, ay), (ex, ty), (tx, ty)], fa(col, a * 0.85), 1.3)
    r.circ(ax, ay, 4.5, fill=fa(col, a))
    r.circ(ax, ay, 10, outline=fa(col, a * 0.6), w=1.1)
    r.glow("c", ax, ay, 12, ga(col, a * 0.7))
    r.rect(bx, by, bx + w, by + h, 6, fill=fa(PANEL, a), outline=fa(col, a * 0.75), w=1.2)
    r.rect(bx, by, bx + 4, by + h, 2, fill=fa(col, a))
    r.text(bx + 16, by + 10, title, 17, fa(TEXT, a), "SemiBold")
    if sub:
        r.text(bx + 16, by + 34, sub, 13, fa(MUTED, a))


def chip(r, x, y, s, col, a, solid=False, px=14):
    w = r.tw(s, px, "SemiBold") + 26
    if a < 0.02:
        return w
    h = px + 16
    if solid:
        r.rect(x, y, x + w, y + h, h / 2, fill=fa(col, a))
        r.text(x + w / 2, y + h / 2, s, px, fa(DARK, a, fa(col, a)) if False else mix(fa(col, a), DARK, 0.9 * a), "Bold", "mm")
    else:
        r.rect(x, y, x + w, y + h, h / 2, fill=fa(mix(DARK, col, 0.16), a), outline=fa(col, a * 0.85), w=1.1)
        r.text(x + w / 2, y + h / 2, s, px, fa(col, a), "SemiBold", "mm")
    return w


def scene_tag(r, num, title, a):
    if a <= 0.01:
        return
    w = r.tw(title, 15, "SemiBold") + 150
    r.rect(40, 30, 40 + w, 76, 6, fill=fa((7, 13, 24), a * 0.92), outline=fa(EDGE, a * 0.6), w=1)
    r.text(56, 44, num, 15, fa(ORANGE, a), "Bold")
    r.line([(92, 53), (122, 53)], fa(ORANGE, a), 1.5)
    r.text(132, 44, title, 15, fa(TEXT, a), "SemiBold")


def icon(r, kind, x, y, s, col):
    """Small line icons centred on (x,y), size s."""
    if kind == "thermo":
        r.rect(x - s * 0.13, y - s * 0.5, x + s * 0.13, y + s * 0.18, s * 0.13, outline=col, w=1.6)
        r.circ(x, y + s * 0.3, s * 0.22, fill=col)
    elif kind == "drop":
        r.poly([(x, y - s * 0.52), (x - s * 0.3, y + s * 0.05), (x + s * 0.3, y + s * 0.05)], fill=col)
        r.circ(x, y + s * 0.12, s * 0.3, fill=col)
    elif kind == "weight":
        r.poly([(x - s * 0.28, y - s * 0.25), (x + s * 0.28, y - s * 0.25), (x + s * 0.45, y + s * 0.45),
                (x - s * 0.45, y + s * 0.45)], fill=col)
        r.circ(x, y - s * 0.36, s * 0.13, outline=col, w=1.5)
    elif kind == "vib":
        pts = [(x - s * 0.5, y)]
        for k in range(1, 7):
            pts.append((x - s * 0.5 + k * s / 6, y + (s * 0.35 if k % 2 else -s * 0.35)))
        r.line(pts, col, 1.8)
    elif kind == "pin":
        r.circ(x, y - s * 0.12, s * 0.3, outline=col, w=2)
        r.poly([(x - s * 0.24, y + s * 0.02), (x + s * 0.24, y + s * 0.02), (x, y + s * 0.5)], fill=col)
        r.circ(x, y - s * 0.12, s * 0.1, fill=col)
    elif kind == "door":
        r.rect(x - s * 0.3, y - s * 0.5, x + s * 0.3, y + s * 0.5, 2, outline=col, w=1.8)
        r.circ(x + s * 0.15, y, s * 0.06, fill=col)
    elif kind == "warn":
        r.poly([(x, y - s * 0.5), (x + s * 0.55, y + s * 0.45), (x - s * 0.55, y + s * 0.45)], fill=col)
        r.text(x, y + s * 0.08, "!", s * 0.62, DARK, "Bold", "mm")
    elif kind == "check":
        r.line([(x - s * 0.35, y), (x - s * 0.08, y + s * 0.28), (x + s * 0.4, y - s * 0.3)], col, 3)
    elif kind == "bell":
        r.circ(x, y - s * 0.05, s * 0.32, fill=col)
        r.rect(x - s * 0.32, y - s * 0.05, x + s * 0.32, y + s * 0.28, 2, fill=col)
        r.circ(x, y + s * 0.4, s * 0.09, fill=col)
    elif kind == "snow":
        for k in range(3):
            a = k * math.pi / 3
            r.line([(x - math.cos(a) * s * 0.45, y - math.sin(a) * s * 0.45),
                    (x + math.cos(a) * s * 0.45, y + math.sin(a) * s * 0.45)], col, 2)


# ------------------------------------------------------------------ crates & pallets
CR_T, CR_Y, CR_X = (52, 132, 188), (30, 92, 138), (22, 70, 108)
CR_SLAT, CR_E, CR_E2 = (20, 60, 94), (110, 186, 236), (60, 120, 170)
FRUITS = [(255, 168, 40), (222, 52, 58), (104, 152, 58), (255, 132, 30), (150, 116, 62), (200, 208, 80)]


def crate(r, iso, X, Y, Z, dx, dy, dz, open_top=False, fruit=(255, 168, 40)):
    P = iso.p
    top, fy, fx = faces(iso, X, Y, Z, dx, dy, dz)
    r.poly(fy, fill=CR_Y); r.poly(fx, fill=CR_X)
    for f in (0.36, 0.68):
        z = Z + dz * f
        r.line([P(X, Y + dy, z), P(X + dx, Y + dy, z)], CR_SLAT, 0.8)
        r.line([P(X + dx, Y, z), P(X + dx, Y + dy, z)], CR_SLAT, 0.8)
    hx0, hx1, hz0, hz1 = X + dx * 0.36, X + dx * 0.64, Z + dz * 0.76, Z + dz * 0.9
    r.poly([P(hx0, Y + dy, hz0), P(hx1, Y + dy, hz0), P(hx1, Y + dy, hz1), P(hx0, Y + dy, hz1)], fill=(12, 36, 58))
    if open_top:
        zt = Z + dz
        r.poly(top, fill=(9, 20, 32))
        div = (128, 150, 176)
        for fi in (1 / 3, 2 / 3):
            x = X + dx * fi
            r.line([P(x, Y, zt), P(x, Y + dy, zt)], div, 1.0)
        r.line([P(X, Y + dy / 2, zt), P(X + dx, Y + dy / 2, zt)], div, 1.0)
        rad = min(dx / 3, dy / 2) * 0.36
        for i, j in sorted([(i, j) for i in range(3) for j in range(2)], key=lambda q: q[0] + q[1]):
            cx = X + dx * (i + 0.5) / 3; cy = Y + dy * (j + 0.5) / 2
            r.poly(iso_circle(iso, cx, cy, zt - 0.005, rad * 1.32, "z", 16), fill=(132, 144, 162))
            r.poly(iso_circle(iso, cx, cy, zt - 0.005, rad * 1.0, "z", 16), fill=(70, 80, 96))
            sx, sy = P(cx, cy, zt + rad * 0.5)
            rs = rad * iso.u * 0.92
            r.circ(sx, sy, rs, fill=fruit)
            r.circ(sx + rs * 0.18, sy + rs * 0.2, rs * 0.75, fill=mix(fruit, (0, 0, 0), 0.18))
            r.circ(sx - rs * 0.12, sy - rs * 0.1, rs * 0.7, fill=fruit)
            r.circ(sx - rs * 0.32, sy - rs * 0.36, rs * 0.25, fill=mix(fruit, WHITE, 0.5))
    else:
        r.poly(top, fill=CR_T)
    r.poly(top, outline=CR_E, w=0.8)
    r.poly(fy, outline=CR_E2, w=0.6)
    r.poly(fx, outline=CR_E2, w=0.6)


def pallet(r, iso, X, Y, Z, dx=3.2, dy=1.9, dz=0.35):
    P = iso.p
    cuboid(r, iso, X, Y, Z, dx, dy, dz, (150, 112, 72), (112, 82, 52), (92, 68, 42), (176, 136, 92), 0.6)
    for f in (0.12, 0.56):
        x0, x1 = X + dx * f, X + dx * (f + 0.3)
        r.poly([P(x0, Y + dy, Z + 0.06), P(x1, Y + dy, Z + 0.06), P(x1, Y + dy, Z + dz * 0.62),
                P(x0, Y + dy, Z + dz * 0.62)], fill=(40, 28, 18))


# ------------------------------------------------------------------ container interior (cutaway)
CI = Iso(700, 420, 62)
PALLETS = [(0.9, 0.3), (0.9, 2.4), (4.7, 0.3), (4.7, 2.4), (8.5, 0.3), (8.5, 2.4)]
PLATE_PALLET = (8.5, 2.4)
CD = (1.55, 0.92, 0.75)
NEAR_CRATE = (8.55 + 1.56, 2.43 + 0.93)          # top crate on the plate pallet
TH_SENSOR = (6.4, 0.14, 4.1)
VIB_SENSOR = (2.45, 4.42, 0.19)
PLATE_ANCHOR = (10.1, 4.4, 0.06)


def container_scene(r, tl, st):
    iso = CI; P = iso.p
    L, Wd, Ht = 12.8, 4.6, 5.0
    r.poly([P(0, 0, 0), P(L, 0, 0), P(L, Wd, 0), P(0, Wd, 0)], fill=(26, 36, 52))
    for y in np.arange(0.5, Wd, 0.5):
        r.line([P(0, y, 0), P(L, y, 0)], (34, 48, 68), 0.8)
    r.poly([P(0, 0, 0), P(L, 0, 0), P(L, 0, Ht), P(0, 0, Ht)], fill=(20, 30, 46))
    for x in np.arange(0.4, L, 0.8):
        r.line([P(x, 0, 0), P(x, 0, Ht)], (28, 42, 62), 0.9)
    r.poly([P(0, 0, 0), P(0, Wd, 0), P(0, Wd, Ht), P(0, 0, Ht)], fill=(16, 25, 40))
    # refrigeration evaporator unit on the front wall
    cuboid(r, iso, 0, 0.9, 3.85, 0.75, 2.8, 0.95, (78, 96, 122), (54, 70, 92), (64, 82, 106), (126, 156, 192), 0.8)
    ang = tl * st.get("fan_speed", 9.0)
    for fy_ in (1.62, 3.0):
        zc = 4.32
        r.poly(iso_circle(iso, 0.75, fy_, zc, 0.36, "x", 22), fill=(16, 26, 40), outline=(140, 170, 205), w=0.9)
        for k in range(4):
            a = ang + k * math.pi / 2
            r.line([P(0.76, fy_, zc), P(0.76, fy_ + math.cos(a) * 0.3, zc + math.sin(a) * 0.3)], (120, 150, 186), 1.4)
    r.glow("p", iso_circle(iso, 0.75, 2.3, 4.32, 0.9, "x", 16), ga(CYAN, 0.22))
    # temperature / humidity sensor on the back wall
    tha = st.get("th_alert", 0.0)
    cuboid(r, iso, 6.2, 0.0, 3.86, 0.4, 0.14, 0.48, (226, 232, 240), (176, 186, 200), (156, 166, 182), (240, 244, 250), 0.6)
    led = mix(GREEN, ORANGE, tha)
    lx, ly = P(6.4, 0.14, 4.0)
    r.circ(lx, ly, 3.2, fill=led)
    r.glow("c", lx, ly, 9, ga(led, 0.9))
    # pallets and crates (painter's order)
    for idx, (px, py) in enumerate(PALLETS):
        bz = 0.12 if (px, py) == PLATE_PALLET else 0.0
        if (px, py) == PLATE_PALLET:
            la = st.get("load_alert", 0.0)
            ec = mix((150, 162, 178), ORANGE, la)
            t_, fy_, fx_ = cuboid(r, iso, px - 0.1, py - 0.1, 0, 3.4, 2.1, 0.12, (108, 118, 132), (78, 86, 98),
                                  (68, 76, 88), ec, 1.0 + la)
            if la > 0:
                r.glow("l", t_ + [t_[0]], 5, ga(ORANGE, 0.9 * la))
            cx_, cy_ = P(px + 2.7, py + 2.0, 0.06)
            r.circ(cx_, cy_, 2.6, fill=mix(GREEN, RED, la))
        pallet(r, iso, px, py, bz)
        top = bz + 0.35
        for k in range(3):
            for i, j in ((0, 0), (1, 0), (0, 1), (1, 1)):
                crate(r, iso, px + 0.05 + i * 1.56, py + 0.03 + j * 0.93, top + k * 0.75, *CD,
                      open_top=(k == 2), fruit=FRUITS[idx])
        if (px, py) == PLATE_PALLET and st.get("extra", 0) > 0:
            e = st["extra"]
            zx = top + 3 * 0.75 + (1 - eo(e)) * 2.0
            crate(r, iso, NEAR_CRATE[0], NEAR_CRATE[1], zx, *CD, open_top=False)
        if (px, py) == (0.9, 2.4):
            va = st.get("vib_alert", 0.0)
            cuboid(r, iso, 2.25, 4.3, 0.08, 0.4, 0.12, 0.22, (40, 50, 64), (30, 38, 50), (26, 32, 44), (90, 120, 160), 0.6)
            vx, vy = P(*VIB_SENSOR)
            vcol = mix(BLUE, ORANGE, va)
            r.circ(vx, vy, 2.6, fill=vcol)
            r.glow("c", vx, vy, 8 + 6 * va, ga(vcol, 0.9))
    # cold air circulation
    if st.get("air", 1.0) > 0:
        for i in range(30):
            s = (tl * 0.15 + i / 30.0) % 1.0
            lane = i % 4
            Y = 1.15 + lane * 0.72
            X = 0.85 + min(s, 0.86) * 11.2
            Z = 4.55 - 0.12 * math.sin(s * 7 + i)
            if s > 0.86:
                Z -= (s - 0.86) / 0.14 * 1.6
            al = min(1.0, s * 6, (1 - s) * 5) * st.get("air", 1.0)
            if al < 0.08:
                continue
            sx, sy = P(X, Y, Z)
            r.circ(sx, sy, 2.4 * al, fill=CYAN)
            r.glow("c", sx, sy, 7, ga(CYAN, 0.45 * al))
    # cut-away near walls (wireframe)
    wc = (66, 108, 156)
    edges = [[P(0, Wd, 0), P(0, Wd, Ht)], [P(L, Wd, 0), P(L, Wd, Ht)], [P(L, 0, 0), P(L, 0, Ht)],
             [P(0, Wd, Ht), P(L, Wd, Ht)], [P(L, 0, Ht), P(L, Wd, Ht)], [P(0, 0, Ht), P(L, 0, Ht)],
             [P(0, 0, Ht), P(0, Wd, Ht)], [P(0, Wd, 0), P(L, Wd, 0)], [P(L, 0, 0), P(L, Wd, 0)]]
    for e_ in edges:
        r.line(e_, wc, 1.1)
        r.glow("l", e_, 3, ga(BLUE, 0.25))


# ------------------------------------------------------------------ truck exterior
TI = Iso(860, 470, 48)
STEEL = ((216, 224, 234), (172, 183, 198), (144, 155, 172))
CAB = ((74, 100, 138), (44, 64, 96), (36, 54, 84))


def wheel(r, iso, X, Y, Zc, rad, ang):
    r.poly(iso_circle(iso, X, Y, Zc, rad, "y", 22), fill=(14, 16, 20), outline=(56, 62, 72), w=1.0)
    r.poly(iso_circle(iso, X, Y + 0.01, Zc, rad * 0.58, "y", 18), fill=(118, 128, 140))
    r.poly(iso_circle(iso, X, Y + 0.02, Zc, rad * 0.2, "y", 12), fill=(54, 60, 70))
    for k in range(5):
        a = ang + k * 2 * math.pi / 5
        r.line([iso.p(X + math.cos(a) * rad * 0.2, Y + 0.02, Zc + math.sin(a) * rad * 0.2),
                iso.p(X + math.cos(a) * rad * 0.55, Y + 0.02, Zc + math.sin(a) * rad * 0.55)], (72, 80, 92), 1.3)


def road(r, iso, tl, speed, dock=False):
    P = iso.p
    off = (tl * speed) % 4.0
    for y in range(-12, 16, 2):
        r.line([P(-40, y, 0), P(40, y, 0)], (13, 23, 39), 0.8)
    for k in range(-20, 21):
        x = k * 2 + (off % 2.0)
        r.line([P(x, -12, 0), P(x, 16, 0)], (13, 23, 39), 0.8)
    r.poly([P(-40, -3.2, 0), P(40, -3.2, 0), P(40, 5.8, 0), P(-40, 5.8, 0)], fill=(17, 23, 33))
    for y in (-3.2, 5.8):
        r.line([P(-40, y, 0), P(40, y, 0)], (64, 80, 102), 1.4)
    for k in range(-12, 13):
        x0 = k * 4.0 + off
        r.line([P(x0, -1.4, 0), P(x0 + 1.8, -1.4, 0)], (170, 176, 188), 1.8)


def truck(r, iso, tl, tx=0.0, moving=True, door_r=0.0, door_l=0.0, gps=0.0, door_alert=0.0):
    P0 = iso.p
    bz = (0.025 * math.sin(tl * 11) + 0.018 * math.sin(tl * 7.3)) if moving else 0.0

    def P(X, Y, Z): return P0(X + tx, Y, Z + bz)

    def cub(X, Y, Z, dx, dy, dz, cols, edge=None, ew=0.8):
        return cuboid(r, iso, X + tx, Y, Z + bz, dx, dy, dz, cols[0], cols[1], cols[2], edge, ew)

    cub(-2.9, 0.35, 0.55, 12.9, 2.5, 0.45, ((40, 44, 52), (30, 33, 40), (26, 28, 34)))
    cub(-2.9, 0.0, 0.75, 2.6, 3.2, 2.65, CAB, (112, 142, 184))
    r.poly([P(-2.6, 3.2, 2.35), P(-1.15, 3.2, 2.35), P(-1.15, 3.2, 3.15), P(-2.35, 3.2, 3.15)], fill=(14, 22, 36))
    r.line([P(-2.2, 3.2, 2.5), P(-1.5, 3.2, 3.05)], (60, 90, 130), 1.2)
    # GPS module on cab roof
    cub(-1.9, 1.3, 3.4, 0.6, 0.6, 0.16, ((228, 234, 242), (176, 186, 200), (156, 166, 182)), (250, 252, 255), 0.6)
    r.line([P(-1.6, 1.6, 3.56), P(-1.6, 1.6, 4.05)], (200, 210, 225), 1.4)
    gx, gy = P(-1.6, 1.6, 4.05)
    r.circ(gx, gy, 2.6, fill=mix((200, 210, 225), CYAN, gps))
    if gps > 0:
        r.glow("c", gx, gy, 16, ga(CYAN, gps))
    # reefer unit on the front wall (protrudes above the roof)
    cub(-0.75, 0.45, 3.55, 0.75, 2.3, 1.3, ((200, 208, 218), (152, 162, 176), (130, 140, 156)), (236, 242, 248))
    for k in range(5):
        z = 3.75 + k * 0.2
        r.line([P(-0.65, 2.75, z), P(-0.1, 2.75, z)], (110, 120, 136), 0.9)
    # container
    top, fy, fx = cub(0, 0, 1.0, 10, 3.2, 3.4, STEEL, (238, 243, 249))
    for x in np.arange(0.35, 10, 0.5):
        r.line([P(x, 3.2, 1.05), P(x, 3.2, 4.35)], (158, 169, 184), 0.7)
    r.poly([P(0.3, 3.2, 1.22), P(9.7, 3.2, 1.22), P(9.7, 3.2, 1.36), P(0.3, 3.2, 1.36)], fill=(36, 150, 72))
    r.poly([P(0.3, 3.2, 1.36), P(9.7, 3.2, 1.36), P(9.7, 3.2, 1.48), P(0.3, 3.2, 1.48)], fill=(30, 86, 180))
    st_ = side_text()
    paste_face(r, st_, r.cv(*P(1.0, 3.2, 3.95)), r.cv(*P(8.8, 3.2, 3.95)), r.cv(*P(1.0, 3.2, 2.55)))
    r.glow("l", [P(0, 0, 4.4), P(10, 0, 4.4), P(10, 3.2, 4.4)], 3, ga(BLUE, 0.25))
    # rear doors on the X=10 face
    opening = max(door_r, door_l) > 0.02
    if opening:
        r.poly([P(10, 0.08, 1.05), P(10, 3.12, 1.05), P(10, 3.12, 4.35), P(10, 0.08, 4.35)], fill=(8, 13, 22))
        for zz in (1.1, 1.85, 2.6):
            for yy in (0.25, 1.2, 2.15):
                r.poly([P(9.6, yy, zz), P(9.6, yy + 0.85, zz), P(9.6, yy + 0.85, zz + 0.68), P(9.6, yy, zz + 0.68)],
                       fill=(24, 70, 106), outline=(50, 110, 160), w=0.6)
    for side, ang in (("l", door_l), ("r", door_r)):
        yh = 0.08 if side == "l" else 3.12
        sgn = 1 if side == "l" else -1
        Lw = 1.52
        fxp = 10 + Lw * math.sin(ang * 1.35)
        fyp = yh + sgn * Lw * math.cos(ang * 1.35)
        q = [P(10, yh, 1.05), P(fxp, fyp, 1.05), P(fxp, fyp, 4.35), P(10, yh, 4.35)]
        shade = mix(STEEL[2], STEEL[1], ang)
        r.poly(q, fill=shade, outline=(236, 242, 248), w=0.8)
        for fr in (0.3, 0.7):
            xr = 10 + (fxp - 10) * fr; yr = yh + (fyp - yh) * fr
            r.line([P(xr, yr, 1.1), P(xr, yr, 4.3)], (108, 118, 134), 1.3)
        xm, ym = 10 + (fxp - 10) * 0.93, yh + (fyp - yh) * 0.93
        if side == "r":
            r.poly([P(xm, ym, 4.18), P(xm, ym - 0.1 * (1 - ang), 4.18), P(xm, ym - 0.1 * (1 - ang), 4.3),
                    P(xm, ym, 4.3)], fill=(40, 46, 56))
    # door sensor on the header
    cub(10.0, 1.62, 4.36, 0.08, 0.28, 0.07, ((40, 46, 56), (30, 36, 46), (36, 42, 52)))
    sx, sy = P(10.06, 1.76, 4.42)
    dcol = mix(GREEN, RED, door_alert)
    r.circ(sx, sy, 2.4, fill=dcol)
    r.glow("c", sx, sy, 8 + 14 * door_alert, ga(dcol, 0.9))
    # tail lights
    for yy in (0.25, 2.95):
        tx_, ty_ = P(10, yy, 1.2)
        r.circ(tx_, ty_, 3, fill=(255, 70, 60))
        r.glow("c", tx_, ty_, 9, ga((255, 60, 50), 0.6))
    ang = -tl * 9 if moving else 0
    for wx in (-1.9, 6.9, 8.3):
        wheel(r, iso, wx + tx, 3.25, 0.55, 0.55, ang)


# ------------------------------------------------------------------ map widget
ROUTE = [(0.07, 0.72), (0.2, 0.64), (0.33, 0.6), (0.45, 0.5), (0.58, 0.47), (0.7, 0.38), (0.84, 0.32), (0.93, 0.24)]


def route_point(f):
    seg = [math.dist(ROUTE[i], ROUTE[i + 1]) for i in range(len(ROUTE) - 1)]
    total = sum(seg); d = f * total
    for i, L in enumerate(seg):
        if d <= L:
            k = d / L
            return (lerp(ROUTE[i][0], ROUTE[i + 1][0], k), lerp(ROUTE[i][1], ROUTE[i + 1][1], k)), i
        d -= L
    return ROUTE[-1], len(seg) - 1


def draw_map(r, x0, y0, x1, y1, f, a, tl):
    r.rect(x0, y0, x1, y1, 8, fill=fa((8, 16, 28), a), outline=fa(EDGE, a), w=1)
    for gx in np.arange(x0 + 30, x1, 42):
        r.line([(gx, y0 + 2), (gx, y1 - 2)], fa((16, 28, 46), a), 0.8)
    for gy in np.arange(y0 + 30, y1, 42):
        r.line([(x0 + 2, gy), (x1 - 2, gy)], fa((16, 28, 46), a), 0.8)

    def M(p): return (lerp(x0, x1, p[0]), lerp(y0, y1, p[1]))
    for road_ in ([(0.0, 0.3), (0.4, 0.2), (1.0, 0.1)], [(0.1, 1.0), (0.3, 0.6), (0.5, 0.0)],
                  [(0.55, 1.0), (0.62, 0.45), (0.8, 0.0)], [(0.0, 0.85), (0.6, 0.8), (1.0, 0.62)]):
        r.line([M(p) for p in road_], fa((34, 50, 72), a), 1.6)
    pts = [M(p) for p in ROUTE]
    r.line(pts, fa((36, 70, 120), a), 4)
    cur, idx = route_point(f)
    done = pts[:idx + 1] + [M(cur)]
    r.line(done, fa(BLUE, a), 4)
    r.glow("l", done, 6, ga(BLUE, 0.5 * a))
    for p, name in ((ROUTE[0], "HYDERABAD"), (ROUTE[-1], "VIJAYAWADA")):
        mx, my = M(p)
        r.circ(mx, my, 5, fill=fa(TEXT, a))
        r.text(mx + 10, my + 8, name, 12, fa(MUTED, a), "SemiBold")
    mx, my = M(cur)
    pulse = (tl * 1.4) % 1
    r.circ(mx, my, 8 + pulse * 18, outline=fa(BLUE, a * (1 - pulse)), w=1.5)
    r.circ(mx, my, 7, fill=fa(BLUE, a))
    r.circ(mx, my, 3, fill=fa(WHITE, a))
    r.glow("c", mx, my, 16, ga(BLUE, 0.8 * a))


# ------------------------------------------------------------------ SCENE 1 — the problem
PROBLEMS = [
    ("TEMPERATURE FLUCTUATIONS", "±6 °C swings spoil produce", (-0.35, 1.6, 4.85), (110, 230)),
    ("NO REAL-TIME TRACKING", "where is the shipment now?", (-1.6, 1.6, 4.0), (110, 330)),
    ("HUMIDITY VARIATIONS", "dehydration · mould", (3.2, 3.2, 3.9), (110, 520)),
    ("UNAUTHORISED DOOR OPENING", "pilferage · warm air ingress", (10, 1.6, 2.8), (1440, 300)),
    ("EXCESSIVE STACKING WEIGHT", "bottom crates crushed", (6.0, 3.2, 1.7), (1440, 560)),
    ("SUDDEN BRAKING · VIBRATION", "bruising and impact damage", (8.3, 3.25, 0.55), (1440, 780)),
]


def s1(r, tl):
    cx, cy, z = keys(tl, [(0, (990, 470, 0.93)), (6.4, (975, 500, 1.04))])
    r.cam = (cx, cy, z)
    road(r, TI, tl, 7.0)
    truck(r, TI, tl)
    anchors = [r.scr(*TI.p(*p[2])) for p in PROBLEMS]
    with ui(r):
        fade = 1 - prog(tl, 5.9, 6.5)
        scene_tag(r, "01", "THE CHALLENGE", prog(tl, 0.3, 0.9) * fade)
        for k, (title, sub, _, box) in enumerate(PROBLEMS):
            a = eo(prog(tl, 0.8 + k * 0.62, 1.2 + k * 0.62)) * fade
            callout(r, anchors[k], box, title, sub, ORANGE, a, wmin=330)


def title_card(r, tl, a):
    with ui(r):
        r.rect(0, 0, W, H, 0, fill=fa((4, 8, 16), 0.0))
        paste_logo(r, 960, 330, 210, a)
        r.text(960, 520, "FRESHSHIELD", 108, fa(TEXT, a), "Bold", "mm")
        wline = 640 * eo(prog(tl, 6.9, 7.8))
        r.line([(960 - wline / 2, 592), (960 + wline / 2, 592)], fa(ORANGE, a), 2.5)
        r.glow("l", [(960 - wline / 2, 592), (960 + wline / 2, 592)], 8, ga(ORANGE, 0.8 * a))
        r.text(960, 636, "Intelligent Fresh Produce Transit and Quality Retention System", 30, fa(MUTED, a),
               "SemiLight", "mm")


# ------------------------------------------------------------------ SCENE 2 — container cutaway
def crate_top_cam(z=3.0):
    X, Y = NEAR_CRATE
    x, y = CI.p(X + CD[0] / 2, Y + CD[1] / 2, 0.47 + 3 * 0.75)
    return (x + 70 / z, y + 10 / z, z)


def s2(r, tl):
    ct = crate_top_cam()
    r.cam = keys(tl, [(0, (930, 520, 0.9)), (3.0, (930, 520, 0.99)), (5.3, (930, 520, 0.99)), (7.2, ct), (9, ct)])
    container_scene(r, tl, {})
    P = CI.p
    A = lambda X, Y, Z: r.scr(*P(X, Y, Z))
    a_ev = A(0.4, 2.3, 4.85); a_pal = A(11.7, 4.3, 0.2); a_cr = A(7.9, 2.33, 1.5); a_air = A(6.0, 2.0, 4.6)
    x0, y0 = CI.p(NEAR_CRATE[0], NEAR_CRATE[1], 2.7)
    a_div = A(NEAR_CRATE[0] + CD[0] / 3, NEAR_CRATE[1] + CD[1] * 0.75, 2.7)
    a_cush = A(NEAR_CRATE[0] + CD[0] * 5 / 6, NEAR_CRATE[1] + CD[1] * 0.25, 2.69)
    a_comp = A(NEAR_CRATE[0] + CD[0] * 0.5, NEAR_CRATE[1] + CD[1] * 0.75, 2.72)
    with ui(r):
        scene_tag(r, "02", "REFRIGERATED CONTAINER · CUTAWAY", prog(tl, 0.2, 0.8))
        f1 = eo(prog(tl, 1.0, 1.5)) * (1 - prog(tl, 5.0, 5.5))
        callout(r, a_ev, (150, 140), "REFRIGERATION UNIT", "evaporator holds the set temperature", BLUE, f1)
        callout(r, a_air, (1040, 120), "COLD AIR CIRCULATION", "setpoint 10.5 °C for mango", CYAN, eo(prog(tl, 1.5, 2.0)) * (1 - prog(tl, 5.0, 5.5)))
        callout(r, a_cr, (1460, 360), "REUSABLE HDPE CRATES", "stacked securely, 3 levels", GREEN, eo(prog(tl, 2.0, 2.5)) * (1 - prog(tl, 5.0, 5.5)))
        callout(r, a_pal, (1460, 900), "PALLETS", "systematic 2 × 3 arrangement", AMBER, eo(prog(tl, 2.5, 3.0)) * (1 - prog(tl, 5.0, 5.5)))
        f2 = eo(prog(tl, 7.2, 7.7))
        callout(r, a_div, (180, 210), "REMOVABLE DIVIDERS", "reconfigurable compartments", BLUE, f2)
        callout(r, a_cush, (1330, 820), "PROTECTIVE CUSHIONING", "foam ring under every fruit", GREEN, eo(prog(tl, 7.5, 8.0)))
        callout(r, a_comp, (1330, 200), "INDIVIDUAL FRUIT COMPARTMENTS", "no fruit touches another", AMBER, eo(prog(tl, 7.8, 8.3)))


# ------------------------------------------------------------------ SCENE 3 — sensors
def th_cam(z=2.1):
    x, y = CI.p(*TH_SENSOR)
    return (x + 230 / z, y + 120 / z, z)


def plate_cam(z=1.75):
    x, y = CI.p(*PLATE_ANCHOR)
    return (x - 60 / z, y - 210 / z, z)


def vib_cam(z=2.2):
    x, y = CI.p(*VIB_SENSOR)
    return (x + 260 / z, y - 60 / z, z)


def s3a(r, tl):
    r.cam = keys(tl, [(0, crate_top_cam()), (1.3, th_cam()), (4, th_cam(2.25))])
    ab = prog(tl, 2.5, 3.1)
    container_scene(r, tl, {"th_alert": ab})
    ax, ay = r.scr(*CI.p(*TH_SENSOR))
    for k in range(3):
        ph = (tl * 0.9 + k / 3) % 1
        r_ = (20 + ph * 70)
        with ui(r):
            r.circ(ax, ay, r_ * r.z if False else r_, outline=fa(mix(BLUE, ORANGE, ab), (1 - ph) * 0.7), w=1.4)
    temp = 10.6 + 0.08 * math.sin(tl * 5) + 3.3 * ease(ab)
    rh = 87 - 9 * ease(ab) + 0.6 * math.sin(tl * 3)
    with ui(r):
        scene_tag(r, "03A", "SMART SENSORS · TEMPERATURE & HUMIDITY", prog(tl, 0.8, 1.3))
        a = eo(prog(tl, 1.2, 1.7))
        col = mix(BLUE, ORANGE, ab)
        callout(r, (ax, ay), (ax + 120, ay - 250), "TEMPERATURE & HUMIDITY SENSOR", "inside the refrigerated container",
                col, a)
        bx, by = ax + 120, ay - 170
        panel(r, bx, by, bx + 420, by + 170, a, edge=col, accent=col)
        r.text(bx + 24, by + 18, "TEMPERATURE", 13, fa(MUTED, a), "SemiBold")
        r.text(bx + 24, by + 38, f"{temp:4.1f} °C", 44, fa(mix(TEXT, ORANGE, ab), a), "Bold")
        r.text(bx + 230, by + 18, "HUMIDITY", 13, fa(MUTED, a), "SemiBold")
        r.text(bx + 230, by + 38, f"{rh:3.0f} %RH", 44, fa(mix(TEXT, ORANGE, ab), a), "Bold")
        r.text(bx + 24, by + 102, "streaming to monitoring system every 3 s", 13, fa(MUTED, a))
        if ab > 0:
            chip(r, bx + 24, by + 126, "ABNORMAL VARIATION DETECTED", ORANGE, a * ab)


def s3b(r, tl):
    r.cam = keys(tl, [(0, th_cam(2.25)), (1.1, plate_cam()), (4.5, plate_cam(1.85))])
    extra = prog(tl, 1.2, 2.1)
    load = 486 + 62 * ease(prog(tl, 2.0, 2.4))
    la = prog(tl, 2.2, 2.5)
    container_scene(r, tl, {"extra": extra, "load_alert": la})
    ax, ay = r.scr(*CI.p(*PLATE_ANCHOR))
    with ui(r):
        scene_tag(r, "03B", "SMART SENSORS · LOAD SENSOR", prog(tl, 0.8, 1.3))
        a = eo(prog(tl, 1.0, 1.5))
        col = mix(GREEN, ORANGE, la)
        callout(r, (ax, ay), (ax + 150, ay - 330), "LOAD SENSOR", "beneath the bottom pallet", col, a)
        bx, by = ax + 150, ay - 250
        panel(r, bx, by, bx + 440, by + 190, a, edge=col, accent=col)
        r.text(bx + 24, by + 18, "TOTAL LOAD ON BOTTOM LEVEL", 13, fa(MUTED, a), "SemiBold")
        r.text(bx + 24, by + 40, f"{load:3.0f} kg", 50, fa(mix(TEXT, ORANGE, la), a), "Bold")
        r.text(bx + 260, by + 60, "LIMIT 520 kg", 16, fa(MUTED, a), "SemiBold")
        r.rect(bx + 24, by + 112, bx + 416, by + 124, 6, fill=fa((30, 44, 64), a))
        fill_w = 392 * clamp(load / 600)
        r.rect(bx + 24, by + 112, bx + 24 + fill_w, by + 124, 6, fill=fa(col, a))
        lim_x = bx + 24 + 392 * 520 / 600
        r.line([(lim_x, by + 106), (lim_x, by + 130)], fa(TEXT, a), 2)
        if la > 0:
            chip(r, bx + 24, by + 142, "OVERLOAD ALERT", RED, a * la, solid=True)
        for k, who in enumerate(("DRIVER NOTIFIED", "TRANSPORTER NOTIFIED")):
            na = eo(prog(tl, 2.8 + k * 0.45, 3.2 + k * 0.45))
            if na > 0:
                nx, ny = bx + k * 300, by + 206
                panel(r, nx, ny, nx + 280, ny + 50, na, edge=ORANGE)
                icon(r, "bell", nx + 28, ny + 25, 20, fa(ORANGE, na))
                r.text(nx + 52, ny + 16, who, 15, fa(TEXT, na), "SemiBold")


def s3c(r, tl):
    base = keys(tl, [(0, plate_cam(1.85)), (1.0, vib_cam()), (4, vib_cam(2.3))])
    hit = prog(tl, 1.8, 1.85) * (1 - prog(tl, 1.85, 2.6))
    r.cam = base
    r.shake = (math.sin(tl * 80) * 10 * hit, math.cos(tl * 67) * 8 * hit)
    va = prog(tl, 1.8, 1.9) * (1 - prog(tl, 3.4, 4.0) * 0.6)
    container_scene(r, tl, {"vib_alert": va})
    ax, ay = r.scr(*CI.p(*VIB_SENSOR))
    with ui(r):
        scene_tag(r, "03C", "SMART SENSORS · VIBRATION & BRAKING", prog(tl, 0.7, 1.2))
        a = eo(prog(tl, 0.9, 1.4))
        col = mix(BLUE, ORANGE, va)
        callout(r, (ax, ay), (ax + 140, ay - 330), "VIBRATION SENSOR", "3-axis accelerometer on the pallet", col, a)
        bx, by = ax + 140, ay - 250
        panel(r, bx, by, bx + 560, by + 250, a, edge=col, accent=col)
        r.text(bx + 24, by + 16, "ACCELERATION  (g)", 13, fa(MUTED, a), "SemiBold")
        gx0, gx1, gy0, gy1 = bx + 24, bx + 536, by + 44, by + 160
        r.line([(gx0, (gy0 + gy1) / 2), (gx1, (gy0 + gy1) / 2)], fa(DIM, a), 1)
        pts = []
        for i in range(120):
            u = i / 119
            tt = tl - (1 - u) * 2.2
            v = 0.12 * math.sin(tt * 37) * math.sin(tt * 5.3) + 0.05 * math.sin(tt * 71)
            if 1.8 < tt < 2.2:
                v += -0.68 * math.exp(-((tt - 1.86) * 9) ** 2) * math.cos((tt - 1.86) * 40)
            pts.append((lerp(gx0, gx1, u), (gy0 + gy1) / 2 - v * 70))
        r.line(pts, fa(col, a), 1.8)
        r.glow("l", pts, 4, ga(col, 0.5 * a))
        if va > 0:
            chip(r, bx + 24, by + 176, "SUDDEN BRAKING  −0.68 g", ORANGE, a * va)
            chip(r, bx + 290, by + 176, "WARNING SENT TO DASHBOARD", ORANGE, a * prog(tl, 2.3, 2.7))
        # road inset: truck on a rough road
        ix0, iy0 = 70, 760
        panel(r, ix0, iy0, ix0 + 520, iy0 + 230, a, title="ROAD PROFILE")
        off = tl * 140
        rp = []
        for i in range(53):
            x = ix0 + 20 + i * 9.4
            rp.append((x, iy0 + 190 + 6 * math.sin((x + off) * 0.06) + 4 * math.sin((x + off) * 0.17)))
        r.line(rp, fa((90, 104, 124), a), 2)
        bump = 6 * math.sin(off * 0.06) + 8 * math.sin(tl * 13) * hit
        tx0 = ix0 + 170; tyb = iy0 + 172 + bump
        r.rect(tx0, tyb - 64, tx0 + 190, tyb, 3, fill=fa((190, 200, 212), a))
        r.rect(tx0 + 194, tyb - 46, tx0 + 246, tyb, 4, fill=fa(CAB[0], a))
        for wx in (tx0 + 30, tx0 + 150, tx0 + 222):
            r.circ(wx, tyb + 6, 11, fill=fa((20, 22, 28), a))
            r.circ(wx, tyb + 6, 5, fill=fa((120, 130, 142), a))
        if hit > 0.05:
            chip(r, tx0 + 30, iy0 + 44, "IMPACT", ORANGE, a * min(1, hit * 3))


def gps_cam(z=2.3):
    x, y = TI.p(-1.6, 1.6, 3.8)
    return (x + 360 / z, y + 150 / z, z)


def door_cam(z=1.9):
    x, y = TI.p(10, 1.6, 2.8)
    return (x - 300 / z, y - 40 / z, z)


def s3d(r, tl):
    r.cam = keys(tl, [(0, (990, 480, 1.0)), (1.1, gps_cam()), (4, gps_cam(2.4))])
    road(r, TI, tl, 7.0)
    gp = 0.6 + 0.4 * math.sin(tl * 6)
    truck(r, TI, tl, gps=gp)
    gx, gy = r.scr(*TI.p(-1.6, 1.6, 4.05))
    with ui(r):
        for k in range(3):
            ph = (tl * 0.8 + k / 3) % 1
            r.arc(gx, gy, 20 + ph * 90, 200, 340, fa(CYAN, (1 - ph) * 0.8), 2)
        scene_tag(r, "03D", "SMART SENSORS · GPS TRACKING", prog(tl, 0.7, 1.2))
        a = eo(prog(tl, 1.0, 1.5))
        callout(r, (gx, gy), (gx - 520, gy + 120), "GPS TRACKING MODULE", "mounted on the cab roof", CYAN, a)
        mx0, my0, mx1, my1 = 1110, 170, 1850, 760
        panel(r, mx0, my0, mx1, my1, a, edge=EDGE, title="LIVE SHIPMENT LOCATION")
        f = 0.32 + 0.22 * prog(tl, 0.0, 4.0)
        draw_map(r, mx0 + 18, my0 + 50, mx1 - 18, my1 - 90, f, a, tl)
        lat = 17.0521 - f * 0.4; lon = 79.2674 + f * 1.3
        r.text(mx0 + 22, my1 - 72, f"LAT {lat:.4f}° N   LON {lon:.4f}° E", 18, fa(TEXT, a), "Regular", face="mono")
        r.text(mx0 + 22, my1 - 40, f"SPEED 62 km/h   ·   ETA 2 h {14 - int(tl):02d} min   ·   NH65", 15, fa(MUTED, a), "SemiBold")


def s3e(r, tl):
    r.cam = keys(tl, [(0, gps_cam(2.4)), (1.1, door_cam()), (4.5, door_cam(2.0))])
    road(r, TI, tl, 5.0)
    op = ease(prog(tl, 1.3, 2.4))
    da = prog(tl, 1.4, 1.6)
    truck(r, TI, tl, door_r=op, door_alert=da)
    sx, sy = r.scr(*TI.p(10.06, 1.76, 4.42))
    with ui(r):
        scene_tag(r, "03E", "SMART SENSORS · DOOR SENSOR", prog(tl, 0.7, 1.2))
        a = eo(prog(tl, 1.0, 1.5))
        col = mix(GREEN, RED, da)
        callout(r, (sx, sy), (sx - 600, sy - 210), "MAGNETIC DOOR SENSOR", "reed switch on the door frame", col, a)
        bx, by = 120, 640
        panel(r, bx, by, bx + 470, by + 130, a, edge=col, accent=col)
        r.text(bx + 24, by + 18, "DOOR STATUS", 13, fa(MUTED, a), "SemiBold")
        icon(r, "door", bx + 46, by + 78, 46, fa(col, a))
        r.text(bx + 90, by + 50, "OPEN" if da > 0.5 else "CLOSED", 50, fa(col, a), "Bold")
        r.text(bx + 300, by + 60, "in transit · 14:41:07", 14, fa(MUTED, a))
        for k, who in enumerate(("DRIVER NOTIFIED", "TRANSPORTER NOTIFIED")):
            na = eo(prog(tl, 2.6 + k * 0.4, 3.0 + k * 0.4))
            if na > 0:
                nx, ny = 120 + k * 300, 800
                panel(r, nx, ny, nx + 280, ny + 54, na, edge=RED)
                icon(r, "bell", nx + 28, ny + 27, 20, fa(RED, na))
                r.text(nx + 52, ny + 17, who, 15, fa(TEXT, na), "SemiBold")


# ------------------------------------------------------------------ SCENE 4 — data pipeline
SENS = [("TEMPERATURE", "thermo", lambda t: f"{10.6 + 0.15 * math.sin(t * 1.3):.1f} °C"),
        ("HUMIDITY", "drop", lambda t: f"{86 + 1.2 * math.sin(t * 0.9):.0f} %RH"),
        ("LOAD", "weight", lambda t: "486 kg"),
        ("VIBRATION", "vib", lambda t: f"{0.11 + 0.03 * abs(math.sin(t * 3.1)):.2f} g"),
        ("GPS", "pin", lambda t: f"17.05N 79.{2674 + int(t * 9) % 300:04d}E"),
        ("DOOR", "door", lambda t: "CLOSED")]
CHAIN = [("INTERNET", "MQTT over TLS · 4G / Wi-Fi", "cloud"), ("CLOUD BACKEND", "validation · rules engine", "server"),
         ("AMAZON DYNAMODB", "every reading stored", "db"), ("ML PREDICTION MODEL", "spoilage risk 0–100", "ml"),
         ("FRESHSHIELD DASHBOARD", "live web dashboard", "mon")]
CHAIN_X = [790, 1015, 1240, 1465, 1690]
CY4 = 470


def node_icon(r, kind, x, y, col):
    if kind == "cloud":
        for cx_, cy_, rr in ((-14, 4, 13), (0, -6, 17), (16, 4, 12)):
            r.circ(x + cx_, y + cy_, rr, fill=col)
        r.rect(x - 26, y + 2, x + 28, y + 16, 7, fill=col)
    elif kind == "server":
        for k in range(3):
            r.rect(x - 24, y - 20 + k * 14, x + 24, y - 9 + k * 14, 2, outline=col, w=1.5)
            r.circ(x + 17, y - 14.5 + k * 14, 2, fill=col)
    elif kind == "db":
        r.rect(x - 20, y - 14, x + 20, y + 16, 2, fill=mix(col, DARK, 0.5))
        for yy in (-14, 1, 16):
            r.circ(x, y + yy, 20, outline=col, w=1.4) if False else None
            r.d.ellipse([r.cv(x - 20, y + yy - 6)[0], r.cv(x - 20, y + yy - 6)[1],
                         r.cv(x + 20, y + yy + 6)[0], r.cv(x + 20, y + yy + 6)[1]],
                        fill=mix(col, DARK, 0.35), outline=col, width=r.lw(1.4))
    elif kind == "ml":
        pts = [(-22, -12), (-22, 12), (0, -18), (0, 0), (0, 18), (22, -8), (22, 10)]
        for a_ in (0, 1):
            for b_ in (2, 3, 4):
                r.line([(x + pts[a_][0], y + pts[a_][1]), (x + pts[b_][0], y + pts[b_][1])], mix(col, DARK, 0.4), 1)
        for a_ in (2, 3, 4):
            for b_ in (5, 6):
                r.line([(x + pts[a_][0], y + pts[a_][1]), (x + pts[b_][0], y + pts[b_][1])], mix(col, DARK, 0.4), 1)
        for p in pts:
            r.circ(x + p[0], y + p[1], 4.5, fill=col)
    elif kind == "mon":
        r.rect(x - 28, y - 18, x + 28, y + 14, 3, outline=col, w=1.6)
        r.line([(x - 20, y + 6), (x - 8, y - 4), (x + 4, y + 2), (x + 20, y - 10)], col, 1.6)
        r.line([(x, y + 14), (x, y + 21)], col, 1.6)
        r.line([(x - 12, y + 22), (x + 12, y + 22)], col, 1.6)


def s4(r, tl):
    with ui(r):
        scene_tag(r, "04", "IoT DATA TRANSMISSION & CLOUD CONNECTIVITY", prog(tl, 0.2, 0.7))
        r.text(56, 82, "sensors  →  ESP32  →  internet  →  cloud backend  →  DynamoDB  →  ML prediction  →  dashboard",
               16, fa(MUTED, prog(tl, 0.4, 1.0)))
        cards_y = [170 + k * 104 for k in range(6)]
        chip_x0, chip_x1, chip_y0, chip_y1 = 470, 640, CY4 - 95, CY4 + 95
        # sensor -> ESP32 lines and packets
        for k, (name, ic, fn) in enumerate(SENS):
            a = eo(prog(tl, 0.3 + k * 0.12, 0.7 + k * 0.12))
            y = cards_y[k] + 42
            ey = lerp(chip_y0 + 20, chip_y1 - 20, k / 5)
            pts = [(330, y), (400, y), (430, ey), (chip_x0, ey)]
            r.line(pts, fa((34, 64, 104), a), 1.4)
            if tl > 1.2:
                for j in range(2):
                    s = (tl * 0.75 + k * 0.17 + j * 0.5) % 1
                    px = lerp(330, chip_x0, s)
                    py = y if px < 400 else (lerp(y, ey, (px - 400) / 30) if px < 430 else ey)
                    r.circ(px, py, 3.2, fill=BLUE)
                    r.glow("c", px, py, 9, ga(BLUE, 0.8))
            panel(r, 70, cards_y[k], 330, cards_y[k] + 84, a, edge=EDGE)
            icon(r, ic, 110, cards_y[k] + 42, 30, fa(CYAN, a))
            r.text(144, cards_y[k] + 16, name, 13, fa(MUTED, a), "SemiBold")
            r.text(144, cards_y[k] + 38, fn(tl), 20, fa(TEXT, a), "Regular", face="mono")
        # ESP32 chip
        a = eo(prog(tl, 0.9, 1.4))
        for k in range(9):
            yy = chip_y0 + 18 + k * 19
            r.line([(chip_x0 - 10, yy), (chip_x0, yy)], fa((150, 160, 176), a), 2)
            r.line([(chip_x1, yy), (chip_x1 + 10, yy)], fa((150, 160, 176), a), 2)
        for k in range(7):
            xx = chip_x0 + 22 + k * 21
            r.line([(xx, chip_y0 - 10), (xx, chip_y0)], fa((150, 160, 176), a), 2)
            r.line([(xx, chip_y1), (xx, chip_y1 + 10)], fa((150, 160, 176), a), 2)
        pulse = 0.5 + 0.5 * math.sin(tl * 6)
        r.rect(chip_x0, chip_y0, chip_x1, chip_y1, 8, fill=fa((22, 26, 34), a), outline=fa(mix(EDGE, BLUE, pulse), a), w=1.6)
        r.rect(chip_x0 + 22, chip_y0 + 22, chip_x1 - 22, chip_y1 - 22, 4, outline=fa((60, 70, 86), a), w=1)
        r.text((chip_x0 + chip_x1) / 2, CY4 - 16, "ESP32", 34, fa(TEXT, a), "Bold", "mm")
        r.text((chip_x0 + chip_x1) / 2, CY4 + 22, "IoT CONTROLLER", 11, fa(MUTED, a), "SemiBold", "mm")
        r.glow("p", [(chip_x0, chip_y0), (chip_x1, chip_y0), (chip_x1, chip_y1), (chip_x0, chip_y1)], ga(BLUE, 0.18 * pulse * a))
        # chain
        prev_x = chip_x1 + 10
        for k, (title, sub, ic) in enumerate(CHAIN):
            na = eo(prog(tl, 1.4 + k * 0.35, 1.8 + k * 0.35))
            cx = CHAIN_X[k]
            x0, x1 = cx - 95, cx + 95
            r.line([(prev_x, CY4), (x0, CY4)], fa((40, 84, 136), na), 2)
            r.poly([(x0, CY4), (x0 - 9, CY4 - 5), (x0 - 9, CY4 + 5)], fill=fa((40, 84, 136), na))
            if tl > 1.8 + k * 0.35:
                for j in range(3):
                    s = (tl * 1.3 + j / 3 + k * 0.11) % 1
                    px = lerp(prev_x, x0 - 4, s)
                    r.circ(px, CY4, 3.4, fill=BLUE)
                    r.glow("c", px, CY4, 9, ga(BLUE, 0.9))
            act = 0.5 + 0.5 * math.sin(tl * 5 - k)
            panel(r, x0, CY4 - 85, x1, CY4 + 85, na, edge=mix(EDGE, BLUE, act * 0.6))
            node_icon(r, ic, cx, CY4 - 34, fa(CYAN if ic != "ml" else AMBER, na))
            r.text(cx, CY4 + 20, title, 14 if len(title) < 18 else 12.5, fa(TEXT, na), "Bold", "mm")
            r.text(cx, CY4 + 46, sub, 11.5, fa(MUTED, na), "Regular", "mm")
            prev_x = x1
        # live records table
        ta = eo(prog(tl, 2.6, 3.1))
        tx0, ty0, tx1, ty1 = 700, 610, 1345, 1000
        panel(r, tx0, ty0, tx1, ty1, ta, title="DYNAMODB · LIVE RECORDS")
        cols = [("TIME", 0), ("TEMP °C", 120), ("RH %", 230), ("LOAD kg", 320), ("VIB g", 430), ("DOOR", 520)]
        for name, ox in cols:
            r.text(tx0 + 24 + ox, ty0 + 52, name, 12, fa(MUTED, ta), "SemiBold")
        n_rows = int(max(0, tl - 2.8) / 0.55)
        for i in range(min(8, n_rows)):
            idx = n_rows - i
            rt = idx * 0.55
            y = ty0 + 80 + i * 36
            ra = ta * (1 - i * 0.09) * (eo(prog(tl, 2.8 + idx * 0.55, 3.05 + idx * 0.55)) if i == 0 else 1)
            vals = [fmt_clock(idx * 3 + 7), f"{10.6 + 0.15 * math.sin(rt * 1.3):.1f}", f"{86 + 1.2 * math.sin(rt):.0f}",
                    "486", f"{0.11 + 0.03 * abs(math.sin(rt * 3.1)):.2f}", "CLOSED"]
            for (name, ox), v in zip(cols, vals):
                r.text(tx0 + 24 + ox, y, v, 15, fa(TEXT if i == 0 else MUTED, ra), "Regular", face="mono")
        # prediction panel
        pa = eo(prog(tl, 3.2, 3.7))
        px0, py0, px1, py1 = 1370, 610, 1850, 1000
        panel(r, px0, py0, px1, py1, pa, title="ML PREDICTION · LIVE")
        gx, gy = px0 + 110, py0 + 170
        risk = 11 + 2 * math.sin(tl)
        r.arc(gx, gy, 70, 0, 360, fa((30, 44, 64), pa), 12)
        r.arc(gx, gy, 70, -90, -90 + 360 * risk / 100, fa(GREEN, pa), 12)
        r.text(gx, gy - 6, f"{risk:.0f}", 44, fa(GREEN, pa), "Bold", "mm")
        r.text(gx, gy + 30, "RISK / 100", 11, fa(MUTED, pa), "SemiBold", "mm")
        probs = [("NORMAL", 0.91, GREEN), ("ENVIRONMENTAL STRESS", 0.05, AMBER), ("MECHANICAL STRESS", 0.03, ORANGE),
                 ("SECURITY EVENT", 0.01, RED)]
        for i, (nm, pv, c) in enumerate(probs):
            yy = py0 + 70 + i * 52
            r.text(px0 + 220, yy, nm, 11.5, fa(MUTED, pa), "SemiBold")
            r.rect(px0 + 220, yy + 20, px1 - 30, yy + 30, 5, fill=fa((30, 44, 64), pa))
            r.rect(px0 + 220, yy + 20, px0 + 220 + (px1 - 250 - px0) * pv, yy + 30, 5, fill=fa(c, pa))
        r.text(px0 + 26, py1 - 56, "condition: NORMAL  ·  confidence 0.97", 14, fa(TEXT, pa), "SemiBold")


# ------------------------------------------------------------------ SCENE 5 — dashboard
def T5(u):
    if u < 3.0:
        return 10.8 + 0.12 * math.sin(u * 1.6)
    return lerp(10.8, 14.6, ease(prog(u, 3.0, 5.2))) + 0.08 * math.sin(u * 2.3)


def dash_header(r, a, title="CONTROL ROOM"):
    r.rect(0, 0, W, 84, 0, fill=fa((8, 15, 28), a))
    r.line([(0, 84), (W, 84)], fa(EDGE, a), 1)
    paste_logo(r, 70, 42, 64, a)
    r.text(118, 22, "FRESHSHIELD", 24, fa(TEXT, a), "Bold")
    r.text(118, 52, title, 12, fa(ORANGE, a), "SemiBold")
    r.text(760, 30, "SHIPMENT FS-2041  ·  MANGO  ·  HYDERABAD → VIJAYAWADA  ·  TRUCK TS09 UB 4471", 15, fa(MUTED, a), "SemiBold")


def tile(r, x0, y0, x1, y1, title, a, edge=EDGE):
    panel(r, x0, y0, x1, y1, a, edge=edge)
    r.text(x0 + 22, y0 + 18, title, 13, fa(MUTED, a), "SemiBold")


def risk_gauge(r, x, y, rad, risk, a, thick=14):
    col = GREEN if risk < 40 else AMBER if risk < 60 else ORANGE if risk < 80 else RED
    r.arc(x, y, rad, 0, 360, fa((30, 44, 64), a), thick)
    r.arc(x, y, rad, -90, -90 + 360 * risk / 100, fa(col, a), thick)
    r.text(x, y - 6, f"{risk:.0f}", rad * 0.7, fa(col, a), "Bold", "mm")
    r.text(x, y + rad * 0.42, "RISK / 100", 11, fa(MUTED, a), "SemiBold", "mm")
    return col


def s5(r, tl):
    u = tl
    temp = T5(u)
    hot = prog(u, 4.0, 4.3)
    ident = prog(u, 5.0, 5.4)
    risk = 12 + 66 * ease(prog(u, 3.6, 5.6))
    a = eo(prog(u, 0.0, 0.6))
    dash_header(r, a)
    r.text(1700, 30, fmt_clock(u + 20), 20, fa(TEXT, a), "Regular", face="mono")
    r.circ(1860, 42, 6, fill=fa(GREEN, a * (0.6 + 0.4 * math.sin(u * 5))))
    # row 1
    tcol = mix(GREEN, ORANGE, hot)
    tile(r, 40, 108, 470, 300, "CONTAINER TEMPERATURE", a, edge=mix(EDGE, ORANGE, hot))
    r.text(62, 146, f"{temp:4.1f}", 74, fa(mix(TEXT, ORANGE, hot), a), "Bold")
    r.text(255, 168, "°C", 30, fa(MUTED, a), "SemiBold")
    r.text(62, 252, "target range 8 – 13 °C", 14, fa(MUTED, a))
    chip(r, 300, 154, "ABOVE LIMIT" if hot > 0.5 else "IN RANGE", tcol, a)
    if hot > 0:
        r.glow("p", [(40, 108), (470, 108), (470, 300), (40, 300)], ga(ORANGE, 0.16 * hot))
    tile(r, 490, 108, 920, 300, "RELATIVE HUMIDITY", a)
    r.text(512, 146, f"{86 + 0.8 * math.sin(u):.0f}", 74, fa(TEXT, a), "Bold")
    r.text(612, 168, "%RH", 30, fa(MUTED, a), "SemiBold")
    r.text(512, 252, "target range 78 – 90 %", 14, fa(MUTED, a))
    chip(r, 760, 154, "IN RANGE", GREEN, a)
    tile(r, 940, 108, 1370, 300, "TOTAL MEASURED LOAD", a)
    r.text(962, 146, "486", 74, fa(TEXT, a), "Bold")
    r.text(1088, 168, "kg", 30, fa(MUTED, a), "SemiBold")
    r.rect(962, 252, 1340, 262, 5, fill=fa((30, 44, 64), a))
    r.rect(962, 252, 962 + 378 * 486 / 600, 262, 5, fill=fa(GREEN, a))
    r.line([(962 + 378 * 520 / 600, 246), (962 + 378 * 520 / 600, 268)], fa(TEXT, a), 2)
    chip(r, 1190, 154, "BELOW LIMIT", GREEN, a)
    tile(r, 1390, 108, 1880, 300, "CONTAINER DOOR", a)
    icon(r, "door", 1440, 200, 60, fa(GREEN, a))
    r.text(1490, 160, "CLOSED", 60, fa(GREEN, a), "Bold")
    r.text(1492, 252, "magnetic sensor · secured", 14, fa(MUTED, a))
    # row 2
    tile(r, 40, 320, 920, 640, "GPS · SHIPMENT LOCATION", a)
    draw_map(r, 62, 360, 898, 620, 0.42 + 0.03 * u / 8.5, a, u)
    tile(r, 940, 320, 1370, 640, "VIBRATION & BRAKING EVENTS", a)
    pts = []
    for i in range(80):
        x = 962 + i * 5.1
        tt = u * 2 + i * 0.1
        pts.append((x, 420 + 22 * math.sin(tt * 3.7) * math.sin(tt * 0.7) + 6 * math.sin(tt * 11)))
    r.line(pts, fa(BLUE, a), 1.6)
    for k, (ev, tm, g) in enumerate((("SUDDEN BRAKING", "14:12:41", "−0.68 g"), ("ROUGH ROAD", "14:20:03", "0.42 g"),
                                     ("IMPACT", "14:24:55", "1.10 g"))):
        yy = 500 + k * 42
        r.circ(972, yy + 9, 5, fill=fa(ORANGE, a))
        r.text(988, yy, ev, 14, fa(TEXT, a), "SemiBold")
        r.text(1150, yy, tm, 14, fa(MUTED, a), face="mono")
        r.text(1275, yy, g, 14, fa(ORANGE, a), face="mono")
    tile(r, 1390, 320, 1880, 640, "SHIPMENT CONDITION · RISK", a, edge=mix(EDGE, ORANGE, hot))
    rc = risk_gauge(r, 1520, 490, 88, risk, a)
    cond = "AT RISK" if risk > 50 else "HEALTHY"
    r.text(1640, 420, "CONDITION", 12, fa(MUTED, a), "SemiBold")
    r.text(1640, 440, cond, 34, fa(rc, a), "Bold")
    r.text(1640, 500, "ML prediction model", 13, fa(MUTED, a))
    r.text(1640, 520, "class: ENVIRONMENTAL" if risk > 50 else "class: NORMAL", 13, fa(TEXT, a), "SemiBold")
    # row 3 — temperature trend
    tile(r, 40, 660, 1250, 1040, "TEMPERATURE TREND · LAST 30 MIN", a)
    cx0, cx1, cy0, cy1 = 70, 1220, 700, 1010

    def Y(v): return cy1 - (cy1 - cy0) * (v - 6) / 12
    r.rect(cx0, Y(13), cx1, Y(8), 0, fill=fa((14, 40, 34), a))
    for v, c, lbl in ((13, ORANGE, "upper limit 13 °C"), (8, ORANGE, "lower limit 8 °C")):
        r.line([(cx0, Y(v)), (cx1, Y(v))], fa(mix(c, DARK, 0.4), a), 1.2)
        r.text(cx1 - 6, Y(v) - 20, lbl, 12, fa(c, a), "SemiBold", "ra")
    hist = []
    for i in range(240):
        uu = -22 + i * (22 + u) / 239
        v = T5(uu) if uu >= 0 else 10.7 + 0.25 * math.sin(uu * 0.9) + 0.1 * math.sin(uu * 3.1)
        hist.append((lerp(cx0, cx1 - 160, i / 239), Y(v)))
    seg_col = [ORANGE if (cy1 - p[1]) / (cy1 - cy0) * 12 + 6 > 13 else GREEN for p in hist]
    for i in range(1, len(hist)):
        r.line([hist[i - 1], hist[i]], fa(seg_col[i], a), 2.2)
    r.circ(*hist[-1], 6, fill=fa(seg_col[-1], a))
    r.glow("c", hist[-1][0], hist[-1][1], 14, ga(seg_col[-1], a))
    # notifications
    tile(r, 1270, 660, 1880, 1040, "NOTIFICATIONS", a)
    items = [("14:30:12", "Route checkpoint reached · Suryapet", GREEN), ("14:24:55", "Impact 1.10 g recorded", ORANGE)]
    if ident > 0:
        items.insert(0, ("14:32:" + f"{int(20 + u):02d}", "TEMPERATURE ABOVE LIMIT → driver & transporter", ORANGE))
    for k, (tm, msg, c) in enumerate(items):
        ia = a * (ident if (k == 0 and ident > 0 and len(items) == 3) else 1)
        yy = 710 + k * 62
        r.rect(1292, yy, 1858, yy + 50, 6, fill=fa(PANEL2, ia), outline=fa(mix(EDGE, c, 0.5), ia), w=1)
        r.circ(1314, yy + 25, 6, fill=fa(c, ia))
        r.text(1332, yy + 8, msg, 14, fa(TEXT, ia), "SemiBold")
        r.text(1332, yy + 28, tm, 12, fa(MUTED, ia), face="mono")
    with ui(r):
        scene_tag(r, "05", "INTELLIGENT MONITORING DASHBOARD", 0)
        ta = eo(prog(u, 5.6, 6.0))
        if ta > 0:
            x0 = 1880 - 570 * ta
            y0 = 920
            panel(r, x0, y0, x0 + 540, y0 + 96, ta, edge=ORANGE, accent=ORANGE, fill=PANEL2)
            icon(r, "bell", x0 + 40, y0 + 48, 26, fa(ORANGE, ta))
            r.text(x0 + 72, y0 + 16, "NOTIFICATION SENT", 18, fa(ORANGE, ta), "Bold")
            r.text(x0 + 72, y0 + 44, "Temperature 14.6 °C above 13 °C limit", 14, fa(TEXT, ta), "SemiBold")
            r.text(x0 + 72, y0 + 66, "→ Driver (app + SMS)  ·  → Transporter", 13, fa(MUTED, ta))
        if ident > 0:
            chip(r, 1412, 596, "ABNORMAL CONDITION IDENTIFIED", ORANGE, ident, px=12)


# ------------------------------------------------------------------ SCENE 6 — automatic refrigeration control
def T6(u):
    if u < 1.6:
        return lerp(11.0, 14.6, ease(prog(u, 0, 1.6)))
    if u < 3.6:
        return 14.6 + 0.2 * prog(u, 1.6, 3.6)
    if u < 7.0:
        return 10.6 + (14.8 - 10.6) * math.exp(-(u - 3.6) / 0.85)
    if u < 8.6:
        return lerp(10.62, 6.9, ease(prog(u, 7.0, 8.6)))
    if u < 10.6:
        return 6.9 - 0.15 * prog(u, 8.6, 10.6)
    return 10.4 - (10.4 - 6.75) * math.exp(-(u - 10.6) / 0.9)


def OUT6(u):
    if u < 3.6:
        return 45
    if u < 7.0:
        return lerp(45, 92, ease(prog(u, 3.6, 4.2)))
    if u < 10.6:
        return 92 + 4 * prog(u, 7.0, 7.4)
    return lerp(96, 30, ease(prog(u, 10.6, 11.2))) + 15 * ease(prog(u, 12.2, 13.4))


STAGES = [("INTELLIGENT SYSTEM", "cloud backend + ML model"), ("AWS IoT CORE", "secure MQTT command"),
          ("ESP32 CONTROLLER", "in the truck"), ("REFRIGERATION CONTROL", "relay · setpoint interface"),
          ("REFRIGERATION UNIT", "compressor · evaporator")]
STAGE_X = [(60, 400), (450, 760), (810, 1120), (1170, 1500), (1550, 1860)]


def s6(r, tl):
    u = tl
    a = eo(prog(u, 0, 0.5))
    temp = T6(u); outp = OUT6(u)
    sit = 1 if u < 7.0 else 2
    with ui(r):
        scene_tag(r, "06", "AUTOMATIC INTELLIGENT REFRIGERATION CONTROL", a)
        # control chain
        cy = 230
        dec1 = prog(u, 1.7, 1.8) * (1 - prog(u, 2.2, 2.3)); dec2 = prog(u, 8.7, 8.8) * (1 - prog(u, 9.2, 9.3))
        for k, ((x0, x1), (title, sub)) in enumerate(zip(STAGE_X, STAGES)):
            hl = 0.0
            if k == 0:
                hl = max(dec1, dec2) * (0.5 + 0.5 * math.sin(u * 30))
            pk1 = prog(u, 2.2 + k * 0.33, 2.4 + k * 0.33) * (1 - prog(u, 2.6 + k * 0.33, 2.8 + k * 0.33))
            pk2 = prog(u, 9.2 + k * 0.33, 9.4 + k * 0.33) * (1 - prog(u, 9.6 + k * 0.33, 9.8 + k * 0.33))
            hl = max(hl, pk1, pk2)
            panel(r, x0, cy - 62, x1, cy + 62, a, edge=mix(EDGE, BLUE, hl), fill=PANEL2 if hl > 0.3 else PANEL)
            r.text((x0 + x1) / 2, cy - 14, title, 18, fa(TEXT, a), "Bold", "mm")
            r.text((x0 + x1) / 2, cy + 16, sub, 13, fa(MUTED, a), "Regular", "mm")
            if hl > 0:
                r.glow("p", [(x0, cy - 62), (x1, cy - 62), (x1, cy + 62), (x0, cy + 62)], ga(BLUE, 0.2 * hl))
            if k < 4:
                xa, xb = x1, STAGE_X[k + 1][0]
                r.line([(xa, cy), (xb - 8, cy)], fa((44, 90, 146), a), 2)
                r.poly([(xb, cy), (xb - 10, cy - 6), (xb - 10, cy + 6)], fill=fa((44, 90, 146), a))
        for t0, label in ((2.2, "INCREASE COOLING · 10.5 °C"), (9.2, "REDUCE COOLING · 10.5 °C")):
            if t0 <= u < t0 + 1.4:
                s = ease((u - t0) / 1.4)
                px = lerp(230, 1705, s)
                w = r.tw(label, 13, "Bold") + 26
                r.rect(px - w / 2, cy + 74, px + w / 2, cy + 102, 14, fill=BLUE)
                r.text(px, cy + 88, label, 13, DARK, "Bold", "mm")
                r.glow("c", px, cy + 88, 26, ga(BLUE, 0.7))
        # feedback loop
        fb_y = cy + 128
        r.line([(1705, cy + 62), (1705, fb_y), (230, fb_y), (230, cy + 62)], fa(mix(GREEN, DARK, 0.45), a), 1.4)
        for j in range(6):
            s = (u * 0.45 + j / 6) % 1
            px = lerp(1705, 230, s)
            r.circ(px, fb_y, 3, fill=fa(GREEN, a))
        r.text(967, fb_y + 12, "live temperature & humidity feedback every 3 s", 13, fa(GREEN, a), "SemiBold", "ma")
        # chart
        cx0, cy0, cx1, cy1 = 60, 420, 1020, 1000
        panel(r, cx0, cy0, cx1, cy1, a, title="CONTAINER TEMPERATURE · MANGO")
        sl = "SITUATION 1 · TEMPERATURE RISING" if sit == 1 else "SITUATION 2 · EXCESSIVE COOLING"
        chip(r, cx0 + 20, cy0 + 48, sl, ORANGE, a)
        gx0, gx1, gy0, gy1 = cx0 + 70, cx1 - 30, cy0 + 110, cy1 - 50

        def Y(v): return gy1 - (gy1 - gy0) * (v - 5) / 11
        def X(uu): return lerp(gx0, gx1, uu / 14)
        r.rect(gx0, Y(13), gx1, Y(8), 0, fill=fa((14, 42, 34), a))
        for v, lbl, c in ((13, "upper 13 °C", ORANGE), (8, "lower 8 °C", ORANGE), (10.5, "target 10.5 °C", GREEN)):
            r.line([(gx0, Y(v)), (gx1, Y(v))], fa(mix(c, DARK, 0.35), a), 1.3)
            r.text(gx0 - 10, Y(v), f"{v:g}", 12, fa(MUTED, a), "SemiBold", "rm")
            r.text(gx1 - 6, Y(v) - 18, lbl, 12, fa(c, a), "SemiBold", "ra")
        pts = []
        uu = 0.0
        while uu <= u:
            pts.append((X(uu), Y(T6(uu))))
            uu += 0.05
        for i in range(1, len(pts)):
            v = T6((i) * 0.05)
            c = ORANGE if (v > 13 or v < 8) else GREEN
            r.line([pts[i - 1], pts[i]], fa(c, a), 2.6)
        if pts:
            v = T6(u)
            c = ORANGE if (v > 13 or v < 8) else GREEN
            r.circ(*pts[-1], 7, fill=fa(c, a))
            r.glow("c", pts[-1][0], pts[-1][1], 16, ga(c, a))
            if pts[-1][0] > gx1 - 240:
                r.text(pts[-1][0] - 16, pts[-1][1] + 14, f"{v:.1f} °C", 20, fa(c, a), "Bold", "ra")
            else:
                r.text(pts[-1][0] + 14, pts[-1][1] - 30, f"{v:.1f} °C", 20, fa(c, a), "Bold")
        # refrigeration status panel
        px0, py0, px1, py1 = 1060, 420, 1860, 1000
        panel(r, px0, py0, px1, py1, a, title="DASHBOARD · REFRIGERATION STATUS")
        ux0, uy0 = px0 + 40, py0 + 70
        r.rect(ux0, uy0, ux0 + 330, uy0 + 230, 10, fill=fa((40, 52, 70), a), outline=fa((120, 140, 168), a), w=1.4)
        spd = outp / 100 * 18
        for k, fx in enumerate((ux0 + 92, ux0 + 238)):
            fy = uy0 + 112
            r.circ(fx, fy, 62, fill=fa((16, 24, 36), a), outline=fa((140, 165, 200), a), w=1.4)
            ang = u * spd + k
            for b in range(5):
                aa = ang + b * 2 * math.pi / 5
                r.poly([(fx, fy), (fx + math.cos(aa) * 54, fy + math.sin(aa) * 54),
                        (fx + math.cos(aa + 0.5) * 50, fy + math.sin(aa + 0.5) * 50)], fill=fa((110, 140, 178), a))
            r.circ(fx, fy, 10, fill=fa((70, 84, 104), a))
        r.text(ux0 + 165, uy0 + 205, "REFRIGERATION UNIT", 12, fa(MUTED, a), "SemiBold", "mm")
        if outp > 70:
            r.glow("p", [(ux0, uy0), (ux0 + 330, uy0), (ux0 + 330, uy0 + 230), (ux0, uy0 + 230)], ga(CYAN, 0.12))
        mx = ux0 + 380
        r.text(mx, py0 + 74, "COOLING OUTPUT", 13, fa(MUTED, a), "SemiBold")
        r.text(mx, py0 + 94, f"{outp:3.0f} %", 56, fa(CYAN, a), "Bold")
        r.rect(mx, py0 + 166, px1 - 40, py0 + 178, 6, fill=fa((30, 44, 64), a))
        r.rect(mx, py0 + 166, mx + (px1 - 40 - mx) * outp / 100, py0 + 178, 6, fill=fa(CYAN, a))
        r.text(mx, py0 + 200, "SETPOINT", 13, fa(MUTED, a), "SemiBold")
        r.text(mx, py0 + 220, "10.5 °C", 28, fa(TEXT, a), "Bold")
        r.text(mx + 190, py0 + 200, "MODE", 13, fa(MUTED, a), "SemiBold")
        r.text(mx + 190, py0 + 220, "AUTO", 28, fa(GREEN, a), "Bold")
        # event log
        ly0 = py0 + 330
        r.text(px0 + 40, ly0, "CONTROL LOG", 13, fa(MUTED, a), "SemiBold")
        if sit == 1:
            log = [(1.5, "14:32:08", "Temperature 14.6 °C above the 13 °C limit", ORANGE),
                   (1.9, "14:32:09", "Decision: increase cooling, setpoint 10.5 °C", BLUE),
                   (3.6, "14:32:10", "Command delivered to ESP32 · unit acknowledged", BLUE),
                   (6.0, "14:32:41", "SUCCESS · temperature back in range (10.7 °C)", GREEN)]
        else:
            log = [(8.5, "14:51:02", "Temperature 6.9 °C below the 8 °C limit", ORANGE),
                   (8.9, "14:51:03", "Decision: reduce cooling, setpoint 10.5 °C", BLUE),
                   (10.6, "14:51:04", "Command delivered to ESP32 · unit acknowledged", BLUE),
                   (13.0, "14:51:37", "SUCCESS · temperature back in range (10.4 °C)", GREEN)]
        for k, (t0, tm, msg, c) in enumerate(log):
            la = eo(prog(u, t0, t0 + 0.35))
            if la > 0:
                yy = ly0 + 30 + k * 50
                r.rect(px0 + 40, yy, px1 - 40, yy + 42, 6, fill=fa(PANEL2, a * la), outline=fa(mix(EDGE, c, 0.5), a * la), w=1)
                r.circ(px0 + 62, yy + 21, 6, fill=fa(c, a * la))
                r.text(px0 + 80, yy + 11, tm, 14, fa(MUTED, a * la), face="mono")
                r.text(px0 + 180, yy + 11, msg, 15, fa(TEXT, a * la), "SemiBold")
        for t0, t1 in ((6.0, 7.0), (13.0, 14.1)):
            sa = eo(prog(u, t0, t0 + 0.3)) * (1 - prog(u, t1 - 0.3, t1))
            if sa > 0:
                w = 560
                x0 = 960 - w / 2
                r.rect(x0, 330, x0 + w, 396, 33, fill=fa((10, 44, 32), sa), outline=fa(GREEN, sa), w=1.6)
                icon(r, "check", x0 + 44, 363, 30, fa(GREEN, sa))
                r.text(x0 + 78, 363, "SUCCESS · TEMPERATURE RESTORED AUTOMATICALLY", 17, fa(GREEN, sa), "Bold", "lm")
                r.glow("p", [(x0, 330), (x0 + w, 330), (x0 + w, 396), (x0, 396)], ga(GREEN, 0.25 * sa))


# ------------------------------------------------------------------ SCENE 7 — alerts
ALERTS = [("HIGH STACKING LOAD DETECTED", "548 kg on the bottom pallet · limit 520 kg", "14:22:10", ORANGE),
          ("ABNORMAL VIBRATION / SUDDEN BRAKING DETECTED", "−0.68 g deceleration · NH65 km 142", "14:12:41", ORANGE),
          ("UNAUTHORISED DOOR OPENING DETECTED", "rear door opened in transit", "14:41:07", RED),
          ("TEMPERATURE ABOVE CONFIGURED LIMIT", "14.6 °C · mango limit 13 °C", "14:32:08", RED),
          ("HUMIDITY OUTSIDE CONFIGURED RANGE", "76 %RH · target 78 – 90 %", "14:35:52", ORANGE)]


def s7(r, tl):
    with ui(r):
        a = eo(prog(tl, 0, 0.5))
        scene_tag(r, "07", "ALERTS & RISK PREVENTION", a)
        panel(r, 70, 110, 1040, 1010, a, title="NOTIFICATION CENTRE")
        for k, (title, sub, tm, c) in enumerate(ALERTS):
            ka = eo(prog(tl, 0.4 + k * 0.55, 0.8 + k * 0.55))
            if ka <= 0:
                continue
            x0 = 96 - (1 - ka) * 60
            y0 = 160 + k * 168
            r.rect(x0, y0, x0 + 920, y0 + 148, 10, fill=fa(PANEL2, ka), outline=fa(mix(EDGE, c, 0.7), ka), w=1.4)
            r.rect(x0, y0 + 14, x0 + 5, y0 + 134, 2, fill=fa(c, ka))
            icon(r, "warn", x0 + 54, y0 + 74, 44, fa(c, ka))
            r.text(x0 + 100, y0 + 28, title, 21, fa(TEXT, ka), "Bold")
            r.text(x0 + 100, y0 + 62, sub, 16, fa(MUTED, ka))
            r.text(x0 + 100, y0 + 100, tm, 14, fa(MUTED, ka), face="mono")
            chip(r, x0 + 220, y0 + 94, "→ DRIVER", c, ka, px=12)
            chip(r, x0 + 340, y0 + 94, "→ TRANSPORTER", c, ka, px=12)
            r.glow("p", [(x0, y0), (x0 + 920, y0), (x0 + 920, y0 + 148), (x0, y0 + 148)], ga(c, 0.06 * ka))
        # driver phone
        pa = eo(prog(tl, 0.3, 0.8))
        n_in = sum(1 for k in range(5) if tl > 0.6 + k * 0.55)
        buzz = 0
        for k in range(5):
            tk = 0.6 + k * 0.55
            if 0 <= tl - tk < 0.25:
                buzz = math.sin((tl - tk) * 120) * 4
        px0, py0 = 1120 + buzz, 150
        r.text(px0 + 160, py0 - 30, "DRIVER", 15, fa(ORANGE, pa), "Bold", "mm")
        r.rect(px0, py0, px0 + 320, py0 + 660, 38, fill=fa((22, 26, 34), pa), outline=fa((90, 100, 116), pa), w=2)
        r.rect(px0 + 14, py0 + 16, px0 + 306, py0 + 644, 28, fill=fa((8, 14, 26), pa))
        r.rect(px0 + 120, py0 + 26, px0 + 200, py0 + 36, 5, fill=fa((30, 36, 46), pa))
        r.text(px0 + 160, py0 + 70, "14:42", 34, fa(TEXT, pa), "SemiLight", "mm")
        for i in range(n_in):
            k = n_in - 1 - i
            title, sub, tm, c = ALERTS[k]
            yy = py0 + 110 + i * 100
            if yy > py0 + 560:
                break
            ba = pa * (eo(prog(tl, 0.6 + k * 0.55, 0.9 + k * 0.55)) if i == 0 else 1)
            r.rect(px0 + 26, yy, px0 + 294, yy + 88, 14, fill=fa((30, 40, 58), ba), outline=fa(mix(EDGE, c, 0.5), ba), w=1)
            r.text(px0 + 40, yy + 10, "FRESHSHIELD", 11, fa(c, ba), "Bold")
            words = title.split()
            l1 = " ".join(words[:3]); l2 = " ".join(words[3:])
            r.text(px0 + 40, yy + 30, l1, 13, fa(TEXT, ba), "SemiBold")
            r.text(px0 + 40, yy + 50, l2, 13, fa(TEXT, ba), "SemiBold")
        # transporter monitor
        ma = eo(prog(tl, 0.6, 1.1))
        mx0, my0, mx1, my1 = 1490, 250, 1880, 560
        r.text((mx0 + mx1) / 2, my0 - 30, "TRANSPORTER · REMOTE MONITORING", 15, fa(BLUE, ma), "Bold", "mm")
        r.rect(mx0, my0, mx1, my1, 10, fill=fa((22, 26, 34), ma), outline=fa((90, 100, 116), ma), w=2)
        r.rect(mx0 + 12, my0 + 12, mx1 - 12, my1 - 12, 6, fill=fa((8, 14, 26), ma))
        draw_map(r, mx0 + 24, my0 + 24, mx1 - 24, my0 + 170, 0.5, ma, tl)
        for k, (sid, st_, c) in enumerate((("FS-2041", "ALERTS: 5", RED), ("FS-2038", "HEALTHY", GREEN), ("FS-2044", "HEALTHY", GREEN))):
            yy = my0 + 186 + k * 36
            r.circ(mx0 + 36, yy + 10, 5, fill=fa(c, ma))
            r.text(mx0 + 52, yy, sid, 14, fa(TEXT, ma), face="mono")
            r.text(mx1 - 30, yy, st_, 13, fa(c, ma), "SemiBold", "ra")
        r.rect((mx0 + mx1) / 2 - 10, my1, (mx0 + mx1) / 2 + 10, my1 + 50, 0, fill=fa((60, 68, 80), ma))
        r.rect((mx0 + mx1) / 2 - 90, my1 + 50, (mx0 + mx1) / 2 + 90, my1 + 62, 4, fill=fa((60, 68, 80), ma))


# ------------------------------------------------------------------ SCENE 8 — delivery
DOCK_PALLET_X = 12.2


def s8(r, tl):
    arrive = eo(prog(tl, 0.0, 3.0))
    tx = lerp(-14, 0, arrive)
    moving = tl < 3.0
    zoom_t = (DOCK_PALLET_X + 0.05 + 1.56 + CD[0] / 2, 0.33 + 0.93 + CD[1] / 2, 1.0 + 0.35 + 2 * 0.75 + 0.75)
    zx, zy = TI.p(*zoom_t)
    r.cam = keys(tl, [(0, (1150, 520, 0.82)), (3.0, (1150, 540, 0.9)), (6.0, (1150, 540, 0.9)), (7.6, (zx + 40, zy + 20, 3.3)),
                      (9.5, (zx + 40, zy + 20, 3.4))])
    road(r, TI, tl, 0.0)
    P = TI.p
    # dock platform
    cuboid(r, TI, 10.6, -1.2, 0, 8.0, 5.6, 1.0, (88, 96, 108), (66, 72, 82), (56, 62, 72), (130, 140, 154), 0.8)
    for yy in (0.4, 2.8):
        cuboid(r, TI, 10.45, yy, 0.55, 0.15, 0.4, 0.35, (30, 30, 34), (22, 22, 26), (18, 18, 22))
    door = ease(prog(tl, 3.3, 4.3))
    truck(r, TI, tl, tx=tx, moving=moving, door_r=door, door_l=door)
    slide = ease(prog(tl, 4.3, 6.0))
    if slide > 0:
        X0 = lerp(10.1, DOCK_PALLET_X, slide)
        pallet(r, TI, X0, 0.3, 1.0, 3.2, 1.9, 0.35)
        for k in range(3):
            for i, j in ((0, 0), (1, 0), (0, 1), (1, 1)):
                crate(r, TI, X0 + 0.05 + i * 1.56, 0.33 + j * 0.93, 1.35 + k * 0.75, *CD, open_top=(k == 2), fruit=FRUITS[0])
    with ui(r):
        scene_tag(r, "08", "SUCCESSFUL DELIVERY", prog(tl, 0.2, 0.8) * (1 - prog(tl, 6.0, 6.5)))
        ca = eo(prog(tl, 1.0, 1.5)) * (1 - prog(tl, 6.0, 6.5))
        if ca > 0:
            panel(r, 70, 820, 640, 1000, ca, edge=GREEN, accent=GREEN, title="DESTINATION · VIJAYAWADA DC")
            r.text(94, 870, "Delivered on time", 30, fa(TEXT, ca), "Bold")
            r.text(94, 916, "08 h 41 min in transit  ·  0 unresolved alerts", 16, fa(MUTED, ca))
            r.text(94, 946, "temperature in range 98.6 % of the trip", 16, fa(MUTED, ca))
        qa = eo(prog(tl, 7.6, 8.1))
        if qa > 0:
            panel(r, 1220, 790, 1850, 980, qa, edge=GREEN, accent=GREEN)
            icon(r, "check", 1270, 885, 46, fa(GREEN, qa))
            r.text(1320, 830, "QUALITY RETAINED", 34, fa(GREEN, qa), "Bold")
            r.text(1320, 880, "every fruit intact in its cushioned compartment", 17, fa(TEXT, qa))
            r.text(1320, 910, "risk score at delivery: 9 / 100", 17, fa(MUTED, qa))


def end_card(r, tl, a):
    with ui(r):
        paste_logo(r, 960, 330, 230, a)
        r.text(960, 535, "FRESHSHIELD", 110, fa(TEXT, a), "Bold", "mm")
        wline = 700 * eo(prog(tl, 10.4, 11.4))
        r.line([(960 - wline / 2, 606), (960 + wline / 2, 606)], fa(ORANGE, a), 2.5)
        r.glow("l", [(960 - wline / 2, 606), (960 + wline / 2, 606)], 8, ga(ORANGE, 0.8 * a))
        msg = [("Smart Monitoring.", GREEN), ("Intelligent Cooling.", BLUE), ("Safer Fruit Transportation.", ORANGE)]
        x = 960 - sum(r.tw(m + " ", 32, "SemiBold") for m, _ in msg) / 2
        for k, (m, c) in enumerate(msg):
            ma = a * eo(prog(tl, 10.6 + k * 0.35, 11.0 + k * 0.35))
            r.text(x, 655, m, 32, fa(c, ma), "SemiBold")
            x += r.tw(m + " ", 32, "SemiBold")


# ------------------------------------------------------------------ timeline
SCENES = [  # name, start, end, fade_in, fade_out
    (s1, 0.0, 9.0, True, True),
    (s2, 9.0, 18.0, True, False),
    (s3a, 18.0, 22.0, False, False),
    (s3b, 22.0, 26.5, False, False),
    (s3c, 26.5, 30.5, False, True),
    (s3d, 30.5, 34.5, True, False),
    (s3e, 34.5, 39.0, False, True),
    (s4, 39.0, 47.5, True, True),
    (s5, 47.5, 56.0, True, True),
    (s6, 56.0, 70.0, True, True),
    (s7, 70.0, 76.0, True, True),
    (s8, 76.0, 90.0, True, True),
]


def frame(t):
    for fn, t0, t1, fin, fout in SCENES:
        if t0 <= t < t1 or (fn is s8 and t >= t1):
            break
    tl = t - t0
    r = R(background())
    fn(r, tl)
    if fn is s1 and tl > 6.2:
        ta = eo(prog(tl, 6.5, 7.2))
        dim = Image.new("RGB", r.img.size, (4, 8, 16))
        r.img = Image.blend(r.img, dim, ta * 0.93); r.d = ImageDraw.Draw(r.img)
        if ta > 0.15:
            r.glows = []
        title_card(r, tl, ta)
    if fn is s8 and tl > 9.4:
        ta = eo(prog(tl, 9.5, 10.3))
        dim = background()
        r.img = Image.blend(r.img, dim, ta); r.d = ImageDraw.Draw(r.img)
        if ta > 0.15:
            r.glows = []
        end_card(r, tl, ta)
    out = finalize(r)
    a = 1.0
    if fin:
        a = min(a, prog(tl, 0.0, 0.35))
    if fout:
        a = min(a, 1 - prog(t, t1 - 0.35, t1))
    if t >= DUR - 0.6:
        a = min(a, 1 - prog(t, DUR - 0.6, DUR))
    if a < 1:
        out = Image.blend(Image.new("RGB", out.size, (0, 0, 0)), out, a)
    return out


def render(i):
    return np.asarray(frame(i / FPS)).tobytes()


def main():
    if len(sys.argv) > 3:
        for ts in sys.argv[3].split(","):
            frame(float(ts)).save(OUT.replace(".mp4", f"_{ts}.png"))
        return
    import imageio.v2 as imageio
    n = int(DUR * FPS)
    w = imageio.get_writer(OUT, fps=FPS, codec="libx264", quality=9, macro_block_size=8, pixelformat="yuv420p")
    with Pool(11) as pool:
        for i, buf in enumerate(pool.imap(render, range(n), chunksize=6)):
            w.append_data(np.frombuffer(buf, np.uint8).reshape(H, W, 3))
            if i % 300 == 0:
                print(f"frame {i}/{n}", flush=True)
    w.close()
    print("done:", OUT)


if __name__ == "__main__":
    main()
