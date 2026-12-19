"""ffprobe / ffmpeg helpers: probing (rotation aware), HDR->SDR LUT, decoding, encoding."""
import json, os, subprocess
from fractions import Fraction
import numpy as np


def _run_json(cmd):
    return json.loads(subprocess.check_output(cmd))


def probe(path):
    """Return dict(W, H, fps (Fraction), n, transfer, has_audio, rotation, duration).
    W/H are the DISPLAYED size (rotation metadata applied, as ffmpeg autorotates on decode)."""
    info = _run_json(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", path])
    vs = [s for s in info["streams"] if s.get("codec_type") == "video"
          and not s.get("disposition", {}).get("attached_pic")]
    if not vs:
        raise SystemExit(f"no video stream in {path}")
    v = vs[0]
    W, H = int(v["width"]), int(v["height"])
    rot = 0
    for sd in v.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = int(round(float(sd["rotation"])))
    if not rot and "rotate" in v.get("tags", {}):
        rot = int(v["tags"]["rotate"])
    if abs(rot) % 180 == 90:
        W, H = H, W

    def frac(s):
        try:
            n, d = s.split("/"); f = Fraction(int(n), int(d)) if int(d) else Fraction(0)
        except Exception:
            f = Fraction(0)
        return f
    r, a = frac(v.get("r_frame_rate", "0/1")), frac(v.get("avg_frame_rate", "0/1"))
    fps = r if r and (not a or abs(float(a) - float(r)) / float(r) < 0.005) else (a or r)
    fps = fps.limit_denominator(1001)
    n = int(v["nb_frames"]) if str(v.get("nb_frames", "")).isdigit() else 0
    if n <= 0:  # mkv/webm etc: count packets
        c = _run_json(["ffprobe", "-v", "error", "-select_streams", f"{v['index']}", "-count_packets",
                       "-show_entries", "stream=nb_read_packets", "-of", "json", path])
        n = int(c["streams"][0]["nb_read_packets"])
    dur = float(v.get("duration") or info.get("format", {}).get("duration") or n / float(fps))
    return dict(W=W, H=H, fps=fps, n=n, transfer=v.get("color_transfer", ""),
                matrix=v.get("color_space", ""), rotation=rot, duration=dur,
                has_audio=any(s.get("codec_type") == "audio" for s in info["streams"]),
                vindex=int(v["index"]))


def verify_display_size(path, meta):
    """Decode the first frame unscaled (autorotated) and check it is W x H (guards rotation handling)."""
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", path, "-map", f"0:{meta['vindex']}",
                                   "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"])
    if len(raw) != meta["W"] * meta["H"]:
        raise SystemExit(f"decoded frame is {len(raw)} px, expected {meta['W']}x{meta['H']} "
                         f"(rotation={meta['rotation']}) - rotation metadata not handled")


def count_frames(path):
    c = _run_json(["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets",
                   "-show_entries", "stream=nb_read_packets,width,height", "-of", "json", path])
    s = c["streams"][0]
    return int(s["nb_read_packets"]), int(s["width"]), int(s["height"])


# ---------------------------------------------------------------- HDR -> SDR
def is_hdr(meta):
    return meta["transfer"] in ("arib-std-b67", "smpte2084")


def write_tonemap_lut(transfer, path, size=33):
    """3D LUT: BT.2020 HLG/PQ R'G'B' -> BT.709 SDR R'G'B' (preview/tracking only, not a grade)."""
    g = np.linspace(0, 1, size)
    b_, g_, r_ = np.meshgrid(g, g, g, indexing="ij")        # R fastest in .cube
    E = np.stack([r_, g_, b_], -1).reshape(-1, 3)
    if transfer == "arib-std-b67":
        a, b, c = 0.17883277, 0.28466892, 0.55991073
        lin = np.where(E <= 0.5, E * E / 3, (np.exp((E - c) / a) + b) / 12)
        Ys = lin @ np.array([0.2627, 0.6780, 0.0593])
        nits = 1000 * np.maximum(Ys, 1e-6)[:, None] ** 0.2 * lin
    else:  # PQ
        m1, m2, c1, c2, c3 = 0.1593017578125, 78.84375, 0.8359375, 18.8515625, 18.6875
        p = np.power(E, 1 / m2)
        nits = 10000 * np.power(np.maximum(p - c1, 0) / (c2 - c3 * p), 1 / m1)
    x = nits / 203.0
    M = np.array([[1.6605, -0.5876, -0.0728], [-0.1246, 1.1329, -0.0083], [-0.0182, -0.1006, 1.1187]])
    x = np.clip(x @ M.T, 0, None)
    m = x.max(1, keepdims=True); k = 0.75
    mt = np.where(m > k, k + (1 - k) * (1 - np.exp(-(m - k) / (1 - k))), m)
    x = x * np.where(m > 1e-6, mt / np.maximum(m, 1e-6), 1)
    out = np.where(x < 0.018, 4.5 * x, 1.099 * np.power(x, 0.45) - 0.099)
    with open(path, "w") as f:
        f.write(f"LUT_3D_SIZE {size}\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n")
        for row in np.clip(out, 0, 1):
            f.write(f"{row[0]:.6f} {row[1]:.6f} {row[2]:.6f}\n")
    return path


