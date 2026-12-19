"""Two-tier "lip-read decoding" captions + HUD, resolution independent.
render(i) -> list of (x0, y0, straight-alpha RGBA uint8 patch).
cfg: {"hud_left": str, "hud_right": str,
      "chunks": [{"s": sec, "e": sec, "src": str, "en": str, "hl": [words]}]}
Sizes are scaled from a 2160px short-side reference. Portrait: captions top-anchored at 72% of H,
HUD at 6.5% of H (clear of Shorts/Reels UI). Landscape/square: captions bottom-anchored above 92.5% of H."""
import os, re, zlib
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont

SF = "/System/Library/Fonts/SFNS.ttf"
MONO = "/System/Library/Fonts/SFNSMono.ttf"
FALLBACKS = ["/System/Library/Fonts/Supplemental/Arial Unicode.ttf", "/Library/Fonts/Arial Unicode.ttf"]
GLYPHS = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789#%&*+<>/"
C = {}


def _font(path, size, var):
    for p in [path] + FALLBACKS + ["/System/Library/Fonts/Helvetica.ttc"]:
        if p and os.path.exists(p):
            f = ImageFont.truetype(p, max(8, int(round(size))))
            try: f.set_variation_by_name(var)
            except Exception: pass
            return f
    return ImageFont.load_default()


def _nonlatin(s):
    return any(ord(ch) > 0x24F and not (0x2000 <= ord(ch) <= 0x22FF) for ch in s)


def _norm(w):
    return re.sub(r"[^\w']+", "", w.lower())


def ease_out(t):
    t = min(max(t, 0), 1); return 1 - (1 - t) ** 3


def init(ctx):
    cv2.setNumThreads(1)
    cfg, W, H, fps, style = ctx["cfg"], ctx["W"], ctx["H"], ctx["fps"], ctx["style"]
    s = min(W, H) / 2160.0
    portrait = H > W
    capf = style.get("caption_font") or SF
    F = dict(cap=_font(capf, 148 * s, "Bold"), scr=_font(MONO, 100 * s, "Semibold"),
             src=_font(MONO, 74 * s, "Semibold"), hud=_font(SF, 58 * s, "Semibold"),
             hudm=_font(MONO, 50 * s, "Semibold"))
    FB = dict(cap=_font(FALLBACKS[0], 148 * s, ""), src=_font(FALLBACKS[0], 70 * s, ""))
    col = lambda k: np.array(style[k], np.float32)
    tiers = {
        "src": dict(font=F["src"], fb=FB["src"], scr=F["src"], lh=100 * s, base=col("accent"), base_a=0.92,
                    delay=0.0, tail=0.0, glow=False, maxw=min(0.815 * W, 2380 * s)),
        "en": dict(font=F["cap"], fb=FB["cap"], scr=F["scr"], lh=176 * s, base=col("text"), base_a=1.0,
                   delay=0.12, tail=0.25, glow=True, maxw=min(0.833 * W, 2430 * s)),
    }
    gap = 25 * s
    chunks = [dict(ch) for ch in cfg.get("chunks", []) if ch.get("en", "").strip() or ch.get("src", "").strip()]
    chunks.sort(key=lambda c: c["s"])
    tops, bots = [], []
    for k, ch in enumerate(chunks):
        nxt = chunks[k + 1]["s"] if k + 1 < len(chunks) else 1e9
        ch["show_end"] = min(nxt - 0.03, ch["e"] + 0.9)
        hl = {_norm(w) for w in ch.get("hl", [])}
        ch["tiers"] = {}
        lines = {}
        for name, T in tiers.items():
            toks = str(ch.get(name, "")).split()
            if not toks:
                continue
            f = T["fb"] if _nonlatin(" ".join(toks)) else T["font"]
            s0, s1 = ch["s"] + T["delay"], ch["e"] + T["tail"]
            wts = np.array([len(x) + 2 for x in toks], float)
            cum = np.concatenate([[0], np.cumsum(wts)]) / wts.sum()
            words = [{"w": w, "s": s0 + (s1 - s0) * cum[j] * 0.85, "f": f,
                      "hl": name == "en" and _norm(w) in hl} for j, w in enumerate(toks)]
            lines[name] = _wrap(words, f, T["maxw"], W)
            ch["tiers"][name] = words
        ns, ne = len(lines.get("src", [])), len(lines.get("en", []))
        block = ns * tiers["src"]["lh"] + (gap if ns and ne else 0) + ne * tiers["en"]["lh"]
        top = 0.71875 * H if portrait else 0.925 * H - block - 20 * s
        y = top
        for name in ("src", "en"):
            for ln in lines.get(name, []):
                for wd in ln:
                    wd["y"] = y
                y += tiers[name]["lh"]
            if name == "src" and ns and ne:
                y += gap
        tops.append(top); bots.append(top + block + 60 * s)
    if tops:
        ry0, ry1 = min(tops) - 300 * s, max(bots) + 300 * s
    else:
        ry0, ry1 = 0.7 * H, 0.95 * H
    RY0, RY1 = max(0, int(ry0)), min(H, int(ry1))
    hy0 = int(round(0.065 * H if portrait else 0.055 * H))
    HY0, HY1 = hy0, min(H, hy0 + int(round(170 * s)))
    mx = 120 * s if portrait else max(120 * s, 0.04 * W)
    C.update(W=W, H=H, fps=fps, s=s, F=F, T=tiers, CH=chunks, RY=(RY0, RY1), HY=(HY0, HY1), mx=mx,
             st=style, accent=col("accent"), highlight=col("highlight"), text=col("text"),
             hud_left=cfg.get("hud_left", ""), hud_right=cfg.get("hud_right", ""), cache={})
    _hud_static()


