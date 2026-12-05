"""
FreshShield 45-second process video (motion graphic, no narration).

A reading travels truck -> AWS IoT Core -> backend (rules, prediction,
auto-control) -> DynamoDB -> live dashboard. Then cooling fails, the system
detects it, picks the mango setpoint and sends it back to the truck, and the
temperature recovers.

usage: python make_video.py <out.mp4> <logo.png>
"""
import math
import os
import sys

import imageio.v2 as imageio
import numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT, LOGO = sys.argv[1], sys.argv[2]
W, H, S, FPS, DUR = 1280, 720, 2, 30, 45.0

BG = (244, 247, 245); WHITE = (255, 255, 255); GREEN = (35, 166, 63); GREEN_D = (23, 130, 50)
BLUE = (31, 88, 195); TEXT = (33, 49, 58); MUTED = (107, 127, 138); BORDER = (226, 233, 228)
RED = (214, 69, 69); AMBER = (217, 154, 6); ORANGE = (224, 106, 27); SHADOW = (226, 233, 228)

FONT_DIR = r"C:\Windows\Fonts"
FONT_FILES = {"r": "segoeui.ttf", "b": "segoeuib.ttf", "s": "seguisb.ttf", "m": "consola.ttf"}
_fonts = {}


def F(size, w="r"):
    key = (size, w)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(os.path.join(FONT_DIR, FONT_FILES[w]), int(size * S))
    return _fonts[key]


# ---------------------------------------------------------------- helpers
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def prog(t, a, b): return clamp((t - a) / (b - a))
def eo(x): return 1 - (1 - x) ** 3
def eio(x): return x * x * (3 - 2 * x)
def lerp(a, b, x): return a + (b - a) * x
def mix(c1, c2, x): return tuple(int(round(lerp(p, q, x))) for p, q in zip(c1, c2))
def fa(c, a, base=BG): return mix(base, c, clamp(a))
def P(v): return int(round(v * S))


def rect(d, x0, y0, x1, y1, r, fill=None, outline=None, w=1.0):
    d.rounded_rectangle([P(x0), P(y0), P(x1), P(y1)], radius=P(r), fill=fill,
                        outline=outline, width=P(w) if outline else 0)


def txt(d, x, y, s, size, fill, w="r", anchor="la"):
    d.text((P(x), P(y)), s, font=F(size, w), fill=fill, anchor=anchor)


def line(d, pts, fill, w):
    d.line([(P(x), P(y)) for x, y in pts], fill=fill, width=max(1, P(w)))


def circle(d, cx, cy, r, fill=None, outline=None, w=1.0):
    d.ellipse([P(cx - r), P(cy - r), P(cx + r), P(cy + r)], fill=fill,
              outline=outline, width=P(w) if outline else 0)


def tri(d, pts, fill):
    d.polygon([(P(x), P(y)) for x, y in pts], fill=fill)


def risk_color(r):
    return GREEN if r < 40 else AMBER if r < 60 else ORANGE if r < 80 else RED


# ---------------------------------------------------------------- the story
COOL_AT = 30.5          # truck receives the setpoint
SETPOINT = 10.5         # mango: middle of 8-13 °C
LIMIT = 13.0


def T(t):
    """Crate temperature in the truck."""
    if t < 19:
        return 11.5 + 0.15 * math.sin(t * 1.7)
    if t < 25.5:
        return lerp(11.55, 15.2, eio(prog(t, 19, 25.5)))
    if t < COOL_AT:
        return 15.2 + 0.2 * prog(t, 25.5, COOL_AT)
    return SETPOINT + (15.4 - SETPOINT) * math.exp(-(t - COOL_AT) / 1.8) + 0.06 * math.sin(t * 2.1)


def R(temp):
    """Risk score the prediction model gives that temperature."""
    return clamp(10 + max(0.0, temp - 12) * 20, 0, 82)


EMITS = [10.0 + 1.5 * k for k in range(21)]          # one reading every 1.5 s
SEG = [("g", 230, 330, 0.55), ("n", "iot", 0.25), ("g", 480, 580, 0.55),
       ("n", "be", 0.40), ("g", 790, 900, 0.55)]
