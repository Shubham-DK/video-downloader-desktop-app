"""Pen (single point). Methods, in priority order:
  colour  --pen-pick X,Y,T  (sample the pen/cap colour at that point and time) or --pen-hsv HLO,HHI[,SMIN,VMIN]
          -> HSV blob tracking with continuity gating (best for a coloured cap/body). Hue = OpenCV 0-179,
          measured on the tone-mapped SDR frame.
  csrt    --point X,Y [--point-frame F] -> OpenCV CSRT patch tracker from frame F onward.
  hand    (default) hand-anchored estimate from MediaPipe Hands: between thumb & index tips pushed along the
          index finger by --pen-reach (fraction of finger length). Robust, approximate.
X,Y are displayed pixels or 0-1 fractions. Always check track_check.png."""
import numpy as np, cv2
from . import decode_small, run_hands, fill_gaps, small_size
from .. import media

KEY_OPTS = ["point", "point_frame", "pen_pick", "pen_hsv", "pen_roi", "hand", "mirrored", "pen_reach", "no_refine"]
DEFAULT_RENDERERS = ["trail"]


def _xy(x, y, W, H):
    x, y = float(x), float(y)
    return (x * W, y * H) if (x <= 1 and y <= 1) else (x, y)


def _hsv_ranges(h_lo, h_hi, smin, vmin):
    if h_lo <= h_hi:
        return [((h_lo, smin, vmin), (h_hi, 255, 255))]
    return [((h_lo, smin, vmin), (179, 255, 255)), ((0, smin, vmin), (h_hi, 255, 255))]


def _sample_hsv(src, meta, lut_dir, pick):
    x, y, t = (float(v) for v in pick.split(","))
    W, H = meta["W"], meta["H"]
    w, h = small_size(meta)
    X, Y = _xy(x, y, W, H)
    f = int(round(t * float(meta["fps"])))
    img = media.grab_frame(src, meta, lut_dir, f, w, h)
    hsv = cv2.cvtColor(img, cv2.COLOR_RGB2HSV)
    cx, cy, r = int(X * w / W), int(Y * h / H), max(2, w // 300)
    patch = hsv[max(0, cy - r):cy + r + 1, max(0, cx - r):cx + r + 1].reshape(-1, 3)
    # circular hue median
    ang = patch[:, 0].astype(float) * np.pi / 90
    hm = int(round((np.arctan2(np.sin(ang).mean(), np.cos(ang).mean()) * 90 / np.pi) % 180))
    sm, vm = np.median(patch[:, 1]), np.median(patch[:, 2])
    lo, hi = (hm - 12) % 180, (hm + 12) % 180
    print(f"        sampled pen colour at ({X:.0f},{Y:.0f}) t={t}s: H={hm} S={sm:.0f} V={vm:.0f} "
          f"-> --pen-hsv {lo},{hi},{int(max(50, 0.5 * sm))},{int(max(40, 0.4 * vm))}", flush=True)
    return (lo, hi, int(max(50, 0.5 * sm)), int(max(40, 0.4 * vm))), (X, Y)


def _colour(src, meta, lut_dir, opts):
    W, H, N, fps = meta["W"], meta["H"], meta["n"], float(meta["fps"])
    start = None
    if opts.get("pen_pick"):
        (lo, hi, smin, vmin), start = _sample_hsv(src, meta, lut_dir, opts["pen_pick"])
    else:
        v = [int(x) for x in opts["pen_hsv"].split(",")]
        lo, hi = v[0], v[1]; smin = v[2] if len(v) > 2 else 70; vmin = v[3] if len(v) > 3 else 60
    rngs = _hsv_ranges(lo, hi, smin, vmin)
    roi = [float(x) for x in opts["pen_roi"].split(",")] if opts.get("pen_roi") else None
    pts = np.full((N, 1, 2), np.nan, np.float32); ok = np.zeros(N, bool)
    area = np.zeros(N, np.float32)  # blob area in displayed px^2 (depth proxy)
    prev = None
    lost = 0
    ker = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    for k, img, (sx, sy) in decode_small(src, meta, lut_dir):
        h, w = img.shape[:2]
        if prev is None and start is not None and k == 0:
            prev = np.array([start[0] / sx, start[1] / sy])
        hsv = cv2.cvtColor(img, cv2.COLOR_RGB2HSV)
        m = np.zeros((h, w), np.uint8)
        for a, b in rngs:
            m |= cv2.inRange(hsv, np.array(a), np.array(b))
        if roi:
            keep = np.zeros_like(m); keep[int(roi[1] * h):int(roi[3] * h), int(roi[0] * w):int(roi[2] * w)] = 1
            m *= keep
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, ker)
        n, lab, st, cen = cv2.connectedComponentsWithStats(m)
        amin = 25 * (min(w, h) / 1080) ** 2
        gate = 0.11 * min(w, h) * (1 + lost / (0.25 * fps))
        best = None
        for j in range(1, n):
            a = st[j, cv2.CC_STAT_AREA]
            if a < amin: continue
            c = cen[j]
            dist = 0 if prev is None else np.linalg.norm(c - prev)
            if prev is not None and dist > gate: continue
            score = a - 0.8 * dist
            if best is None or score > best[0]: best = (score, c, a)
        if best is not None:
            prev = best[1]; lost = 0
            pts[k, 0] = (best[1][0] * sx, best[1][1] * sy); ok[k] = True; area[k] = best[2] * sx * sy
        else:
            lost += 1
    return pts, ok, f"colour H{lo}-{hi}", dict(area=area)


