"""Trajectory panel: a glass card that redraws the tracked point's whole path so far, re-oriented with
--unmirror (h / v / hv) so e.g. handwriting filmed from the front or with a mirrored selfie camera reads
correctly. ctx: landmark, unmirror, panel_pos (tl|tr|bl|br|center), panel_label."""
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont
from .lip_outline import over, add
from .trail import point_series, colors, head_marker, unpremul_patch, segments

SS = 2
S = {}


def init(ctx):
    cv2.setNumThreads(1)
    pts, OK, run = point_series(ctx)
    W, H = ctx["W"], ctx["H"]; s = min(W, H) / 2160
    st = ctx["style"]
    if ctx.get("panel_range"):  # only draw/fit this time window (seconds)
        a, b = (float(v) for v in str(ctx["panel_range"]).split(","))
        t = np.arange(len(OK)) / ctx["fps"]
        OK = OK & (t >= a) & (t <= b)
    good = pts[OK]
    if not len(good):
        raise SystemExit("panel: nothing tracked")
    med = np.median(good, 0)                       # robust fit (ignores reach-outs / pen lifts)
    mad = np.median(np.abs(good - med), 0)
    lo, hi = med - 2.3 * 1.4826 * mad, med + 2.3 * 1.4826 * mad
    span = np.maximum(hi - lo, 1)
    um = ctx.get("unmirror") or "none"
    portrait = H > W
    pw = int(0.46 * W if portrait else 0.30 * W)
    ph = int(np.clip(pw * span[1] / span[0], 0.45 * pw, 1.0 * pw)) + int(70 * s)
    m = int((120 if portrait else 90) * s)
    top = int(0.13 * H) if portrait else int(0.12 * H)
    pos = ctx.get("panel_pos") or "tr"
    x0 = {"tl": m, "bl": m, "tr": W - m - pw, "br": W - m - pw, "center": (W - pw) // 2}[pos]
    y0 = {"tl": top, "tr": top, "center": top, "bl": int(0.62 * H) - ph, "br": int(0.62 * H) - ph}[pos]
    inner = np.array([x0 + 40 * s, y0 + 90 * s, x0 + pw - 40 * s, y0 + ph - 40 * s])
    k = min((inner[2] - inner[0]) / span[0], (inner[3] - inner[1]) / span[1])
    ctr_in = np.array([(inner[0] + inner[2]) / 2, (inner[1] + inner[3]) / 2]); ctr = (lo + hi) / 2
    q = (pts - ctr) * k
    if "h" in um: q[:, 0] *= -1
    if "v" in um: q[:, 1] *= -1
    q = q + ctr_in
    card = np.zeros((ph, pw), np.float32)
    rr = int(28 * s)
    cv2.rectangle(card, (rr, 0), (pw - rr, ph), 1, -1); cv2.rectangle(card, (0, rr), (pw, ph - rr), 1, -1)
    for cx, cy in ((rr, rr), (pw - rr, rr), (rr, ph - rr), (pw - rr, ph - rr)):
        cv2.circle(card, (cx, cy), rr, 1, -1, cv2.LINE_AA)
    border = cv2.morphologyEx((card > 0.5).astype(np.uint8), cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)).astype(np.float32)
    label = ctx.get("panel_label") or "TRAJECTORY"
    f = ImageFont.truetype("/System/Library/Fonts/SFNSMono.ttf", max(10, int(40 * s)))
    im = Image.new("L", (pw, int(90 * s)), 0); ImageDraw.Draw(im).text((int(40 * s), int(30 * s)), label, font=f, fill=255)
    lab = np.zeros((ph, pw), np.float32); lab[:im.size[1]] = np.asarray(im, np.float32) / 255
    first = int(np.argmax(OK))
    clip = np.zeros((ph, pw), np.float32)
    cv2.rectangle(clip, (int(20 * s), int(80 * s)), (pw - int(20 * s), ph - int(20 * s)), 1, -1)
    clip = cv2.GaussianBlur(clip, (0, 0), 8 * s + 1)
    S.update(q=q, OK=OK, run=run, st=st, fps=ctx["fps"], x0=x0, y0=y0, pw=pw, ph=ph, card=card, border=border,
             lab=lab, first=first, clip=clip, wb=max(1.2, 0.0042 * min(W, H)) * st["thickness"])


def render(i):
    st, OK, q = S["st"], S["OK"], S["q"]
    fade = min(1.0, max(0.0, (i - S["first"] + 1) / (0.3 * S["fps"])))
    if fade <= 0:
        return None
    pw, ph, off = S["pw"], S["ph"], np.array([S["x0"], S["y0"]], float)
    cv = np.zeros((ph, pw, 4), np.float32)
    acc = np.array(st["accent"], np.float32)
    over(cv, np.array([8, 10, 14], np.float32), S["card"], 0.55)
    over(cv, acc, S["border"], 0.55)
    over(cv, acc, S["lab"], 0.9)
    ink = np.zeros((ph * SS, pw * SS), np.uint8)
    wb = S["wb"]
    for s, e in segments(OK[:i + 1]):
        if e - s < 2: continue
        poly = np.round((q[s:e] - off) * SS * 16).astype(np.int32)
        cv2.polylines(ink, [poly], False, 255, max(1, int(round(wb * SS))), cv2.LINE_AA, shift=4)
    ink = cv2.resize(ink, (pw, ph), interpolation=cv2.INTER_AREA).astype(np.float32) / 255 * S["clip"]
    C = colors(st)
    if st["glow_mult"] > 0:
        add(cv, C["glow"], np.clip(cv2.GaussianBlur(ink, (0, 0), wb * 2.5) * 2, 0, 1), min(1, 0.35 * st["glow_mult"]))
    over(cv, C["core"], ink, 1.0)
    if OK[i]:
        head_marker(cv, st, q[i] - off, wb * 0.8, i / S["fps"], min(1.0, S["run"][i] / max(1, 0.12 * S["fps"])), (ph, pw))
    cv *= fade
    return unpremul_patch(S["x0"], S["y0"], cv)