TRAVEL = sum(s[-1] for s in SEG)                       # 2.3 s
BE_ENTER = 0.55 + 0.25 + 0.55                           # 1.35 s after emit
BE_EXIT = BE_ENTER + 0.40
CMD_START, CMD_SEG = 28.8, [("g", 580, 480, 0.7), ("n", "iot", 0.3), ("g", 330, 230, 0.7)]

E_CROSS = next(e for e in EMITS if T(e) > LIMIT)        # first hot reading
ALERT_BE = E_CROSS + BE_ENTER                           # rules flag it in the backend
ALERT_DASH = E_CROSS + TRAVEL                           # dashboard shows it


def Tb(t): return T(t - BE_ENTER)                       # what the backend last saw
def Td(t): return T(t - TRAVEL)                         # what the dashboard last showed


def path_state(age, segs):
    """Where a packet is `age` seconds after it was sent: ('g', x) or ('n', name)."""
    acc = 0.0
    for s in segs:
        dur = s[-1]
        if age < acc + dur:
            k = (age - acc) / dur
            return ("g", lerp(s[1], s[2], eio(k))) if s[0] == "g" else ("n", s[1])
        acc += dur
    return None


def packets(t):
    out = []
    for e in EMITS:
        if 0 <= t - e < TRAVEL and t < 40.6:
            st = path_state(t - e, SEG)
            if st:
                out.append((e, st))
    return out


# ---------------------------------------------------------------- logo
_LOGO = Image.open(LOGO).convert("RGB")
_logo_cache = {}


def logo(width):
    if width not in _logo_cache:
        w = int(width * S)
        h = int(_LOGO.height * w / _LOGO.width)
        im = _LOGO.resize((w, h), Image.LANCZOS)
        mask = Image.new("L", (w, h), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=int(w * 0.12), fill=255)
        _logo_cache[width] = (im, mask)
    return _logo_cache[width]


