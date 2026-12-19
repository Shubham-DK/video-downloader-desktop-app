"""MediaPipe FaceMesh (refine_landmarks) -> 478 face landmarks; the lip renderer uses the lip loops."""
import numpy as np
from . import decode_small

KEY_OPTS = []
DEFAULT_RENDERERS = ["lip_outline"]


def track(src, meta, lut_dir, opts):
    import mediapipe as mp
    N = meta["n"]
    fm = mp.solutions.face_mesh.FaceMesh(static_image_mode=False, max_num_faces=1, refine_landmarks=True,
                                         min_detection_confidence=0.5, min_tracking_confidence=0.5)
    pts = np.full((N, 478, 2), np.nan, np.float32); ok = np.zeros(N, bool)
    for k, img, (sx, sy) in decode_small(src, meta, lut_dir):
        res = fm.process(img)
        if res.multi_face_landmarks:
            h, w = img.shape[:2]
            pts[k] = [(p.x * w * sx, p.y * h * sy) for p in res.multi_face_landmarks[0].landmark]
            ok[k] = True
    fm.close()
    print(f"        face found in {int(ok.sum())}/{N} frames", flush=True)
    return dict(pts=pts, ok=ok)
