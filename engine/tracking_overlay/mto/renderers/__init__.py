"""Renderer plugins. Each module exposes init(ctx) and render(i) -> (x0, y0, RGBA patch) | [patches] | None.
ctx keys: npz, style, fps, N, W, H, mode, landmark, trail_sec, smooth, unmirror, panel_pos, panel_label, cfg.
Add a renderer: drop a module here and register it below; it gets its own <name>_overlay.mov."""
RENDERERS = {
    "lip_outline": "mto.renderers.lip_outline",   # mode lips
    "trail": "mto.renderers.trail",               # hand / pen: fading trajectory + head marker
    "skeleton": "mto.renderers.skeleton",         # hand: 21-point skeleton
    "panel": "mto.renderers.panel",               # hand / pen: re-oriented whole-path card (handwriting)
    "captions": "mto.renderers.captions",         # any mode, needs --captions
}
