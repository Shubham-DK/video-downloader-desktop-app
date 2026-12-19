#!/usr/bin/env python3
"""Creator Toolkit helpers around the vendored tracking engine (engine/tracking_overlay).

This file belongs to the app, not to the engine, so scripts/sync-tracking-engine.sh never touches it.

  run      the engine's own track_overlay.py, plus machine-readable progress on stdout:
             PROGRESS {"stage": "track"|"render"|"encode"|"transcribe"|"plan", "done": n, "total": N,
                       "fps": f, "eta": seconds, ...}
             ERROR {"message": "...", "code": "..."}
           The engine itself only prints a \r counter every 60 frames, so the frame loops are wrapped at
           runtime instead of patching the vendored copy (a re-sync would undo that).
  still    one composited frame with ONE style (the "Preview style" button). Tracking is cached in the
           tracker's output folder exactly as the real render caches it, so the render reuses it.
  preview  every overlay laid on the (tone-mapped) source as an H.264 preview.mp4.

Run with the app's private venv:  python -I ct_helpers.py <command> ...
"""
import argparse
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.join(HERE, "tracking_overlay")


def _engine(path):
    path = os.path.abspath(path or ENGINE)
    if path not in sys.path:
        sys.path.insert(0, path)
    os.environ.setdefault("GLOG_minloglevel", "2")
    os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")


class Progress:
    """Throttled PROGRESS lines (at most ~4/s per stage, always the final one)."""

    def __init__(self):
        self.state = {}
        self.passes = 0
        self.verified = 0
        self.outputs = 0

    def emit(self, stage, done, total, **extra):
        now = time.time()
        key = (stage, extra.get("renderer"), extra.get("pass"))
        st = self.state.setdefault(key, {"t0": now, "last": 0.0})
        if done < total and now - st["last"] < 0.25:
            return
        st["last"] = now
        el = now - st["t0"]
        rate = done / el if el > 0 and done > 0 else 0.0
        eta = (total - done) / rate if rate > 0 else None
        msg = dict(stage=stage, done=int(done), total=int(total), fps=round(rate, 1),
                   eta=None if eta is None else round(eta, 1), **extra)
        sys.stdout.write("PROGRESS " + json.dumps(msg) + "\n")
        sys.stdout.flush()


P = Progress()


def install_progress():
    """Wrap the engine's frame loops. Must run before a tracker module is imported, because they bind
    decode_small with `from . import decode_small`."""
    from mto import media, trackers, asr

    orig_decode = trackers.decode_small

    def decode_small(src, meta, lut_dir, *args, **kw):
        P.passes += 1
        p, n = P.passes, int(meta["n"])
        k = 0
        for item in orig_decode(src, meta, lut_dir, *args, **kw):
            yield item
            k = item[0] + 1
            P.emit("track", k, n, **{"pass": p})
        P.emit("track", n, n, **{"pass": p})

    trackers.decode_small = decode_small

    orig_encode = media.encode

    def encode(frames_iter, W, H, fps, mov, webm=None, n=None, label=""):
        def counted():
            k = 0
            for fr in frames_iter:
                yield fr
                k += 1
                if n:
                    P.emit("render", k, n, renderer=label)
        r = orig_encode(counted(), W, H, fps, mov, webm, n=n, label=label)
        P.emit("render", n or r, n or r, renderer=label)
        return r

    media.encode = encode

    orig_count = media.count_frames

    def count_frames(path):
        r = orig_count(path)
        P.verified += 1
        P.emit("encode", P.verified, max(P.verified, P.outputs), file=os.path.basename(path))
        return r

    media.count_frames = count_frames

    orig_transcribe = asr.transcribe

    def transcribe(*a, **kw):
        P.emit("transcribe", 0, 1)
        r = orig_transcribe(*a, **kw)
        P.emit("transcribe", 1, 1)
        return r

    asr.transcribe = transcribe


def _fail(message, code="engine"):
    sys.stdout.write("ERROR " + json.dumps({"message": str(message), "code": code}) + "\n")
    sys.stdout.flush()
    sys.exit(1)


def cmd_run(a, engine_argv):
    _engine(a.engine)
    import track_overlay as TO
    install_progress()
    args = TO.build_parser().parse_args(engine_argv)
    rends = [r.strip() for r in args.render.split(",")] if args.render else list(TO.MODE_DEFAULTS[args.mode][0])
    if args.captions != "none":
        rends.append("captions")
    P.outputs = len(rends) * (2 if args.webm else 1)
    # How many full decode passes tracking will make, so the app can show one bar for all of them.
    passes = 1
    if args.mode in ("hand", "pen"):
        from mto import media
        meta = media.probe(os.path.abspath(os.path.expanduser(args.input)))
        uses_hands = args.mode == "hand" or not (args.pen_pick or args.pen_hsv or args.point)
        if uses_hands and not args.no_refine and max(meta["W"], meta["H"]) > 1920:
            passes = 2
    sys.stdout.write("PROGRESS " + json.dumps({"stage": "plan", "passes": passes, "renderers": rends,
                                               "outputs": P.outputs}) + "\n")
    sys.stdout.flush()
    sys.argv = ["track_overlay.py"] + engine_argv
    try:
        TO.main()
    except SystemExit as e:
        if e.code not in (None, 0):
            _fail(e.code if isinstance(e.code, str) else f"engine exited with code {e.code}",
                  "nothing-tracked" if "nothing was tracked" in str(e.code) else "engine")
        raise
    except Exception as e:  # noqa: BLE001 - reported to the app, which shows it
        _fail(f"{type(e).__name__}: {e}")


