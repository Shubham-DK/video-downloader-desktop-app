"""Lip-outline renderer (mode lips). render(i) -> (x0, y0, straight-alpha RGBA uint8 patch) or None.
Centripetal Catmull-Rom outer + inner lip curves, dark legibility edge, bloom + tight glow, hot centre,
draw-on intro with leading sparks, corner rings + centre ticks, travelling light pulse, fades on gaps."""
import numpy as np, cv2
from scipy.ndimage import gaussian_filter1d

UP_O = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291]
LO_O = [291, 375, 321, 405, 314, 17, 84, 181, 91, 146, 61]
UP_I = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]
LO_I = [308, 324, 318, 402, 317, 14, 87, 178, 88, 95, 78]
SS = 4
S = {}


def init(ctx):
    cv2.setNumThreads(1)
    style, fps, n = ctx["style"], ctx["fps"], ctx["N"]
    d = np.load(ctx["npz"])
    P, OK = d["pts"].astype(np.float64), d["ok"].copy()
    W, H = int(d["W"]), int(d["H"])
    N = n or len(P)
    if len(P) < N:
        P = np.concatenate([P, np.full((N - len(P),) + P.shape[1:], np.nan)]); OK = np.concatenate([OK, np.zeros(N - len(OK), bool)])
    P, OK = P[:N], OK[:N]
    fr = fps / 30.0
    DRAW_ON, FADE_OUT, FADE_IN = max(1, round(16 * fr)), max(1, round(6 * fr)), max(1, round(6 * fr))
    segs, f = [], 0
    while f < N:
        if OK[f]:
            s = f
            while f < N and OK[f]:
                f += 1
            segs.append((s, f))
        else:
            f += 1
    prog, alpha, lipw = np.zeros(N), np.zeros(N), np.full(N, np.nan)
    for s, e in segs:
        P[s:e] = gaussian_filter1d(P[s:e], sigma=1.1 * fr, axis=0, mode="nearest")
        for i in range(s, e):
            k = i - s
            prog[i] = 1.0 if not style["drawon"] else min(1.0, k / DRAW_ON)
            a_in = min(1.0, k / FADE_IN)
            a_out = min(1.0, (e - 1 - i) / FADE_OUT) if e < N else 1.0
            alpha[i] = min(a_in, a_out)
        lw = np.linalg.norm(P[s:e, 61] - P[s:e, 291], axis=1)
        lipw[s:e] = gaussian_filter1d(lw, 6 * fr, mode="nearest")
    S.update(P=P, OK=OK, W=W, H=H, N=N, prog=prog, alpha=alpha, lipw=lipw, fps=fps, st=style,
             floor=max(1.2, 4.5 * min(W, H) / 2160.0), segs=segs)


def ease(t):
    return 4 * t * t * t if t < .5 else 1 - (-2 * t + 2) ** 3 / 2


def catmull(pts, n=14):
    p = np.vstack([2 * pts[0] - pts[1], pts, 2 * pts[-1] - pts[-2]])
    out = []
    for i in range(1, len(p) - 2):
        p0, p1, p2, p3 = p[i - 1], p[i], p[i + 1], p[i + 2]
        def tj(ti, a, b): return ti + max(np.linalg.norm(b - a), 1e-6) ** 0.5
        t0 = 0; t1 = tj(t0, p0, p1); t2 = tj(t1, p1, p2); t3 = tj(t2, p2, p3)
        for t in np.linspace(t1, t2, n, endpoint=False):
            a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
            a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
            a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
            b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
            b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
            out.append((t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2)
    out.append(pts[-1])
    return np.array(out)


def trim(c, frac):
    if frac >= 1: return c
    seg = np.linalg.norm(np.diff(c, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)]); L = cum[-1] * frac
    k = np.searchsorted(cum, L)
    if k <= 0: return c[:1]
    t = (L - cum[k - 1]) / max(seg[k - 1], 1e-9)
    return np.vstack([c[:k], c[k - 1] + t * (c[k] - c[k - 1])])


