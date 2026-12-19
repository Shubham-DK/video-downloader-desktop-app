"""Tracker plugins. Each module exposes:
    KEY_OPTS: option names that invalidate the cache
    DEFAULT_RENDERERS: list of renderer names
    track(src, meta, lut_dir, opts) -> dict(pts=(N,K,2) float32 display px, ok=(N,) bool, **extra)
The cache is <out>/track_<mode>.npz (pts, ok, W, H, N, key, src_size)."""
import importlib, json, os, sys
import numpy as np
from .. import media

TRACKERS = {"lips": "mto.trackers.lips", "hand": "mto.trackers.hand", "pen": "mto.trackers.pen"}


def get(mode):
    if mode not in TRACKERS:
        raise SystemExit(f"unknown mode '{mode}' (choose: {', '.join(TRACKERS)})")
    return importlib.import_module(TRACKERS[mode])


def cache_key(mod, opts):
    return json.dumps({k: opts.get(k) for k in getattr(mod, "KEY_OPTS", [])}, sort_keys=True)


def load_or_track(mode, src, meta, npz, lut_dir, opts, force=False):
    mod = get(mode)
    key = cache_key(mod, opts)
    if not force and os.path.exists(npz):
        d = np.load(npz)
        if (int(d["W"]), int(d["H"]), int(d["N"])) == (meta["W"], meta["H"], meta["n"]) \
                and int(d["src_size"]) == os.stat(src).st_size and str(d["key"]) == key:
            return d, True
    r = mod.track(src, meta, lut_dir, opts)
    np.savez(npz, W=meta["W"], H=meta["H"], N=meta["n"], key=key, src_size=os.stat(src).st_size, **r)
    return np.load(npz), False


def decode_small(src, meta, lut_dir, max_side=1920):
    """Yield (k, rgb_small, scale) for every frame (k < N), SDR tone-mapped, at <= max_side."""
    W, H, N = meta["W"], meta["H"], meta["n"]
    s = min(1.0, max_side / max(W, H))
    w, h = max(2, int(round(W * s / 2)) * 2), max(2, int(round(H * s / 2)) * 2)
    for k, img in enumerate(media.decode_frames(src, meta, lut_dir, w, h, "rgb24")):
        if k >= N:
            break
        if k % 60 == 0:
            sys.stderr.write(f"\r  tracking {k}/{N}   "); sys.stderr.flush()
        yield k, img, (W / w, H / h)
    sys.stderr.write("\n")


def fill_gaps(pts, ok, max_gap):
    """Linearly interpolate interior gaps of <= max_gap frames (marks them ok)."""
    ok = ok.copy(); idx = np.where(ok)[0]
    for a, b in zip(idx[:-1], idx[1:]):
        if 1 < b - a <= max_gap + 1:
            for j in range(a + 1, b):
                t = (j - a) / (b - a)
                pts[j] = pts[a] * (1 - t) + pts[b] * t
                ok[j] = True
    return pts, ok


def pick_hand(cands, prev, side, mirrored, gate=None):
    """cands: list of (label, (21,2) px). side: any|left|right (the person's actual hand).
    With a recent previous pick, candidates whose wrist jumped more than `gate` px are rejected."""
    if side != "any":
        want = side.capitalize()
        if not mirrored:  # MediaPipe labels assume a mirrored (selfie) image
            want = {"Left": "Right", "Right": "Left"}[want]
        cands = [c for c in cands if c[0] == want] or []
    if not cands:
        return None
    if prev is not None:
        best = min(cands, key=lambda c: np.linalg.norm(c[1][0] - prev[0]))
        if gate and np.linalg.norm(best[1][0] - prev[0]) > gate:
            return None
        return best[1]
    return max(cands, key=lambda c: np.ptp(c[1][:, 0]) * np.ptp(c[1][:, 1]))[1]


def small_size(meta, max_side=1920):
    W, H = meta["W"], meta["H"]
    s = min(1.0, max_side / max(W, H))
    return max(2, int(round(W * s / 2)) * 2), max(2, int(round(H * s / 2)) * 2)