def cmd_still(a, engine_argv):
    _engine(a.engine)
    install_progress()
    import numpy as np
    import cv2
    import track_overlay as TO
    from mto import media, trackers, sheet
    from mto.renderers import RENDERERS
    import importlib

    args = TO.build_parser().parse_args(["--input", a.src, "--mode", a.mode, "--out", a.out_dir] + engine_argv)
    st = TO.style_from(args)
    meta = media.probe(a.src)
    W, H, N, fps = meta["W"], meta["H"], meta["n"], meta["fps"]
    out = os.path.abspath(a.out_dir)
    cache = os.path.join(out, ".cache")
    os.makedirs(cache, exist_ok=True)
    npz = os.path.join(out, f"track_{a.mode}.npz")
    # Must mirror track_overlay.main's opts so the cache key matches the real render.
    opts = dict(hand=args.hand, mirrored=args.mirrored, no_refine=args.no_refine, pen_pick=args.pen_pick,
                pen_hsv=args.pen_hsv, pen_roi=args.pen_roi, point=args.point, point_frame=args.point_frame,
                pen_reach=args.pen_reach)
    print(f"tracking ({a.mode})...", flush=True)
    d, hit = trackers.load_or_track(a.mode, a.src, meta, npz, cache, opts)
    print(f"        {'cache hit' if hit else 'tracked'}: {int(d['ok'].sum())}/{N} frames", flush=True)
    ok = d["ok"]
    if not ok.any():
        _fail("nothing was tracked in this video", "nothing-tracked")

    d_rend, d_lm, _ = TO.MODE_DEFAULTS[a.mode]
    rends = [r.strip() for r in args.render.split(",")] if args.render else list(d_rend)
    rends = [r for r in rends if r in RENDERERS and r != "captions"]
    landmark = [int(x) for x in args.landmark.split(",")] if args.landmark else d_lm
    ctx = dict(npz=npz, fps=float(fps), N=N, W=W, H=H, mode=a.mode, landmark=landmark, trail_sec=args.trail_sec,
               smooth=args.smooth, unmirror=args.unmirror, panel_pos=args.panel_pos,
               panel_label=args.panel_label or ("HANDWRITING" if a.mode == "pen" else "TRAJECTORY"), cfg=None)

    # The requested frame, or the nearest one where something was tracked.
    if a.frame is None:
        i = sheet.pick_frame(npz, None, float(fps), a.mode)
    else:
        good = np.where(ok)[0]
        i = int(good[np.argmin(np.abs(good - min(max(0, a.frame), N - 1)))])
    print(f"rendering still frame {i}", flush=True)
    base = media.grab_frame(a.src, meta, cache, i)
    pats = []
    for r in rends:
        mod = importlib.import_module(RENDERERS[r])
        mod.init(dict(ctx, style=st))
        pats += sheet._as_list(mod.render(i))
    img = (sheet._comp(base, pats) * 255).clip(0, 255).astype(np.uint8)
    k = min(1.0, a.max_side / max(W, H))
    if k < 1:
        img = cv2.resize(img, (int(round(W * k)), int(round(H * k))), interpolation=cv2.INTER_AREA)
    os.makedirs(os.path.dirname(os.path.abspath(a.png)), exist_ok=True)
    params = [cv2.IMWRITE_JPEG_QUALITY, 90] if a.png.lower().endswith((".jpg", ".jpeg")) else []
    cv2.imwrite(a.png, cv2.cvtColor(img, cv2.COLOR_RGB2BGR), params)
    print(json.dumps({"still": a.png, "frame": i}), flush=True)


def cmd_preview(a, _rest):
    _engine(a.engine)
    from mto import media, preview
    meta = media.probe(a.src)
    cache = os.path.join(os.path.dirname(os.path.abspath(a.out)), ".cache")
    os.makedirs(cache, exist_ok=True)
    print("rendering preview", flush=True)
    preview.make(a.src, meta, [l for l in a.layers if os.path.exists(l)], cache, a.out)
    print(json.dumps({"preview": a.out}), flush=True)


def main():
    argv = sys.argv[1:]
    rest = []
    if "--" in argv:
        k = argv.index("--")
        argv, rest = argv[:k], argv[k + 1:]
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("still")
    s.add_argument("--engine", default=ENGINE)
    s.add_argument("--src", required=True)
    s.add_argument("--mode", required=True)
    s.add_argument("--out-dir", required=True)
    s.add_argument("--png", required=True, help="output image (.png or .jpg)")
    s.add_argument("--frame", type=int, default=None)
    s.add_argument("--max-side", type=int, default=1600)
    r = sub.add_parser("run")
    r.add_argument("--engine", default=ENGINE)
    p = sub.add_parser("preview")
    p.add_argument("--engine", default=ENGINE)
    p.add_argument("--src", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("layers", nargs="+")
    a = ap.parse_args(argv)
    {"run": cmd_run, "still": cmd_still, "preview": cmd_preview}[a.cmd](a, rest)


if __name__ == "__main__":
    main()
