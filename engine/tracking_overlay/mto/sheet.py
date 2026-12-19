"""track_check.png (raw tracking drawn on a frame) and style_sheet.png (one composite per preset)."""
import importlib, os
import numpy as np, cv2
from . import media, style as style_mod
from .renderers import RENDERERS

LIP_IDX = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146,
           78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95]


def pick_frame(npz, cfg, fps, mode):
    d = np.load(npz); ok = d["ok"]; N = len(ok)
    good = np.where(ok)[0]
    if not len(good):
        raise SystemExit("nothing was tracked in this video")
    if cfg and cfg.get("chunks"):
        best = None
        chs = sorted(cfg["chunks"], key=lambda c: c["s"])
        for k, ch in enumerate(chs):
            nxt = chs[k + 1]["s"] if k + 1 < len(chs) else 1e9
            show_end = min(nxt - 0.03, ch["e"] + 0.9)
            i = int(round(min(show_end - 0.25, ch["e"] + 0.3) * fps))
            if 0 <= i < N and ok[max(0, i - 20):i + 1].all():
                score = len(str(ch.get("en", "")).split())
                if best is None or score > best[0]:
                    best = (score, i)
        if best:
            return best[1]
    runs = np.split(good, np.where(np.diff(good) != 1)[0] + 1)
    r = max(runs, key=len)
    return int(r[int(len(r) * (0.5 if mode == "lips" else 0.7))])


def track_check(src, meta, npz, lut_dir, out_dir, mode, landmark, frame=None):
    d = np.load(npz); P, ok = d["pts"], d["ok"]
    i = frame if frame is not None else pick_frame(npz, None, float(meta["fps"]), mode)
    img = media.grab_frame(src, meta, lut_dir, i).copy()
    s = max(1, int(min(meta["W"], meta["H"]) / 700))
    lms = [min(int(k), P.shape[1] - 1) for k in landmark]
    if mode != "lips":
        path = P[:, lms].mean(1)
        for a in range(len(ok) - 1):
            if ok[a] and ok[a + 1]:
                cv2.line(img, tuple(int(v) for v in path[a]), tuple(int(v) for v in path[a + 1]), (255, 200, 0), s, cv2.LINE_AA)
    if ok[i]:
        idx = LIP_IDX if mode == "lips" else range(P.shape[1])
        for k in idx:
            cv2.circle(img, tuple(int(v) for v in P[i, k]), 2 * s, (0, 255, 0), -1, cv2.LINE_AA)
        if mode != "lips":
            cv2.drawMarker(img, tuple(int(v) for v in P[i, lms].mean(0)), (255, 0, 80), cv2.MARKER_CROSS, 18 * s, 2 * s)
    cv2.putText(img, f"frame {i}  tracked {int(ok.sum())}/{len(ok)}", (20 * s, 40 * s), cv2.FONT_HERSHEY_SIMPLEX,
                s * 0.8, (255, 255, 0), s, cv2.LINE_AA)
    k = min(1.0, 1600 / img.shape[0])
    img = cv2.resize(img, (int(img.shape[1] * k), int(img.shape[0] * k)), interpolation=cv2.INTER_AREA)
    path = os.path.join(out_dir, "track_check.png")
    cv2.imwrite(path, cv2.cvtColor(img, cv2.COLOR_RGB2BGR))
    return path


def _comp(base, patches):
    img = base.astype(np.float32) / 255
    for x, y, p in patches:
        h, w = p.shape[:2]
        a = p[..., 3:].astype(np.float32) / 255
        img[y:y + h, x:x + w] = p[..., :3].astype(np.float32) / 255 * a + img[y:y + h, x:x + w] * (1 - a)
    return img


def _as_list(r):
    return [] if r is None else ([r] if isinstance(r, tuple) else r)


def make(src, meta, ctx, renderers, lut_dir, out_dir, style_for, frame=None):
    W, H, fps = meta["W"], meta["H"], float(meta["fps"])
    i = frame if frame is not None else pick_frame(ctx["npz"], ctx.get("cfg"), fps, ctx["mode"])
    base = media.grab_frame(src, meta, lut_dir, i)
    th = 900 if H >= W else 560
    tw = int(round(W * th / H))
    tiles, crop = [], None
    for n in style_mod.load():
        st = style_for(n)
        pats, focus = [], []
        for r in renderers:
            mod = importlib.import_module(RENDERERS[r])
            mod.init(dict(ctx, style=st))
            got = _as_list(mod.render(i))
            pats += got
            if r in ("lip_outline", "trail", "skeleton"):
                focus += got
        if crop is None:
            if focus:
                x0 = min(p[0] for p in focus); y0 = min(p[1] for p in focus)
                x1 = max(p[0] + p[2].shape[1] for p in focus); y1 = max(p[1] + p[2].shape[0] for p in focus)
            else:
                x0, y0, x1, y1 = W // 3, H // 3, 2 * W // 3, 2 * H // 3
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            cw = max(x1 - x0, (y1 - y0) / 0.62, 0.22 * min(W, H)) * 1.15
            ch_ = cw * 0.62
            crop = [int(max(0, cx - cw / 2)), int(max(0, cy - ch_ / 2)), int(min(W, cx + cw / 2)), int(min(H, cy + ch_ / 2))]
        img = _comp(base, pats)
        thumb = cv2.resize(img, (tw, th), interpolation=cv2.INTER_AREA)
        c = img[crop[1]:crop[3], crop[0]:crop[2]]
        zh = int(round(tw * c.shape[0] / max(1, c.shape[1])))
        zoom = cv2.resize(c, (tw, zh), interpolation=cv2.INTER_AREA if c.shape[1] > tw else cv2.INTER_CUBIC)
        lab = np.full((54, tw, 3), 0.08, np.float32)
        cv2.putText(lab, n, (12, 38), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (1, 1, 1), 2, cv2.LINE_AA)
        tiles.append(np.vstack([lab, zoom, thumb]))
    cols = 4 if len(tiles) > 4 else len(tiles)
    while len(tiles) % cols:
        tiles.append(np.zeros_like(tiles[0]))
    sep = lambda t: np.pad(t, ((6, 6), (6, 6), (0, 0)))
    rows = [np.hstack([sep(t) for t in tiles[k:k + cols]]) for k in range(0, len(tiles), cols)]
    sheet = (np.vstack(rows) * 255).clip(0, 255).astype(np.uint8)
    path = os.path.join(out_dir, "style_sheet.png")
    cv2.imwrite(path, cv2.cvtColor(sheet, cv2.COLOR_RGB2BGR))
    return path, i