def _wrap(words, f, maxw, W):
    space = f.getlength(" ")
    wl = [f.getlength(w["w"]) for w in words]
    def width(a, b): return sum(wl[a:b]) + space * max(0, b - a - 1)
    n = len(words)
    if width(0, n) <= maxw or n < 2:
        cuts = [(0, n)]
    else:
        k = min(range(1, n), key=lambda k: max(width(0, k), width(k, n)))
        cuts = [(0, k), (k, n)]
        if max(width(0, k), width(k, n)) > maxw and n >= 3:  # three balanced lines
            best = None
            for a in range(1, n - 1):
                for b in range(a + 1, n):
                    m = max(width(0, a), width(a, b), width(b, n))
                    if best is None or m < best[0]: best = (m, a, b)
            cuts = [(0, best[1]), (best[1], best[2]), (best[2], n)]
    out = []
    for a, b in cuts:
        x = (W - width(a, b)) / 2
        for j in range(a, b):
            words[j]["x"], words[j]["wl"] = x, wl[j]
            x += wl[j] + space
        out.append(words[a:b])
    return out


def text_mask(txt, fnt, size):
    key = (txt, id(fnt), size)
    m = C["cache"].get(key)
    if m is None:
        im = Image.new("L", size, 0)
        ImageDraw.Draw(im).text((0, 0), txt, font=fnt, fill=255)
        m = np.asarray(im, np.float32) / 255
        if len(C["cache"]) < 4000:
            C["cache"][key] = m
    return m


def over(dst, rgb, m, a):
    k = np.clip(m * a, 0, 1)[..., None]
    dst[..., :3] = rgb / 255 * k + dst[..., :3] * (1 - k)
    dst[..., 3:] = k + dst[..., 3:] * (1 - k)


def paste(shape, mask, x, y):
    m = np.zeros(shape, np.float32)
    h, w = mask.shape; x, y = int(round(x)), int(round(y))
    x0, y0 = max(0, x), max(0, y); x1, y1 = min(shape[1], x + w), min(shape[0], y + h)
    if x1 > x0 and y1 > y0:
        m[y0:y1, x0:x1] = mask[y0 - y:y1 - y, x0 - x:x1 - x]
    return m


