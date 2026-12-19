"""Preview: overlays composited on the (tone-mapped) source at ~1080 short side, H.264 + source audio.
Overlay frame k is laid on source frame k (index-based, like an editor timeline)."""
import subprocess
from . import media


def make(src, meta, overlays, lut_dir, out_path, short=1080):
    W, H, fps, N = meta["W"], meta["H"], meta["fps"], meta["n"]
    k = min(1.0, short / min(W, H))
    pw, ph = int(round(W * k / 2)) * 2, int(round(H * k / 2)) * 2
    cmd = ["ffmpeg", "-v", "error", "-y", "-i", src]
    for o in overlays:
        cmd += ["-i", o]
    fc = [f"[0:v:0]setpts=N/({fps}*TB)," + media.sdr_chain(meta, lut_dir, pw, ph, "gbrp") + "[b0]"]
    last = "b0"
    for j, _ in enumerate(overlays, 1):
        fc.append(f"[{j}:v]setpts=N/({fps}*TB),scale={pw}:{ph}:flags=bicubic,format=gbrap[o{j}]")
        fc.append(f"[{last}][o{j}]overlay=format=gbrp:eof_action=pass[b{j}]")
        last = f"b{j}"
    fc.append(f"[{last}]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]")
    cmd += ["-filter_complex", ";".join(fc), "-map", "[v]", "-map", "0:a:0?", "-r", str(fps),
            "-frames:v", str(N), "-c:v", "libx264", "-preset", "veryfast", "-crf", "19",
            "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
            "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out_path]
    subprocess.check_call(cmd)
    return out_path