def paste_logo(img, width, cx, cy, alpha):
    im, mask = logo(width)
    if alpha < 1:
        mask = mask.point(lambda p: int(p * alpha))
    img.paste(im, (P(cx) - im.width // 2, P(cy) - im.height // 2), mask)


def brand(d, x, y, size, a, anchor="la"):
    """'FreshShield' in green + blue."""
    fw = d.textlength("Fresh", font=F(size, "b")) / S
    sw = d.textlength("Shield", font=F(size, "b")) / S
    if anchor == "mm":
        x -= (fw + sw) / 2
    ay = "lm" if anchor == "mm" else "la"
    txt(d, x, y, "Fresh", size, fa(GREEN, a), "b", ay)
    txt(d, x + fw, y, "Shield", size, fa(BLUE, a), "b", ay)


# ---------------------------------------------------------------- nodes
def node_box(d, x0, y0, x1, y1, a, hl=None):
    rect(d, x0 + 2, y0 + 5, x1 + 2, y1 + 5, 14, fill=fa(SHADOW, a))
    rect(d, x0, y0, x1, y1, 14, fill=fa(WHITE, a), outline=fa(hl or BORDER, a), w=2.6 if hl else 1.4)


def pop(t, start):
    a = eo(prog(t, start, start + 0.5))
    return a, (1 - a) * 14


def draw_truck(d, t, a, dy, hl):
    x0, y0, x1, y1 = 40, 110 + dy, 230, 330 + dy
    node_box(d, x0, y0, x1, y1, a, hl)
    txt(d, x0 + 16, y0 + 12, "TRUCK · SENSOR BOX", 10.5, fa(MUTED, a), "b")
    cy = y0 + 36
    rect(d, x0 + 16, cy, x0 + 118, cy + 50, 7, fill=fa(mix(GREEN, WHITE, 0.85), a), outline=fa(GREEN, a), w=1.5)
    txt(d, x0 + 64, cy + 25, "MANGO", 13, fa(GREEN_D, a), "b", "mm")
    rect(d, x0 + 121, cy + 14, x0 + 160, cy + 50, 7, fill=fa(mix(BLUE, WHITE, 0.8), a), outline=fa(BLUE, a), w=1.5)
    rect(d, x0 + 129, cy + 20, x0 + 152, cy + 32, 3, fill=fa(WHITE, a))
    for wx in (x0 + 38, x0 + 96, x0 + 144):
        circle(d, wx, cy + 54, 8, fill=fa(TEXT, a))
        circle(d, wx, cy + 54, 3.5, fill=fa(WHITE, a))
    led = any(0 <= t - e < 0.3 for e in EMITS) and t < 40.6
    circle(d, x0 + 108, cy + 9, 4, fill=fa(GREEN if led else BORDER, a))

    temp = T(t)
    tc = RED if temp > LIMIT else GREEN_D
    txt(d, x0 + 16, y0 + 100, f"{temp:.1f}°C", 34, fa(tc, a), "b")
    bx0, bx1, by = x0 + 16, x1 - 16, y0 + 160

    def bxv(v): return bx0 + (bx1 - bx0) * clamp((v - 8) / 10)
    rect(d, bx0, by, bx1, by + 8, 4, fill=fa(BORDER, a))
    rect(d, bx0, by, max(bx0 + 8, bxv(temp)), by + 8, 4, fill=fa(tc, a))
    lx = bxv(LIMIT)
    line(d, [(lx, by - 4), (lx, by + 12)], fa(RED, a), 2)
    txt(d, lx, by + 15, "13°C limit", 10, fa(RED, a), "r", "ma")
    if t >= COOL_AT:
        sx = bxv(SETPOINT)
        line(d, [(sx, by - 4), (sx, by + 12)], fa(BLUE, a), 2)
        txt(d, sx, by - 6, "target", 10, fa(BLUE, a), "r", "md")

    if t < 19:
        s, c = "Cooling OK", GREEN_D
    elif t < COOL_AT:
        s, c = "Cooling FAILED", RED
    else:
        s, c = "Cooling set to 10.5°C", BLUE
    blink = 1.0 if (t < 19 or t >= COOL_AT or int(t * 3) % 2 == 0) else 0.25
    circle(d, x0 + 22, y0 + 199, 5, fill=fa(c, a * blink))
    txt(d, x0 + 33, y0 + 190, s, 13.5, fa(c, a), "s")


def draw_iot(d, t, a, dy, hl):
    x0, y0, x1, y1 = 330, 150 + dy, 480, 290 + dy
    node_box(d, x0, y0, x1, y1, a, hl)
    circle(d, x0 + 26, y0 + 30, 14, fill=fa(mix(BLUE, WHITE, 0.85), a))
    circle(d, x0 + 26, y0 + 33, 3.5, fill=fa(BLUE, a))
    for r in (7, 11):
        d.arc([P(x0 + 26 - r), P(y0 + 33 - r), P(x0 + 26 + r), P(y0 + 33 + r)], 215, 325,
              fill=fa(BLUE, a), width=P(1.8))
    txt(d, x0 + 46, y0 + 16, "AWS IoT Core", 13.5, fa(TEXT, a), "b")
    txt(d, x0 + 46, y0 + 35, "MQTT · secure", 10.5, fa(MUTED, a))
    txt(d, x0 + 14, y0 + 68, "IN", 10, fa(GREEN_D, a), "b")
    txt(d, x0 + 42, y0 + 66, "telemetry", 12, fa(TEXT, a), "m")
    out_on = t >= CMD_START
    oc = BLUE if out_on else mix(MUTED, WHITE, 0.4)
    txt(d, x0 + 14, y0 + 98, "OUT", 10, fa(oc, a), "b")
    txt(d, x0 + 42, y0 + 96, "command", 12, fa(oc, a), "m")


def draw_backend(d, t, a, dy, hl):
    x0, y0, x1, y1 = 580, 120 + dy, 790, 320 + dy
    node_box(d, x0, y0, x1, y1, a, hl)
    txt(d, x0 + 16, y0 + 13, "Backend", 17, fa(TEXT, a), "b")
    txt(d, x0 + 16, y0 + 36, "AWS EC2 · always on", 10.5, fa(MUTED, a))
    tb = Tb(t)
    hot = tb > LIMIT and t >= ALERT_BE
    recovered = t >= COOL_AT + BE_ENTER and tb <= LIMIT
    rows = [
        ("Rules", f"HIGH TEMP {tb:.1f} > 13°C" if hot else
         ("back in safe range" if recovered else "mango safe at 8–13°C"), RED if hot else GREEN_D),
        ("Prediction", f"risk {R(tb):.0f} / 100", risk_color(R(tb))),
    ]
    if t < 27.3:
        rows.append(("Auto-control", "standing by", MUTED))
    elif t < COOL_AT:
        rows.append(("Auto-control", "sending 10.5°C to truck", BLUE))
    else:
        rows.append(("Auto-control", "truck set to 10.5°C", BLUE))
    for i, (title, detail, col) in enumerate(rows):
        ry = y0 + 66 + i * 42
        flash = hl is not None and i < 2
        circle(d, x0 + 22, ry + 8, 6.5, fill=fa(col if (flash or i == 2 or hot or recovered) else mix(col, WHITE, 0.45), a))
        txt(d, x0 + 36, ry, title, 13, fa(TEXT, a), "b")
        txt(d, x0 + 36, ry + 18, detail, 11.5, fa(col, a), "s" if col is not MUTED else "r")


def draw_db(d, t, a, dy, hl):
    x0, y0, x1, y1 = 605, 390 + dy, 765, 460 + dy
    node_box(d, x0, y0, x1, y1, a, hl)
    cx = x0 + 28
    rect(d, cx - 12, y0 + 22, cx + 12, y0 + 48, 2, fill=fa(mix(BLUE, WHITE, 0.8), a))
    for yy in (y0 + 22, y0 + 35, y0 + 48):
        d.ellipse([P(cx - 12), P(yy - 5), P(cx + 12), P(yy + 5)], fill=fa(mix(BLUE, WHITE, 0.65), a),
                  outline=fa(BLUE, a), width=P(1.2))
    n = sum(1 for e in EMITS if e + BE_EXIT <= t)
    txt(d, x0 + 52, y0 + 16, "DynamoDB", 14, fa(TEXT, a), "b")
    txt(d, x0 + 52, y0 + 36, f"{n} readings stored", 10.5, fa(MUTED, a))


def draw_dash(d, t, a, dy, hl):
    x0, y0, x1, y1 = 900, 110 + dy, 1240, 470 + dy
    node_box(d, x0, y0, x1, y1, a, hl)
    live = 0.55 + 0.45 * math.sin(t * 4)
    circle(d, x0 + 24, y0 + 25, 5, fill=fa(GREEN, a * live))
    txt(d, x0 + 36, y0 + 15, "Live dashboard", 15, fa(TEXT, a), "b")
    txt(d, x1 - 16, y0 + 18, "SHIP-1001 · Mango", 11, fa(MUTED, a), "r", "ra")

    shown = t >= 10 + TRAVEL
    td = Td(t) if shown else None
    risk = R(td) if shown else 0
    gx, gy, gr = x0 + 76, y0 + 106, 48
    d.arc([P(gx - gr), P(gy - gr), P(gx + gr), P(gy + gr)], 0, 360, fill=fa(BORDER, a), width=P(10))
    if shown and risk > 0:
        d.arc([P(gx - gr), P(gy - gr), P(gx + gr), P(gy + gr)], -90, -90 + 360 * risk / 100,
              fill=fa(risk_color(risk), a), width=P(10))
    txt(d, gx, gy - 4, f"{risk:.0f}" if shown else "–", 28, fa(risk_color(risk) if shown else MUTED, a), "b", "mm")
    txt(d, gx, gy + 20, "RISK / 100", 9, fa(MUTED, a), "b", "mm")

    if not shown or t < ALERT_DASH:
        status, sc = "NORMAL", GREEN
    elif t < COOL_AT + TRAVEL:
        status, sc = "HIGH TEMPERATURE", RED
    elif td > LIMIT:
        status, sc = "AUTO-COOLING", BLUE
    else:
        status, sc = "RECOVERED", GREEN
    bx = x0 + 146
    txt(d, bx, y0 + 62, "CONDITION", 9.5, fa(MUTED, a), "b")
    tw = d.textlength(status, font=F(11.5, "b")) / S
    rect(d, bx, y0 + 78, bx + tw + 22, y0 + 100, 11, fill=fa(mix(sc, WHITE, 0.85), a))
    txt(d, bx + 11, y0 + 89, status, 11.5, fa(mix(sc, TEXT, 0.25), a), "b", "lm")
    txt(d, bx, y0 + 112, "TEMPERATURE", 9.5, fa(MUTED, a), "b")
    txt(d, bx, y0 + 126, f"{td:.1f}°C" if shown else "–", 17, fa(TEXT, a), "b")

    # temperature chart
    cx0, cx1, cy0, cy1 = x0 + 18, x1 - 18, y0 + 186, y0 + 262
    txt(d, cx0, y0 + 168, "Temperature over time", 10, fa(MUTED, a), "b")
    rect(d, cx0, cy0, cx1, cy1, 6, fill=fa(mix(BG, WHITE, 0.5), a))

    def X(s): return cx0 + 6 + (cx1 - cx0 - 12) * clamp((s - 12.3) / (40.6 - 12.3))
    def Y(v): return cy1 - 6 - (cy1 - cy0 - 12) * clamp((v - 9) / (17 - 9))
    for xx in range(int(X(12.3)), int(cx1), 10):
        line(d, [(xx, Y(LIMIT)), (min(xx + 5, cx1 - 6), Y(LIMIT))], fa(mix(RED, WHITE, 0.4), a), 1.2)
    txt(d, cx1 - 8, Y(LIMIT) - 3, "limit 13°C", 9, fa(RED, a), "r", "rd")
    if t >= COOL_AT + TRAVEL:
        for xx in range(int(X(12.3)), int(cx1), 10):
            line(d, [(xx, Y(SETPOINT)), (min(xx + 5, cx1 - 6), Y(SETPOINT))], fa(mix(BLUE, WHITE, 0.4), a), 1.2)
        txt(d, cx1 - 8, Y(SETPOINT) + 3, "target 10.5°C", 9, fa(BLUE, a), "r", "ra")
    if shown:
        s, end = 12.3, min(t, 40.6)
        prev = None
        while s <= end:
            pt = (X(s), Y(T(s - TRAVEL)))
            if prev:
                v = T(s - TRAVEL)
                line(d, [prev, pt], fa(RED if v > LIMIT else GREEN_D, a), 2.4)
            prev = pt
            s += 0.15
        if prev:
            circle(d, prev[0], prev[1], 3.5, fill=fa(RED if Td(t) > LIMIT else GREEN_D, a))

    # alert card
    if t >= ALERT_DASH:
        ca = a * eo(prog(t, ALERT_DASH, ALERT_DASH + 0.5))
        ky = y0 + 278 + (1 - ca) * 10
        rec = t >= COOL_AT + TRAVEL and td <= LIMIT
        cmd = t >= COOL_AT + TRAVEL
        bc = GREEN if rec else RED
        rect(d, x0 + 18, ky, x1 - 18, ky + 70, 10, fill=fa(mix(bc, WHITE, 0.92), ca), outline=fa(bc, ca), w=1.5)
        rect(d, x0 + 18, ky, x0 + 24, ky + 70, 3, fill=fa(bc, ca))
        if rec:
            txt(d, x0 + 34, ky + 9, "RECOVERED", 12, fa(GREEN_D, ca), "b")
            txt(d, x0 + 34, ky + 28, "Back in the mango safe range", 11.5, fa(TEXT, ca))
        else:
            txt(d, x0 + 34, ky + 9, "HIGH TEMPERATURE", 12, fa(RED, ca), "b")
            txt(d, x0 + 34, ky + 28, f"Mango crate above the 13°C limit", 11.5, fa(TEXT, ca))
        if cmd:
            txt(d, x0 + 34, ky + 47, "Auto-cooling: 10.5°C sent to truck", 11.5, fa(BLUE, ca), "s")
        else:
            txt(d, x0 + 34, ky + 47, "Recommended: check the cooling unit", 11, fa(MUTED, ca))


# ---------------------------------------------------------------- overlays
STEPS = ["Sense", "Send", "Check", "Predict", "Act", "Show"]


def active_steps(t):
    if CMD_START - 0.3 <= t < COOL_AT + 0.2:
        return {"Act"}
    pk = packets(t)
    if not pk:
        return set()
    e, st = max(pk, key=lambda p: p[0])
    age = t - e
    if age < 0.2:
        return {"Sense"}
    if age < BE_ENTER:
        return {"Send"}
    if age < BE_EXIT:
        return {"Check", "Predict"}
    return {"Show"}


def draw_steps(d, t, a):
    act = active_steps(t)
    wbox, gap = 108, 14
    x = (W - (6 * wbox + 5 * gap)) / 2
    for i, name in enumerate(STEPS):
        on = name in act
        col = BLUE if name == "Act" else GREEN
        fill = fa(col, a) if on else fa(WHITE, a)
        rect(d, x, 505, x + wbox, 541, 18, fill=fill, outline=fa(col if on else BORDER, a), w=1.4)
        txt(d, x + wbox / 2, 523, f"{i + 1}  {name}", 14, fa(WHITE if on else MUTED, a, fill if on else BG) if on else fa(MUTED, a), "s", "mm")
        x += wbox + gap


CAPS = [
    (4.4, 10, "One sensor box per truck, connected to the cloud",
     "truck  ·  AWS IoT Core  ·  backend  ·  database  ·  live dashboard"),
    (10, 19, "Every few seconds the truck reports its readings",
     "temperature · humidity · shock · vibration · weight · ethylene · crate lid"),
    (19, 27.2, "Cooling fails: the rules catch it and the risk climbs",
     "mango is safe at 8–13°C, and the reading has crossed 13°C"),
    (27.2, 31.2, "The system acts by itself",
     "it picks the right temperature for mango (10.5°C) and sends it back to the truck"),
    (31.2, 40.6, "The truck cools back down, recorded and shown live",
     "every reading, risk score and command is stored in the database"),
]


def draw_caption(d, t):
    for a0, a1, main, sub in CAPS:
        if a0 <= t < a1:
            ca = min(prog(t, a0, a0 + 0.45), 1 - prog(t, a1 - 0.35, a1))
            txt(d, W / 2, 598, main, 27, fa(TEXT, ca), "b", "mm")
            txt(d, W / 2, 638, sub, 16, fa(MUTED, ca), "r", "mm")


def pill(d, x, y, label, col, wid=62):
    rect(d, x - wid / 2, y - 12, x + wid / 2, y + 12, 12, fill=col)
    txt(d, x, y, label, 11.5, WHITE, "b", "mm")


# ---------------------------------------------------------------- frames
def draw_main(img, d, t):
    ha = prog(t, 4.2, 4.8)
    paste_logo(img, 46, 66, 50, ha)
    brand(d, 98, 38, 22, ha)
    fw = d.textlength("FreshShield", font=F(22, "b")) / S
    txt(d, 98 + fw + 10, 43, "·  how it works", 16, fa(MUTED, ha))

    # forward arrows
    for i, (sx, ex) in enumerate([(230, 330), (480, 580), (790, 900)]):
        g = eo(prog(t, 5.0 + 0.6 * i, 5.5 + 0.6 * i))
        if g > 0:
            col = mix(MUTED, BG, 0.35)
            line(d, [(sx, 200), (lerp(sx, ex - 8, g), 200)], col, 2)
            if g > 0.95:
                tri(d, [(ex, 200), (ex - 9, 195), (ex - 9, 205)], col)
    g = eo(prog(t, 6.6, 7.1))
    if g > 0:
        line(d, [(685, 320), (685, lerp(320, 381, g))], mix(MUTED, BG, 0.35), 2)
        if g > 0.95:
            tri(d, [(685, 389), (680, 380), (690, 380)], mix(MUTED, BG, 0.35))
    # return (command) arrows
    ra = prog(t, 27.6, 28.2) * (1 - prog(t, 33, 34))
    if ra > 0:
        for sx, ex in [(580, 480), (330, 230)]:
            x = sx
            while x > ex + 9:
                line(d, [(x, 260), (max(x - 8, ex + 9), 260)], fa(BLUE, ra), 2)
                x -= 14
            tri(d, [(ex, 260), (ex + 9, 255), (ex + 9, 265)], fa(BLUE, ra))

    # who is busy right now (node highlight)
    in_node = {st[1] for _, st in packets(t) if st[0] == "n"}
    cmd_st = path_state(t - CMD_START, CMD_SEG) if t >= CMD_START else None
    arrived = [e for e in EMITS if 0 <= t - e - TRAVEL < 0.35 and t < 40.6]
    stored = [e for e in EMITS if 0.35 <= t - e - BE_EXIT < 0.7]
    hl = {
        "truck": BLUE if COOL_AT <= t < COOL_AT + 0.6 else None,
        "iot": BLUE if (cmd_st and cmd_st == ("n", "iot")) else (GREEN if "iot" in in_node else None),
        "be": BLUE if CMD_START - 0.3 <= t < CMD_START + 0.2 else (GREEN if "be" in in_node else None),
        "db": GREEN if stored else None,
        "dash": GREEN if arrived else None,
    }

    # data packets — drawn before the boxes so they slide out from under them
    for e, st in packets(t):
        if st[0] == "g":
            hot = T(e) > LIMIT
            pill(d, st[1], 200, f"{T(e):.1f}°C", RED if hot else GREEN)
    for e in EMITS:
        k = t - e - BE_EXIT
        if 0 <= k < 0.35:
            circle(d, 685, lerp(322, 386, k / 0.35), 4.5, fill=GREEN)
    if cmd_st and cmd_st[0] == "g":
        pill(d, cmd_st[1], 260, "SET 10.5°C", BLUE, wid=84)

    a, dy = pop(t, 4.4); draw_truck(d, t, a, dy, hl["truck"])
    a, dy = pop(t, 5.0); draw_iot(d, t, a, dy, hl["iot"])
    a, dy = pop(t, 5.6); draw_backend(d, t, a, dy, hl["be"])
    a, dy = pop(t, 6.2); draw_db(d, t, a, dy, hl["db"])
    a, dy = pop(t, 6.8); draw_dash(d, t, a, dy, hl["dash"])

    # decision bubble
    ba = prog(t, 27.3, 27.8) * (1 - prog(t, 30.8, 31.3))
    if ba > 0:
        rect(d, 556, 46, 814, 104, 12, fill=fa(WHITE, ba), outline=fa(BLUE, ba), w=1.6)
        tri(d, [(675, 104), (695, 104), (685, 116)], fa(BLUE, ba))
        txt(d, 685, 63, "Mango · safe range 8–13°C", 13, fa(TEXT, ba), "s", "mm")
        txt(d, 685, 86, "→  target 10.5°C (middle of the range)", 13.5, fa(BLUE, ba), "b", "mm")

    if t >= 4.6:
        draw_steps(d, t, prog(t, 4.6, 5.2))
    draw_caption(d, t)


def title_frame(t):
    img = Image.new("RGB", (W * S, H * S), BG)
    d = ImageDraw.Draw(img)
    a = min(prog(t, 0.0, 0.8), 1 - prog(t, 3.3, 4.0))
    paste_logo(img, 250, W / 2, 255, a)
    brand(d, W / 2, 470, 60, a, "mm")
    txt(d, W / 2, 530, "From sensor to action: how the system works", 22, fa(MUTED, a), "r", "mm")
    return img.resize((W, H), Image.LANCZOS)


def outro_frame(t):
    img = Image.new("RGB", (W * S, H * S), BG)
    d = ImageDraw.Draw(img)
    a = prog(t, 41.0, 41.9)
    paste_logo(img, 170, W / 2, 230, a)
    brand(d, W / 2, 385, 46, a, "mm")
    txt(d, W / 2, 450, "Sense  →  Check  →  Predict  →  Act  →  Show", 28, fa(TEXT, a), "s", "mm")
    txt(d, W / 2, 498, "Fresh produce, protected in transit.", 19, fa(MUTED, a), "r", "mm")
    return img.resize((W, H), Image.LANCZOS)


def frame(t):
    if t < 4.0:
        return title_frame(t)
    img = Image.new("RGB", (W * S, H * S), BG)
    draw_main(img, ImageDraw.Draw(img), t)
    small = img.resize((W, H), Image.LANCZOS)
    if t >= 40.6:
        small = Image.blend(small, outro_frame(t), prog(t, 40.6, 41.4))
    return small


def main():
    if len(sys.argv) > 3:                       # preview stills: make_video.py out logo t1,t2,...
        for ts in sys.argv[3].split(","):
            frame(float(ts)).save(OUT.replace(".mp4", f"_{ts}.png"))
        return
    n = int(DUR * FPS)
    w = imageio.get_writer(OUT, fps=FPS, codec="libx264", quality=8, macro_block_size=16,
                           pixelformat="yuv420p")
    for i in range(n):
        w.append_data(np.asarray(frame(i / FPS)))
        if i % 150 == 0:
            print(f"frame {i}/{n}", flush=True)
    w.close()
    print("done:", OUT)


if __name__ == "__main__":
    main()
