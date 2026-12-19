"""Motion trail for one tracked point (hand landmark(s) / pen): tapered fading trajectory with glow,
dark legibility edge, hot centre and a HUD head marker (pulsing ring or hexagon + crosshair ticks).
ctx: landmark (list of point indices, averaged), trail_sec (0 = 'ink': whole path persists), smooth."""
import numpy as np, cv2
from scipy.ndimage import gaussian_filter1d
from .lip_outline import over, add, hexagon

SS = 2
S = {}


def segments(ok):
    segs, f, N = [], 0, len(ok)
    while f < N:
        if ok[f]:
            s = f
            while f < N and ok[f]:
                f += 1
            segs.append((s, f))
        else:
            f += 1
    return segs


def point_series(ctx):
    """(N,2) smoothed series of the selected landmark(s) + ok + run-length counter."""
    d = np.load(ctx["npz"])
    P, OK = d["pts"].astype(np.float64), d["ok"].copy()
    N, fps = ctx["N"], ctx["fps"]
    lms = [min(int(k), P.shape[1] - 1) for k in (ctx.get("landmark") or [0])]
    pts = P[:N, lms].mean(1); OK = OK[:N] & np.isfinite(pts).all(1)
    sig = float(ctx["smooth"]) if ctx.get("smooth") is not None else 0.04 * fps
    run = np.zeros(N)
    for s, e in segments(OK):
        if sig > 0 and e - s > 2:
            pts[s:e] = gaussian_filter1d(pts[s:e], sigma=sig, axis=0, mode="nearest")
        run[s:e] = np.arange(e - s)
    return pts, OK, run


def init(ctx):
    cv2.setNumThreads(1)
    pts, OK, run = point_series(ctx)
    st = ctx["style"]
    W, H = ctx["W"], ctx["H"]
    S.update(pts=pts, OK=OK, N=ctx["N"], fps=ctx["fps"], W=W, H=H, st=st, run=run,
             Tf=float(ctx.get("trail_sec", 1.5)) * ctx["fps"],
             wb=max(1.5, 0.0055 * min(W, H)) * st["thickness"] * st.get("line_scale", 1.0))


def _line_masks(pairs, shp, off):
    h, w = shp
    core = np.zeros((h * SS, w * SS), np.uint8); hot = np.zeros_like(core)
    dark = np.zeros_like(core); tmap = np.zeros_like(core)
    for p1, p2, wd, a, tv in pairs:
        q1 = tuple(int(v) for v in np.round((p1 - off) * SS * 16)); q2 = tuple(int(v) for v in np.round((p2 - off) * SS * 16))
        cv2.line(dark, q1, q2, int(255 * a), max(1, int(round(wd * 2.6 * SS))), cv2.LINE_AA, shift=4)
        cv2.line(core, q1, q2, int(255 * a), max(1, int(round(wd * SS))), cv2.LINE_AA, shift=4)
        cv2.line(hot, q1, q2, int(255 * a), max(1, int(round(wd * 0.38 * SS))), cv2.LINE_AA, shift=4)
        cv2.line(tmap, q1, q2, int(255 * tv), max(1, int(round(wd * 2.6 * SS))), cv2.LINE_8, shift=4)
    f = lambda m, it=cv2.INTER_AREA: cv2.resize(m, (w, h), interpolation=it).astype(np.float32) / 255
    return f(core), f(hot), f(dark), f(tmap, cv2.INTER_NEAREST)


def colors(st, tm=None):
    keys = ("core", "glow", "hot", "dark")
    if not st.get("gradient") or tm is None:
        c = {k: np.array(st[k], np.float32) for k in keys}
        if st.get("gradient"):
            c["core"] = c["glow"] = np.array(st["gradient"][1], np.float32)
        return c
    c0, c1 = (np.array(c, np.float32) for c in st["gradient"])
    core = c0 * (1 - tm[..., None]) + c1 * tm[..., None]
    return dict(core=core, glow=core, hot=core * 0.12 + 255 * 0.88, dark=core * 0.1)


