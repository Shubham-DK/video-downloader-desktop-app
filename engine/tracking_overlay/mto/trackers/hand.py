"""MediaPipe Hands: 21 landmarks of one hand (0 wrist, 4 thumb tip, 8 index tip, 12 middle tip...)."""
from . import run_hands, fill_gaps

KEY_OPTS = ["hand", "mirrored", "no_refine"]
DEFAULT_RENDERERS = ["trail"]


def track(src, meta, lut_dir, opts):
    pts, ok = run_hands(src, meta, lut_dir, opts)
    raw = int(ok.sum())
    pts, ok = fill_gaps(pts, ok, max(1, int(round(0.12 * float(meta["fps"])))))
    print(f"        hand found in {raw}/{meta['n']} frames ({int(ok.sum())} after gap fill)", flush=True)
    return dict(pts=pts, ok=ok)
