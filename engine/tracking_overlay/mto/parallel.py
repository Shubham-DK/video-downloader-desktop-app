"""Render frames in worker processes, assemble full RGBA frames in order."""
import importlib, multiprocessing as mp
import numpy as np

_M = None


def _init(mod, ctx):
    global _M
    _M = importlib.import_module(mod)
    _M.init(ctx)


def _render(i):
    r = _M.render(i)
    if r is None:
        return []
    return [r] if isinstance(r, tuple) else r


def frames(mod, ctx, N, W, H, workers):
    """Yield (H,W,4) uint8 frames (the same buffer, valid until the next iteration)."""
    buf = np.zeros((H, W, 4), np.uint8)
    if workers <= 1:
        _init(mod, ctx)
        it = map(_render, range(N))
        pool = None
    else:
        pool = mp.get_context("spawn").Pool(workers, initializer=_init, initargs=(mod, ctx))
        it = pool.imap(_render, range(N), chunksize=2)
    try:
        for patches in it:
            for x, y, p in patches:
                buf[y:y + p.shape[0], x:x + p.shape[1]] = p
            yield buf
            for x, y, p in patches:
                buf[y:y + p.shape[0], x:x + p.shape[1]] = 0
    finally:
        if pool:
            pool.terminate()