def sdr_chain(meta, lut_dir, w, h, out_fmt):
    """ffmpeg -vf chain that scales to w x h and (if HDR) tone-maps to BT.709."""
    if is_hdr(meta):
        lut = os.path.join(lut_dir, f"tonemap_{meta['transfer']}.cube")
        if not os.path.exists(lut):
            write_tonemap_lut(meta["transfer"], lut)
        lut_esc = lut.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")
        return (f"scale={w}:{h}:in_color_matrix=bt2020:in_range=tv:flags=bicubic,format=rgb48le,"
                f"lut3d=file='{lut_esc}',format={out_fmt}")
    cm = "bt709" if meta["matrix"] in ("bt709", "") else "auto"
    return f"scale={w}:{h}:in_color_matrix={cm}:flags=bicubic,format={out_fmt}"


def decode_frames(path, meta, lut_dir, w, h, fmt="rgb24"):
    """Yield every frame (passthrough, autorotated) as uint8 HxWxC arrays."""
    ch = 3 if fmt == "rgb24" else 4
    vf = sdr_chain(meta, lut_dir, w, h, fmt)
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", path, "-map", f"0:{meta['vindex']}",
                          "-vf", vf, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", fmt, "-"],
                         stdout=subprocess.PIPE)
    sz = w * h * ch
    try:
        while True:
            buf = p.stdout.read(sz)
            if len(buf) < sz:
                break
            yield np.frombuffer(buf, np.uint8).reshape(h, w, ch)
    finally:
        p.stdout.close(); p.wait()


def grab_frame(path, meta, lut_dir, idx, w=None, h=None):
    """Single SDR RGB frame by index (exact, via select)."""
    w, h = w or meta["W"], h or meta["H"]
    vf = f"select=eq(n\\,{idx})," + sdr_chain(meta, lut_dir, w, h, "rgb24")
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", path, "-map", f"0:{meta['vindex']}",
                                   "-vf", vf, "-fps_mode", "passthrough", "-frames:v", "1",
                                   "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3)


# ---------------------------------------------------------------- encoding
def encoder_cmd(W, H, fps, mov, webm=None):
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{W}x{H}",
           "-r", str(fps), "-i", "-",
           "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p12le", "-alpha_bits", "16",
           "-vendor", "apl0", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
           mov]
    if webm:
        cmd += ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "24", "-row-mt", "1",
                "-auto-alt-ref", "0", "-deadline", "good", "-cpu-used", "4", webm]
    return cmd


def encode(frames_iter, W, H, fps, mov, webm=None, n=None, label=""):
    """frames_iter yields (H,W,4) uint8 straight-alpha RGBA arrays."""
    import sys, time
    p = subprocess.Popen(encoder_cmd(W, H, fps, mov, webm), stdin=subprocess.PIPE)
    t0 = time.time(); k = 0
    for fr in frames_iter:
        p.stdin.write(memoryview(np.ascontiguousarray(fr)))
        k += 1
        if n and (k % 60 == 0 or k == n):
            el = time.time() - t0
            sys.stderr.write(f"\r  {label} {k}/{n}  {k/el:.1f} fps  eta {(n-k)/max(k/el,1e-6):.0f}s   ")
            sys.stderr.flush()
    p.stdin.close()
    if p.wait() != 0:
        raise SystemExit(f"ffmpeg encode failed for {mov}")
    sys.stderr.write("\n")
    return k
