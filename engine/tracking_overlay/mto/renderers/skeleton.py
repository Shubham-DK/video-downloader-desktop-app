"""Hand skeleton (21 MediaPipe hand landmarks): bones + joints, fingertip rings, selected landmark emphasised."""
import numpy as np, cv2
from scipy.ndimage import gaussian_filter1d
from .lip_outline import over, add, hexagon
from .trail import segments, colors, unpremul_patch

BONES = [(0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8), (5, 9), (9, 10), (10, 11), (11, 12),
         (9, 13), (13, 14), (14, 15), (15, 16), (13, 17), (17, 18), (18, 19), (19, 20), (0, 17)]
TIPS = [4, 8, 12, 16, 20]
SS = 2
S = {}


def init(ctx):
    cv2.setNumThreads(1)
    d = np.load(ctx["npz"])
    P, OK = d["pts"].astype(np.float64)[:ctx["N"]], d["ok"][:ctx["N"]].copy()
    if P.shape[1] != 21:
        raise SystemExit("skeleton renderer needs --mode hand")
    fps = ctx["fps"]
    run = np.zeros(len(OK))
    for s, e in segments(OK):
        if e - s > 2:
            P[s:e] = gaussian_filter1d(P[s:e], sigma=0.03 * fps, axis=0, mode="nearest")
        run[s:e] = np.arange(e - s)
    S.update(P=P, OK=OK, run=run, fps=fps, W=ctx["W"], H=ctx["H"], st=ctx["style"],
             sel=[int(k) for k in (ctx.get("landmark") or [8])])


def render(i):
    if not S["OK"][i]:
        return None
    P, st = S["P"][i], S["st"]
    palm = np.linalg.norm(P[0] - P[9])
    ws = max(1.2, 0.045 * palm) * st["thickness"] * st.get("line_scale", 1.0) ** 0.5
    A = min(1.0, S["run"][i] / max(1, 0.12 * S["fps"]))
    pad = ws * 8
    x0 = int(max(0, P[:, 0].min() - pad)); x1 = int(min(S["W"], P[:, 0].max() + pad))
    y0 = int(max(0, P[:, 1].min() - pad)); y1 = int(min(S["H"], P[:, 1].max() + pad))
    if x1 - x0 < 2 or y1 - y0 < 2:
        return None
    h, w = y1 - y0, x1 - x0; off = np.array([x0, y0], float)
    q = lambda p: tuple(int(v) for v in np.round((p - off) * SS * 16))
    qa = lambda poly: np.round((poly - off) * SS * 16).astype(np.int32)
    def m_new(): return np.zeros((h * SS, w * SS), np.uint8)
    bones, edge, joints, rings, sel = m_new(), m_new(), m_new(), m_new(), m_new()
    hexm = st.get("marker_shape") == "hex"
    for a, b in BONES:
        cv2.line(edge, q(P[a]), q(P[b]), 255, max(1, int(round(ws * 2.6 * SS))), cv2.LINE_AA, shift=4)
        cv2.line(bones, q(P[a]), q(P[b]), 255, max(1, int(round(ws * SS))), cv2.LINE_AA, shift=4)
    for k in range(21):
        cv2.circle(joints, q(P[k]), int(ws * 1.25 * SS * 16), 255, -1, cv2.LINE_AA, shift=4)
    for k in TIPS:
        if hexm:
            cv2.polylines(rings, [qa(hexagon(P[k], ws * 2.6))], True, 255, max(1, int(round(ws * 0.5 * SS))), cv2.LINE_AA, shift=4)
        else:
            cv2.circle(rings, q(P[k]), int(ws * 2.6 * SS * 16), 255, max(1, int(round(ws * 0.5 * SS))), cv2.LINE_AA, shift=4)
    c = P[S["sel"]].mean(0)
    if hexm:
        cv2.polylines(sel, [qa(hexagon(c, ws * 4.2))], True, 255, max(1, int(round(ws * 0.7 * SS))), cv2.LINE_AA, shift=4)
    else:
        cv2.circle(sel, q(c), int(ws * 4.2 * SS * 16), 255, max(1, int(round(ws * 0.7 * SS))), cv2.LINE_AA, shift=4)
    f = lambda m: cv2.resize(m, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    bones, edge, joints, rings, sel = map(f, (bones, edge, joints, rings, sel))
    C = colors(st)
    core = np.array(st["gradient"][0], np.float32) if st.get("gradient") else C["core"]
    acc = C["core"]
    G = st["glow_mult"]
    cv = np.zeros((h, w, 4), np.float32)
    over(cv, C["dark"], cv2.GaussianBlur(np.maximum(edge, joints), (0, 0), ws * 0.5), st["dark_alpha"])
    allm = np.maximum.reduce([bones, joints, rings, sel])
    if G > 0:
        add(cv, core, np.clip(cv2.GaussianBlur(allm, (0, 0), ws * 3) * 2.2, 0, 1), min(1, 0.35 * G))
    over(cv, core, bones, 0.75)
    over(cv, acc, rings, 0.9)
    over(cv, acc, sel, 1.0)
    over(cv, C["hot"], joints, 0.95)
    cv *= A
    return unpremul_patch(x0, y0, cv)
