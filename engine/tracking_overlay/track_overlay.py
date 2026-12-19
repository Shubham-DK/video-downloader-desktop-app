#!/usr/bin/env python3
"""mediapipe-tracking-overlay: MediaPipe/OpenCV tracking -> transparent overlay videos (ProRes 4444 alpha)
at the source's exact displayed resolution, fps and frame count.  Run with the skill venv:
    <skill>/.venv/bin/python -I <skill>/scripts/track_overlay.py --mode lips|hand|pen --input VIDEO ...
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

os.environ.setdefault("GLOG_minloglevel", "2"); os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
import argparse, json, shutil, subprocess, time

MODE_DEFAULTS = {  # renderers, landmark(s), hud label
    "lips": (["lip_outline"], [0], "Reconstructed from lip movement"),
    "hand": (["trail"], [8], "Reconstructed from hand movement"),
    "pen": (["trail"], [0], "Reconstructed from pen movement"),
}
OUT_NAMES = {"lip_outline": "lip_outline_overlay", "trail": "trail_overlay", "skeleton": "skeleton_overlay",
             "panel": "trajectory_panel_overlay", "captions": "captions_overlay"}


def build_parser():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", "-i", help="source video")
    ap.add_argument("--mode", default="lips", choices=list(MODE_DEFAULTS))
    ap.add_argument("--out", help="output dir (default <video_dir>/<stem>_<mode>_overlay/)")
    ap.add_argument("--render", default=None,
                    help="comma list of renderers: lip_outline, trail, skeleton, panel (captions is added by --captions)")
    ap.add_argument("--workers", type=int, default=max(1, min(10, (os.cpu_count() or 4) - 2)))
    ap.add_argument("--webm", action="store_true", help="also write VP9 alpha .webm files")
    ap.add_argument("--preview", action="store_true", help="write preview.mp4 (all overlays on source, ~1080p SDR)")
    ap.add_argument("--only", default=None, help="comma list: (re)render only these renderers, e.g. captions")
    ap.add_argument("--retrack", action="store_true", help="ignore the tracking cache")
    t = ap.add_argument_group("tracking (hand / pen)")
    t.add_argument("--landmark", default=None,
                   help="hand landmark index(es) to trail, averaged: 8 index tip (default), 4 thumb tip, '4,8' midpoint")
    t.add_argument("--hand", default="any", choices=["any", "left", "right"], help="which hand (person's own)")
    t.add_argument("--mirrored", action="store_true", help="footage is mirrored (selfie cam) - fixes left/right")
    t.add_argument("--no-refine", action="store_true", help="skip the full-res crop refinement pass for hands")
    t.add_argument("--pen-pick", default=None, help="X,Y,T: sample the pen/cap colour at X,Y (px or 0-1) at T seconds")
    t.add_argument("--pen-hsv", default=None, help="HLO,HHI[,SMIN,VMIN] OpenCV HSV range of the pen colour")
    t.add_argument("--pen-roi", default=None, help="x0,y0,x1,y1 (0-1 fractions) search area for colour tracking")
    t.add_argument("--point", default=None, help="X,Y start point for CSRT pen tracking (px or 0-1)")
    t.add_argument("--point-frame", type=int, default=0)
    t.add_argument("--pen-reach", type=float, default=None, help="hand-anchored pen tip offset (default 0.35)")
    t.add_argument("--trail-sec", type=float, default=1.5, help="trail length in seconds (0 = ink: keep whole path)")
    t.add_argument("--smooth", type=float, default=None, help="temporal smoothing sigma in frames")
    t.add_argument("--unmirror", default="none", choices=["none", "h", "v", "hv"],
                   help="flip the trajectory panel drawing (selfie = h, writer facing camera = v)")
    t.add_argument("--panel-pos", default="tr", choices=["tl", "tr", "bl", "br", "center"])
    t.add_argument("--panel-label", default=None)
    t.add_argument("--panel-range", default=None, help="S,E seconds: only this window is drawn/fitted in the panel")
    c = ap.add_argument_group("captions")
    c.add_argument("--captions", default="none",
                   help="none | auto (transcribe speech, or reuse <out>/captions.json) | path/to/captions.json")
    c.add_argument("--lang", default=None, help="spoken language code for auto, e.g. hi, es, en (recommended)")
    c.add_argument("--retranscribe", action="store_true")
    c.add_argument("--model", default="large-v3", help="faster-whisper model")
    c.add_argument("--vad", action="store_true", help="Whisper VAD filter")
    c.add_argument("--hud-left", default=None, help="HUD label ('' hides)")
    c.add_argument("--hud-right", default=None, help="HUD chip text, e.g. 'HI → EN'")
    g = ap.add_argument_group("style")
    g.add_argument("--style", default="neon-green", help="preset from scripts/styles.json (see --list-styles)")
    g.add_argument("--list-styles", action="store_true")
    g.add_argument("--style-sheet", action="store_true", help="write <out>/style_sheet.png (every preset) and exit")
    g.add_argument("--sheet-frame", type=int, default=None)
    g.add_argument("--color", default=None, help="main accent HEX, overrides the preset")
    g.add_argument("--glow", type=float, default=None, help="glow strength 0..2 (0 = off)")
    g.add_argument("--thickness", type=float, default=1.0)
    g.add_argument("--pattern", default=None, choices=["none", "hex"], help="lip fill pattern (hex lattice)")
    g.add_argument("--no-pulse", action="store_true"); g.add_argument("--no-markers", action="store_true")
    g.add_argument("--no-drawon", action="store_true")
    g.add_argument("--no-inner", action="store_true", help="lips: outer contour only")
    g.add_argument("--caption-font", default=None, help="TTF/OTF for the big caption line")
    return ap


def style_from(args, name=None):
    from mto import style
    return style.resolve(name or args.style, color=args.color, glow=args.glow, thickness=args.thickness,
                         pulse=not args.no_pulse, markers=not args.no_markers, drawon=not args.no_drawon,
                         inner=not args.no_inner, caption_font=args.caption_font, pattern=args.pattern)


def log(msg):
    print(msg, flush=True)


def main():
    args = build_parser().parse_args()
    from mto import style as style_mod
    if args.list_styles:
        style_mod.list_styles(); return
    if not args.input:
        build_parser().error("--input is required")
    from mto import media, asr, parallel, sheet, trackers
    from mto.renderers import RENDERERS

    src = os.path.abspath(os.path.expanduser(args.input))
    if not os.path.exists(src):
        sys.exit(f"not found: {src}")
    stem = os.path.splitext(os.path.basename(src))[0]
    out = os.path.abspath(os.path.expanduser(args.out or os.path.join(os.path.dirname(src), f"{stem}_{args.mode}_overlay")))
    cache = os.path.join(out, ".cache"); os.makedirs(cache, exist_ok=True)
    st0 = style_from(args)
    d_rend, d_lm, d_hud = MODE_DEFAULTS[args.mode]
    rends = [r.strip() for r in args.render.split(",")] if args.render else list(d_rend)
    for r in rends:
        if r not in RENDERERS or r == "captions":
            sys.exit(f"unknown renderer '{r}' (choose from {', '.join(k for k in RENDERERS if k != 'captions')})")
    landmark = [int(x) for x in args.landmark.split(",")] if args.landmark else d_lm

    meta = media.probe(src)
    media.verify_display_size(src, meta)
    W, H, fps, N = meta["W"], meta["H"], meta["fps"], meta["n"]
    log(f"source  {W}x{H}  {float(fps):.3f} fps ({fps})  {N} frames  {meta['duration']:.2f}s  "
        f"rot={meta['rotation']}  transfer={meta['transfer'] or 'sdr'}")
    if media.is_hdr(meta):
        log("        HDR source: overlays are Rec.709 graphics - set the clip to Rec.709 (SDR) in the editor.")

    # ---- tracking (cached per mode + options)
    npz = os.path.join(out, f"track_{args.mode}.npz")
    opts = dict(hand=args.hand, mirrored=args.mirrored, no_refine=args.no_refine, pen_pick=args.pen_pick,
                pen_hsv=args.pen_hsv, pen_roi=args.pen_roi, point=args.point, point_frame=args.point_frame,
                pen_reach=args.pen_reach)
    t0 = time.time()
    log(f"tracking ({args.mode})...")
    d, hit = trackers.load_or_track(args.mode, src, meta, npz, cache, opts, force=args.retrack)
    log(f"        {'cache hit' if hit else f'done in {time.time()-t0:.0f}s'}: tracked {int(d['ok'].sum())}/{N} frames -> {npz}")
    chk = sheet.track_check(src, meta, npz, cache, out, args.mode, landmark)
    log(f"        check image: {chk}")

    # ---- captions
    cfg = None
    cj = os.path.join(out, "captions.json")
    if args.captions != "none":
        if args.captions == "auto":
            if os.path.exists(cj) and not args.retranscribe:
                log(f"reusing {cj} (edit it, or pass --retranscribe)")
                cfg = json.load(open(cj))
            else:
                if not meta["has_audio"]:
                    sys.exit("no audio: write captions.json by hand and pass --captions <path>")
                wav = os.path.join(cache, "audio16k.wav")
                subprocess.check_call(["ffmpeg", "-v", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "16000", wav])
                if not args.lang:
                    log("        WARNING: no --lang; Whisper will guess (it confuses e.g. Hindi/Urdu)")
                log("transcribing (faster-whisper, CPU)...")
                cfg = asr.transcribe(wav, out, lang=args.lang, model_name=args.model, vad=args.vad,
                                     hud_left=args.hud_left if args.hud_left is not None else d_hud,
                                     hud_right=args.hud_right)
                json.dump(cfg, open(cj, "w"), ensure_ascii=False, indent=1)
                log(f"        draft: {cj}  <-- REVIEW/EDIT, then re-run with --captions {cj} --only captions")
        else:
            p = os.path.abspath(os.path.expanduser(args.captions))
            cfg = json.load(open(p))
            if p != cj:
                shutil.copyfile(p, cj)
        cfg.setdefault("hud_left", d_hud); cfg.setdefault("hud_right", "")
        if args.hud_left is not None: cfg["hud_left"] = args.hud_left
        if args.hud_right is not None: cfg["hud_right"] = args.hud_right
        asr.write_srt(cfg, os.path.join(out, "captions.srt"), "en")
        asr.write_srt(cfg, os.path.join(out, "captions_src.srt"), "src")
        rends.append("captions")

    ctx = dict(npz=npz, fps=float(fps), N=N, W=W, H=H, mode=args.mode, landmark=landmark, trail_sec=args.trail_sec,
               smooth=args.smooth, unmirror=args.unmirror, panel_pos=args.panel_pos, panel_range=args.panel_range,
               panel_label=args.panel_label or ("HANDWRITING" if args.mode == "pen" else "TRAJECTORY"), cfg=cfg)

    if args.style_sheet:
        path, fi = sheet.make(src, meta, ctx, rends, cache, out, lambda n: style_from(args, n), args.sheet_frame)
        log(f"style sheet (frame {fi}): {path}")
        return

    # ---- render + encode, one transparent file per renderer
    only = set(x.strip() for x in args.only.split(",")) if args.only else None
    outputs = []
    for r in rends:
        if only and r not in only:
            continue
        mov = os.path.join(out, OUT_NAMES.get(r, r + "_overlay") + ".mov")
        webm = mov[:-4] + ".webm" if args.webm else None
        log(f"rendering {r}  style={st0['name']}  workers={args.workers}")
        media.encode(parallel.frames(RENDERERS[r], dict(ctx, style=st0), N, W, H, args.workers),
                     W, H, fps, mov, webm, n=N, label=r)
        outputs += [mov] + ([webm] if webm else [])

    bad = False
    for o in outputs:
        n, w, h = media.count_frames(o)
        good = (n, w, h) == (N, W, H)
        bad |= not good
        log(f"  {'OK ' if good else 'BAD'} {os.path.basename(o):34s} {w}x{h} {n} frames")
    if bad:
        sys.exit("frame count / size mismatch")
    if args.preview:
        from mto import preview
        movs = [os.path.join(out, OUT_NAMES.get(r, r + "_overlay") + ".mov") for r in rends]
        p = preview.make(src, meta, [m for m in movs if os.path.exists(m)], cache, os.path.join(out, "preview.mp4"))
        log(f"  preview {p}")
    log(f"done -> {out}")


if __name__ == "__main__":
    main()