def run_hands(src, meta, lut_dir, opts):
    """Pass 1: MediaPipe Hands on the downscaled frame. Pass 2 (unless opts['no_refine']): re-run Hands on a
    full-resolution square crop centred on the pass-1 hand - much more precise for small / wide-shot hands."""
    import mediapipe as mp
    from scipy.ndimage import gaussian_filter1d
    W, H, N, fps = meta["W"], meta["H"], meta["n"], float(meta["fps"])
    pts = np.full((N, 21, 2), np.nan, np.float32); ok = np.zeros(N, bool)
    hands = mp.solutions.hands.Hands(static_image_mode=False, max_num_hands=2, model_complexity=1,
                                     min_detection_confidence=0.4, min_tracking_confidence=0.4)
    prev, prev_k = None, -999
    for k, img, (sx, sy) in decode_small(src, meta, lut_dir):
        r = hands.process(img)
        if not r.multi_hand_landmarks:
            continue
        h, w = img.shape[:2]
        cands = [(hd.classification[0].label,
                  np.array([(p.x * w * sx, p.y * h * sy) for p in lm.landmark], np.float32))
                 for lm, hd in zip(r.multi_hand_landmarks, r.multi_handedness)]
        sel = pick_hand(cands, prev if k - prev_k < 15 else None, opts.get("hand", "any"), opts.get("mirrored", False),
                        gate=0.15 * min(W, H) * (1 + (k - prev_k - 1) / 10))
        if sel is not None:
            pts[k] = sel; ok[k] = True; prev, prev_k = sel, k
    hands.close()
    print(f"        hands pass 1 (downscaled): {int(ok.sum())}/{N} frames", flush=True)
    if opts.get("no_refine") or ok.sum() < 2 or max(W, H) <= 1920:
        return pts, ok
    # ---- pass 2: full-res crop refine
    idx = np.where(ok)[0]
    ctr = np.zeros((N, 2)); ext = np.zeros(N)
    ctr[idx] = (pts[idx].min(1) + pts[idx].max(1)) / 2
    ext[idx] = np.ptp(pts[idx], 1).max(1)
    near = np.zeros(N, bool)
    for j in range(N):
        near[j] = np.min(np.abs(idx - j)) <= 0.5 * fps
    cf = np.stack([np.interp(np.arange(N), idx, ctr[idx, d]) for d in (0, 1)], 1)
    ef = np.interp(np.arange(N), idx, ext[idx])
    cf = gaussian_filter1d(cf, 0.08 * fps, axis=0, mode="nearest"); ef = gaussian_filter1d(ef, 0.3 * fps, mode="nearest")
    hands = mp.solutions.hands.Hands(static_image_mode=False, max_num_hands=2, model_complexity=1,
                                     min_detection_confidence=0.3, min_tracking_confidence=0.3)
    ref = pts.copy(); rok = np.zeros(N, bool)
    for k, img, _ in decode_small(src, meta, lut_dir, max_side=10 ** 6):
        if not near[k]:
            continue
        C = int(np.clip(3.0 * ef[k], 256, min(W, H)))
        x0 = int(np.clip(cf[k, 0] - C / 2, 0, W - C)); y0 = int(np.clip(cf[k, 1] - C / 2, 0, H - C))
        r = hands.process(np.ascontiguousarray(img[y0:y0 + C, x0:x0 + C]))
        if not r.multi_hand_landmarks:
            continue
        cands = [(hd.classification[0].label,
                  np.array([(p.x * C + x0, p.y * C + y0) for p in lm.landmark], np.float32))
                 for lm, hd in zip(r.multi_hand_landmarks, r.multi_handedness)]
        guide = pts[k] if ok[k] else None
        if guide is None:
            g = np.tile(cf[k], (21, 1)); guide = g
        sel = min(cands, key=lambda c: np.linalg.norm(c[1][0] - guide[0]) + np.linalg.norm(c[1][9] - guide[9]))[1]
        if np.linalg.norm(sel.mean(0) - cf[k]) < 0.6 * C:
            ref[k] = sel; rok[k] = True
    hands.close()
    ok2 = ok | rok
    print(f"        hands pass 2 (full-res crop): {int(rok.sum())}/{N} frames refined, {int(ok2.sum())} total", flush=True)
    return ref, ok2