def _csrt(src, meta, lut_dir, opts):
    W, H, N = meta["W"], meta["H"], meta["n"]
    px, py = _xy(*opts["point"].split(","), W, H)
    f0 = int(opts.get("point_frame") or 0)
    pts = np.full((N, 1, 2), np.nan, np.float32); ok = np.zeros(N, bool)
    tr = None
    for k, img, (sx, sy) in decode_small(src, meta, lut_dir):
        if k < f0:
            continue
        bgr = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
        if tr is None:
            b = max(12, int(0.035 * min(img.shape[:2])))
            tr = cv2.TrackerCSRT_create()
            tr.init(bgr, (int(px / sx - b / 2), int(py / sy - b / 2), b, b))
            pts[k, 0] = (px, py); ok[k] = True
            continue
        good, (x, y, w, h) = tr.update(bgr)
        if good:
            pts[k, 0] = ((x + w / 2) * sx, (y + h / 2) * sy); ok[k] = True
    return pts, ok, f"CSRT from frame {f0}", {}


def _hand(src, meta, lut_dir, opts):
    N = meta["n"]
    hp, hok = run_hands(src, meta, lut_dir, opts)
    reach = float(opts.get("pen_reach") or 0.35)
    pts = np.full((N, 1, 2), np.nan, np.float32)
    for k in np.where(hok)[0]:
        P = hp[k]
        d = P[8] - P[5]
        pts[k, 0] = 0.5 * (P[4] + P[8]) + d * reach
    return pts, hok.copy(), "hand-anchored estimate", {}


def track(src, meta, lut_dir, opts):
    if opts.get("pen_pick") or opts.get("pen_hsv"):
        pts, ok, method, extra = _colour(src, meta, lut_dir, opts)
    elif opts.get("point"):
        pts, ok, method, extra = _csrt(src, meta, lut_dir, opts)
    else:
        pts, ok, method, extra = _hand(src, meta, lut_dir, opts)
    raw = int(ok.sum())
    pts, ok = fill_gaps(pts, ok, max(1, int(round(0.12 * float(meta["fps"])))))
    print(f"        pen ({method}) tracked in {raw}/{meta['n']} frames ({int(ok.sum())} after gap fill)", flush=True)
    return dict(pts=pts, ok=ok, **extra)