def mask_lines(curves, width, shape, off):
    h, w = shape
    m = np.zeros((h * SS, w * SS), np.uint8)
    th = max(1, int(round(width * SS)))
    for c in curves:
        if len(c) < 2: continue
        q = np.round((c - off) * SS * 16).astype(np.int32)
        cv2.polylines(m, [q], False, 255, th, cv2.LINE_AA, shift=4)
    return cv2.resize(m, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def mask_circles(cs, r, shape, off, thick=-1):
    h, w = shape
    m = np.zeros((h * SS, w * SS), np.uint8)
    for c in cs:
        q = tuple(int(v) for v in np.round((c - off) * SS * 16))
        cv2.circle(m, q, int(round(r * SS * 16)), 255,
                   -1 if thick < 0 else max(1, int(round(thick * SS))), cv2.LINE_AA, shift=4)
    return cv2.resize(m, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def over(dst, rgb, m, a):
    k = np.clip(m * a, 0, 1)[..., None]
    dst[..., :3] = np.asarray(rgb, np.float32) / 255 * k + dst[..., :3] * (1 - k)
    dst[..., 3:] = k + dst[..., 3:] * (1 - k)


def add(dst, rgb, m, a):
    k = np.clip(m * a, 0, 1)[..., None]
    c = np.asarray(rgb, np.float32) / 255
    dst[..., :3] = 1 - (1 - dst[..., :3]) * (1 - c * k)
    dst[..., 3:] = 1 - (1 - dst[..., 3:]) * (1 - k)


def _palette(st, shp, off, pl, pr_):
    """Colour per role: constant RGB vectors, or (h,w,3) fields for gradient styles."""
    keys = ("core", "glow", "hot", "dark", "pulse", "pulse_hot", "spark")
    if not st.get("gradient"):
        return {k: np.array(st[k], np.float32) for k in keys}
    c0, c1 = (np.array(c, np.float32) for c in st["gradient"])
    xs = np.arange(shp[1], dtype=np.float32) + off[0]
    t = np.clip((xs - pl[0]) / max(pr_[0] - pl[0], 1e-6), 0, 1)[None, :, None]
    core = np.broadcast_to(c0 * (1 - t) + c1 * t, shp + (3,))
    w = np.float32(255)
    mix = lambda a, tt: a * (1 - tt) + w * tt
    return dict(core=core, glow=core, hot=mix(core, .88), dark=core * 0.1, pulse=mix(core, .55),
                pulse_hot=mix(core, .92), spark=mix(core, .97))


def hexagon(c, r, rot=np.pi / 6):
    a = rot + np.arange(6) * np.pi / 3
    return np.stack([c[0] + r * np.cos(a), c[1] + r * np.sin(a)], 1)


def fill_poly(polys, shp, off):
    m = np.zeros((shp[0] * SS, shp[1] * SS), np.uint8)
    cv2.fillPoly(m, [np.round((q - off) * SS * 16).astype(np.int32) for q in polys], 255, cv2.LINE_AA, shift=4)
    return cv2.resize(m, (shp[1], shp[0]), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def closed(h):
    return np.vstack([h, h[:1]])


def _hex_pattern(cv, st, p, uo, lo, lw, core, shp, off, t, pr):
    ui, li = catmull(p[UP_I]), catmull(p[LO_I])
    lip = fill_poly([np.vstack([uo, lo[1:]])], shp, off)
    mouth = fill_poly([np.vstack([ui, li[1:]])], shp, off)
    region = np.clip(lip - mouth * 0.85, 0, 1)
    allp = np.vstack([uo, lo])
    r = lw * 0.045
    cx0, cy0 = allp[:, 0].min() - r * 2, allp[:, 1].min() - r * 2
    dx, dy = np.sqrt(3) * r, 1.5 * r
    hexes = []
    for row in range(int((np.ptp(allp[:, 1]) + 4 * r) / dy) + 2):
        for col in range(int((np.ptp(allp[:, 0]) + 4 * r) / dx) + 2):
            c = np.array([cx0 + col * dx + (dx / 2 if row % 2 else 0), cy0 + row * dy])
            hexes.append(closed(hexagon(c, r * 0.92)))
    grid = mask_lines(hexes, max(0.6, 0.0035 * lw * st["thickness"]), shp, off)
    xs = (np.arange(shp[1]) + off[0] - allp[:, 0].min()) / max(np.ptp(allp[:, 0]), 1)
    wave = 0.35 + 0.65 * np.exp(-0.5 * ((xs - ((t * 0.55) % 1.6 - 0.3)) / 0.12) ** 2)
    over(cv, np.array(st["pattern_color"], np.float32), grid * region * wave[None, :], 0.75 * pr)


def _hex_markers(cv, C, st, p, core, shp, off, mk):
    nodes = [p[k] for k in UP_O + LO_O[1:-1]]
    over(cv, C["core"], mask_lines([closed(hexagon(n, core * 1.5)) for n in nodes], core * 0.45, shp, off), 0.9 * mk)
    for k in (61, 291):
        hx = hexagon(p[k], core * 3.4)
        over(cv, C["dark"], fill_poly([hx], shp, off), 0.35 * mk)
        over(cv, C["core"], mask_lines([closed(hx)], core * 0.6, shp, off), mk)
        over(cv, C["hot"], fill_poly([hexagon(p[k], core * 1.1)], shp, off), mk)


def render(i):
    P, OK, W, H, st = S["P"], S["OK"], S["W"], S["H"], S["st"]
    if not OK[i] or S["alpha"][i] <= 0:
        return None
    A, lw, p = S["alpha"][i], S["lipw"][i], P[i]
    G = st["glow_mult"]
    core = max(S["floor"], 0.02 * lw) * st["thickness"] * st.get("line_scale", 1.0)
    pr = ease(S["prog"][i])
    uo, lo = catmull(p[UP_O]), catmull(p[LO_O])
    outer = [trim(uo, pr), trim(lo[::-1], pr)]
    inner = [trim(catmull(p[UP_I]), pr), trim(catmull(p[LO_I])[::-1], pr)] if st["inner"] else []
    allp = np.vstack([uo, lo])
    pad = lw * 0.55 * max(1.0, st["thickness"])
    x0 = int(max(0, allp[:, 0].min() - pad)); x1 = int(min(W, allp[:, 0].max() + pad))
    y0 = int(max(0, allp[:, 1].min() - pad)); y1 = int(min(H, allp[:, 1].max() + pad))
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    shp = (y1 - y0, x1 - x0); off = np.array([x0, y0], float)
    C = _palette(st, shp, off, p[61], p[291])
    cv = np.zeros(shp + (4,), np.float32)

    ow, iw = core, core * 0.62
    m_out = mask_lines(outer, ow, shp, off)
    m_in = mask_lines(inner, iw, shp, off) if inner else np.zeros(shp, np.float32)
    m_core = np.maximum(m_out, m_in)
    # 1. dark contour edge for legibility on skin / beard
    m_dark = mask_lines(outer, ow * 2.6, shp, off)
    if inner:
        m_dark = np.maximum(m_dark, mask_lines(inner, iw * 2.6, shp, off))
    over(cv, C["dark"], cv2.GaussianBlur(m_dark, (0, 0), core * 0.45), st["dark_alpha"])
    # 1b. optional pattern inside the lips (hex lattice + sweeping brightness wave), fades in with the draw-on
    if st.get("pattern") == "hex":
        _hex_pattern(cv, st, p, uo, lo, lw, core, shp, off, i / S["fps"], pr)
    # 2. wide soft bloom + tight glow
    if G > 0:
        add(cv, C["glow"], np.clip(cv2.GaussianBlur(m_core, (0, 0), core * 5.0) * 5.0, 0, 1), min(1, 0.30 * G))
        add(cv, C["glow"], np.clip(cv2.GaussianBlur(m_core, (0, 0), core * 1.6) * 2.2, 0, 1), min(1, 0.55 * G))
    # 3. core neon line + hot centre
    over(cv, C["core"], m_out, 1.0)
    if inner:
        over(cv, C["core"], m_in, 0.85)
    over(cv, C["hot"], mask_lines(outer, ow * 0.36, shp, off), 0.85)
    if inner:
        over(cv, C["hot"], mask_lines(inner, iw * 0.34, shp, off), 0.6)
    # leading sparks during draw-on
    if pr < 1:
        tips = [c[-1] for c in outer if len(c)]
        sp = mask_circles(tips, core * 1.1, shp, off)
        if G > 0:
            add(cv, C["glow"], np.clip(cv2.GaussianBlur(sp, (0, 0), core * 2) * 3, 0, 1), min(1, 0.9 * G))
        over(cv, C["spark"], sp, 1.0)
    # 4. light pulse travelling around the outer contour
    if pr >= 1 and st["pulse_on"]:
        loop = np.vstack([uo, lo[1:]])
        seg = np.linalg.norm(np.diff(loop, axis=0), axis=1)
        cum = np.concatenate([[0], np.cumsum(seg)]) / max(seg.sum(), 1e-9)
        c = (i / S["fps"] / 2.4) % 1.0
        dist = np.minimum(abs(cum - c), 1 - abs(cum - c))
        g = np.exp(-0.5 * (dist / 0.045) ** 2)
        idx = np.where(g > 0.05)[0]
        if len(idx) > 1:
            m_p = np.zeros(shp, np.float32)
            for r in np.split(idx, np.where(np.diff(idx) != 1)[0] + 1):
                if len(r) < 2: continue
                m_p = np.maximum(m_p, mask_lines([loop[r]], ow * 1.5, shp, off) * g[r].max())
            gm = np.zeros(shp, np.float32)
            for k in idx:
                q = (loop[k] - off).astype(int)
                if 0 <= q[1] < shp[0] and 0 <= q[0] < shp[1]:
                    cv2.circle(gm, (int(q[0]), int(q[1])), max(1, int(ow * 3)), float(g[k]), -1)
            gm = cv2.GaussianBlur(gm, (0, 0), ow * 2)
            m_p = m_p * np.clip(gm / max(gm.max(), 1e-6), 0, 1)
            if G > 0:
                add(cv, C["pulse"], np.clip(cv2.GaussianBlur(m_p, (0, 0), core * 2.2) * 3.0, 0, 1), min(1, 0.75 * G))
            over(cv, C["pulse_hot"], m_p, 0.9)
    # 5. corner rings + centre ticks (fade in at the end of the draw-on)
    if st["markers"] and st.get("marker_shape") == "hex":
        pg = S["prog"][i]
        mk = max(0.0, min(1.0, (pg * 16 - 12) / 4)) if pg < 1 else 1.0
        if mk > 0:
            _hex_markers(cv, C, st, p, core, shp, off, mk)
    elif st["markers"]:
        pg = S["prog"][i]
        mk = max(0.0, min(1.0, (pg * 16 - 12) / 4)) if pg < 1 else 1.0
        if mk > 0:
            corners = [p[61], p[291]]
            ring = mask_circles(corners, core * 2.6, shp, off, thick=core * 0.45)
            if G > 0:
                add(cv, C["glow"], cv2.GaussianBlur(ring, (0, 0), core), min(1, 0.5 * G) * mk)
            over(cv, C["core"], ring, 0.9 * mk)
            over(cv, C["hot"], mask_circles(corners, core * 0.75, shp, off), mk)
            ticks = [p[0], p[17]]
            over(cv, C["dark"], mask_circles(ticks, core * 0.95, shp, off), 0.5 * mk)
            over(cv, C["hot"], mask_circles(ticks, core * 0.6, shp, off), 0.9 * mk)
    cv *= A
    a = cv[..., 3:]
    rgb = np.where(a > 1e-4, cv[..., :3] / np.maximum(a, 1e-4), 0)
    return x0, y0, np.clip(np.concatenate([rgb, a], -1) * 255 + 0.5, 0, 255).astype(np.uint8)
