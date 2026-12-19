"""Style presets (scripts/styles.json) + CLI overrides -> one resolved style dict for both renderers."""
import json, os

STYLES_JSON = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "styles.json")
DEFAULT = "neon-green"


def load():
    with open(STYLES_JSON) as f:
        d = json.load(f)
    return {k: v for k, v in d.items() if not k.startswith("_")}


def hex2rgb(h):
    h = h.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    if len(h) != 6:
        raise SystemExit(f"bad colour '{h}' (use RRGGBB)")
    return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


def _mix(a, b, t):
    return [round(x * (1 - t) + y * t) for x, y in zip(a, b)]


def derive_lip(core):
    """Full lip palette from a single core colour."""
    return dict(core=list(core), glow=list(core), hot=_mix(core, [255] * 3, 0.88),
                dark=_mix(core, [0] * 3, 0.9), pulse=_mix(core, [255] * 3, 0.55),
                pulse_hot=_mix(core, [255] * 3, 0.92), spark=_mix(core, [255] * 3, 0.97))


def resolve(name=DEFAULT, color=None, glow=None, thickness=1.0, pulse=True, markers=True,
            drawon=True, inner=True, caption_font=None, pattern=None):
    presets = load()
    if name not in presets:
        raise SystemExit(f"unknown style '{name}'. Available: {', '.join(presets)}")
    p = dict(presets[name])
    st = derive_lip(p.get("core", [118, 255, 96]))
    st.update({k: p[k] for k in ("core", "glow", "hot", "dark", "pulse", "pulse_hot", "spark") if k in p})
    st["gradient"] = p.get("gradient")
    st["accent"] = p.get("accent", st["core"])
    st["highlight"] = p.get("highlight", st["accent"])
    st["text"] = p.get("text", [255, 255, 255])
    st["glow_mult"] = float(p.get("glow_mult", 1.0))
    st["dark_alpha"] = float(p.get("dark_alpha", 0.42))
    st["pattern"] = p.get("pattern", "none")
    st["pattern_color"] = p.get("pattern_color", _mix(st["core"], [255] * 3, 0.5))
    st["marker_shape"] = p.get("marker_shape", "ring")
    st["line_scale"] = float(p.get("line_scale", 1.0))
    pulse = pulse and bool(p.get("pulse_on", True))
    if pattern:  # --pattern overrides the preset
        st["pattern"] = pattern
        if pattern == "hex":
            st["marker_shape"] = "hex"
    if color:  # main accent override wins over the preset (and disables gradient)
        c = hex2rgb(color)
        st.update(derive_lip(c)); st["gradient"] = None
        st["accent"] = st["highlight"] = c
        st["pattern_color"] = _mix(c, [255] * 3, 0.5)
    if glow is not None:
        st["glow_mult"] = max(0.0, float(glow))
    st.update(name=name, thickness=float(thickness), pulse_on=pulse, markers=markers, drawon=drawon,
              inner=inner, caption_font=caption_font)
    return st


def list_styles():
    for k, v in load().items():
        print(f"  {k:14s} {v.get('desc', '')}")