def head_marker(cv, st, c, wb, t, ha, shp):
    """Pulsing ring (or hexagon) + dot + crosshair ticks at c (crop coords)."""
    h, w = shp
    q = lambda p: tuple(int(v) for v in np.round(np.asarray(p) * SS * 16))
    def m_new(): return np.zeros((h * SS, w * SS), np.uint8)
    ring, dot, ticks = m_new(), m_new(), m_new()
    r = wb * 3.2 * (1 + 0.08 * np.sin(2 * np.pi * t / 1.1))
    lw_ = max(1, int(round(wb * 0.45 * SS)))
    if st.get("marker_shape") == "hex":
        hx = np.round(hexagon(c, r) * SS * 16).astype(np.int32)
        cv2.polylines(ring, [hx], True, 255, lw_, cv2.LINE_AA, shift=4)
        cv2.fillPoly(dot, [np.round(hexagon(c, wb * 1.1) * SS * 16).astype(np.int32)], 255, cv2.LINE_AA, shift=4)
    else:
        cv2.circle(ring, q(c), int(r * SS * 16), 255, lw_, cv2.LINE_AA, shift=4)
        cv2.circle(dot, q(c), int(wb * 1.0 * SS * 16), 255, -1, cv2.LINE_AA, shift=4)
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        v = np.array([dx, dy], float)
        cv2.line(ticks, q(c + v * r * 1.35), q(c + v * r * 1.85), 255, max(1, int(round(wb * 0.4 * SS))),
                 cv2.LINE_AA, shift=4)
    f = lambda m: cv2.resize(m, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    ring, dot, ticks = f(ring), f(dot), f(ticks)
    C = colors(st)
    mk = np.maximum(ring, ticks); both = np.maximum(mk, dot)
    over(cv, C["dark"], cv2.GaussianBlur(both, (0, 0), wb * 0.6), st["dark_alpha"] * ha)
    if st["glow_mult"] > 0:
        add(cv, C["core"], np.clip(cv2.GaussianBlur(both, (0, 0), wb * 1.6) * 2, 0, 1), min(1, 0.5 * st["glow_mult"]) * ha)
    over(cv, C["core"], mk, 0.95 * ha)
    over(cv, C["hot"], dot, ha)


def unpremul_patch(x0, y0, cv):
    a = cv[..., 3:]
    rgb = np.where(a > 1e-4, cv[..., :3] / np.maximum(a, 1e-4), 0)
    return x0, y0, np.clip(np.concatenate([rgb, a], -1) * 255 + 0.5, 0, 255).astype(np.uint8)


def render(i):
    pts, OK, st = S["pts"], S["OK"], S["st"]
    Tf, wb = S["Tf"], S["wb"]
    ink = Tf <= 0
    j0 = 0 if ink else max(0, int(i - Tf))
    js = [j for j in range(j0, i + 1) if OK[j]]
    head = OK[i]
    if not js:
        return None
    first = js[0]
    pairs = []
    for a, b in zip(js[:-1], js[1:]):
        if b - a != 1:
            continue
        if ink:
            al, wd, tv = 1.0, wb, (b - first) / max(1, i - first)
        else:
            age = (i - b) / Tf
            if age >= 1:
                continue
            al = (1 - age) ** 1.6; wd = wb * (0.35 + 0.65 * (1 - age)); tv = 1 - age
        pairs.append((pts[a], pts[b], wd, al, tv))
    if not pairs and not head:
        return None
    G = st["glow_mult"]
    used = np.array([p[0] for p in pairs] + [p[1] for p in pairs] + ([pts[i]] if head else []))
    pad = wb * 9
    x0 = int(max(0, used[:, 0].min() - pad)); x1 = int(min(S["W"], used[:, 0].max() + pad))
    y0 = int(max(0, used[:, 1].min() - pad)); y1 = int(min(S["H"], used[:, 1].max() + pad))
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    shp = (y1 - y0, x1 - x0); off = np.array([x0, y0], float)
    cv = np.zeros(shp + (4,), np.float32)
    if pairs:
        core, hot, dark, tm = _line_masks(pairs, shp, off)
        C = colors(st, tm)
        over(cv, C["dark"], cv2.GaussianBlur(dark, (0, 0), wb * 0.5), st["dark_alpha"] * 0.8)
        if G > 0:
            add(cv, C["glow"], np.clip(cv2.GaussianBlur(core, (0, 0), wb * 4.0) * 3.0, 0, 1), min(1, 0.32 * G))
            add(cv, C["glow"], np.clip(cv2.GaussianBlur(core, (0, 0), wb * 1.4) * 1.8, 0, 1), min(1, 0.5 * G))
        over(cv, C["core"], core, 1.0)
        over(cv, C["hot"], hot, 0.8)
    if head and st.get("markers", True):
        ha = min(1.0, S["run"][i] / max(1, 0.12 * S["fps"]))
        head_marker(cv, st, pts[i] - off, wb, i / S["fps"], ha, shp)
    return unpremul_patch(x0, y0, cv)