def _hud_static():
    s, W = C["s"], C["W"]
    HY0, HY1 = C["HY"]; shp = (HY1 - HY0, W); mx = C["mx"]
    F = C["F"]; h = {}
    cy = 85 * s
    dot = np.zeros(shp, np.float32)
    if C["hud_left"] or C["hud_right"]:
        cv2.circle(dot, (int(mx + 30 * s), int(cy)), max(2, int(15 * s)), 1.0, -1, cv2.LINE_AA)
    h["dot"] = dot
    h["dot_glow"] = cv2.GaussianBlur(dot, (0, 0), max(1, 9 * s)) * 2.2
    h["texts"] = []
    if C["hud_left"]:
        lt = C["hud_left"]; f = F["hud"] if not _nonlatin(lt) else _font(FALLBACKS[0], 58 * s, "")
        lm = text_mask(lt, f, (int(f.getlength(lt)) + 6, int(110 * s)))
        h["texts"].append((paste(shp, lm, mx + 64 * s, 50 * s), C["text"]))
    ring = np.zeros(shp, np.float32); fill = np.zeros(shp, np.float32)
    if C["hud_right"]:
        rt = C["hud_right"]; f = F["hudm"]
        rw = int(f.getlength(rt)) + 6
        rm = text_mask(rt, f, (rw, int(110 * s)))
        rx1 = int(W - mx); rx0 = int(rx1 - rw - 44 * s)
        cv2.rectangle(ring, (rx0, int(44 * s)), (rx1, int(126 * s)), 1.0, max(1, int(round(3 * s))), cv2.LINE_AA)
        cv2.rectangle(fill, (rx0, int(44 * s)), (rx1, int(126 * s)), 1.0, -1, cv2.LINE_AA)
        h["texts"].append((paste(shp, rm, rx0 + 22 * s, 52 * s), C["accent"]))
    h["ring"], h["fill"] = ring, fill
    h["shadows"] = [cv2.GaussianBlur(m, (0, 0), max(1, 8 * s)) for m, _ in h["texts"]]
    C["hud"] = h


def _render_hud(t):
    h = C["hud"]
    HY0, HY1 = C["HY"]
    hud = np.zeros((HY1 - HY0, C["W"], 4), np.float32)
    fade = ease_out(t / 0.5)
    pulse = 0.55 + 0.45 * (0.5 + 0.5 * np.cos(2 * np.pi * t / 1.2))
    A = C["accent"]
    over(hud, A, h["dot_glow"], 0.5 * pulse * fade)
    over(hud, A, h["dot"], fade)
    over(hud, np.array([8, 12, 10], np.float32), h["fill"], 0.38 * fade)
    over(hud, A, h["ring"], 0.75 * fade)
    for (m, c), sh in zip(h["texts"], h["shadows"]):
        over(hud, np.zeros(3, np.float32), sh, 0.5 * fade)
        over(hud, c, m, fade)
    return hud


def _render_caps(t):
    s, W = C["s"], C["W"]
    RY0, RY1 = C["RY"]; shp = (RY1 - RY0, W)
    reg = np.zeros(shp + (4,), np.float32)
    active = [c for c in C["CH"] if c["s"] - 0.05 <= t <= c["show_end"]]
    if not active:
        return None
    ACC, HL = C["accent"], C["highlight"]
    shadow = np.zeros(shp, np.float32)
    layers = []
    ch = active[-1]
    out_a = 1 - ease_out((t - (ch["show_end"] - 0.2)) / 0.2) if t > ch["show_end"] - 0.2 else 1.0
    for name, words in ch["tiers"].items():
        T = C["T"][name]; FS = T["scr"]
        last_rev = None
        for wd in words:
            dt = t - wd["s"]
            if dt < 0: continue
            last_rev = wd
            F = wd["f"]
            SCR = 0.0 if T["glow"] else 0.16
            yoff = (1 - ease_out(dt / 0.22)) * (22 if T["glow"] else 12) * s
            hgt = int(F.size * 1.45)
            if dt < SCR:
                seed = zlib.crc32(f"{wd['w']}|{name}|{int(dt * C['fps'])}|{wd['s']:.3f}".encode())
                rnd = np.random.RandomState(seed)
                n = max(2, len(wd["w"]))
                sc = "".join(GLYPHS[j] for j in rnd.randint(0, len(GLYPHS), n))
                sw = FS.getlength(sc)
                m = text_mask(sc, FS, (int(sw) + 8, hgt))
                pm = paste(shp, m, wd["x"] + wd["wl"] / 2 - sw / 2, wd["y"] - RY0 + yoff)
                layers.append((pm, ACC, 0.9 * ease_out(dt / 0.08) * out_a))
                layers.append((np.clip(cv2.GaussianBlur(pm, (0, 0), 12 * s) * 2.5, 0, 1), ACC, 0.3 * out_a))
            else:
                m = text_mask(wd["w"], F, (int(wd["wl"]) + int(12 * s) + 4, hgt))
                pm = paste(shp, m, wd["x"], wd["y"] - RY0 + yoff) * ease_out(dt / 0.14)
                if T["glow"]:
                    k = 1.0 if wd["hl"] else 1 - ease_out((dt - SCR) / 0.45)
                    flash = HL if wd["hl"] else ACC
                    colr = C["text"] * (1 - k) + flash * k
                    if k > 0.05:
                        layers.append((np.clip(cv2.GaussianBlur(pm, (0, 0), 16 * s) * 1.6, 0, 1), flash,
                                       (0.28 if wd["hl"] else 0.45 * k) * out_a))
                    layers.append((pm, colr, out_a))
                else:
                    layers.append((pm, T["base"], T["base_a"] * out_a))
                shadow = np.maximum(shadow, pm)
        if name == "src" and last_rev is not None and t < ch["e"] + 0.15 and int(t * 3) % 2 == 0:
            cur = np.zeros(shp, np.float32)
            cx = int(last_rev["x"] + last_rev["wl"] + 10 * s); cy = int(last_rev["y"] - RY0 + 14 * s)
            cv2.rectangle(cur, (cx, cy), (cx + max(2, int(26 * s)), cy + int(60 * s)), 1.0, -1, cv2.LINE_AA)
            layers.append((cur, ACC, 0.85 * out_a))
    if shadow.max() > 0.05:
        ys, xs = np.where(shadow > 0.05)
        scr = np.zeros(shp, np.float32)
        cx, cy = (xs.min() + xs.max()) // 2, (ys.min() + ys.max()) // 2
        ax, ay = (xs.max() - xs.min()) // 2 + 160 * s, (ys.max() - ys.min()) // 2 + 110 * s
        cv2.ellipse(scr, (int(cx), int(cy)), (int(ax), int(ay)), 0, 0, 360, 1.0, -1, cv2.LINE_AA)
        over(reg, np.array([6, 10, 8], np.float32), cv2.GaussianBlur(scr, (0, 0), 70 * s), 0.42 * out_a)
    over(reg, np.zeros(3, np.float32), cv2.GaussianBlur(shadow, (0, 0), 12 * s), 0.55 * out_a)
    over(reg, np.zeros(3, np.float32), cv2.GaussianBlur(shadow, (0, 0), max(0.8, 3 * s)), 0.35 * out_a)
    for m, c, a in layers:
        over(reg, c, m, a)
    return reg


def _unpremul(x):
    a = x[..., 3:]
    rgb = np.where(a > 1e-4, x[..., :3] / np.maximum(a, 1e-4), 0)
    return np.clip(np.concatenate([rgb, a], -1) * 255 + 0.5, 0, 255).astype(np.uint8)


def render(i):
    t = i / C["fps"]
    out = []
    if C["hud_left"] or C["hud_right"]:
        out.append((0, C["HY"][0], _unpremul(_render_hud(t))))
    reg = _render_caps(t)
    if reg is not None:
        out.append((0, C["RY"][0], _unpremul(reg)))
    return out
