"""faster-whisper transcription -> editable captions.json draft (+ raw dump).
Lessons baked in: force --lang (Whisper mislabels Hindi as Urdu), no initial_prompt (it biases output),
translate each phrase separately so EN lines stay aligned to the source phrase timing."""
import json, os, re, sys
from .translit import romanize

STOP = set("""a an the and or but if of to in on at by for with from is are was were be been being am i you he
she it we they me him her us them my your his its our their this that these those do does did not no
yes so just very really what which who whom how when where why there here then than too can will would
shall should could may might must have has had i'm it's that's don't i'll we'll you're okay ok oh hello
hey hi let's like""".split())


HALLU = re.compile(r"^(thank(s| you)( (so|very) much)?( for watching)?|you|bye\.?|please subscribe.*|subtitles? by.*)[.!]*$", re.I)


def _overlap_text(full_tr, s, e):
    best = max(full_tr, key=lambda t: min(e, t["e"]) - max(s, t["s"]), default=None)
    if best and min(e, best["e"]) - max(s, best["s"]) > 0:
        return best["text"]
    return ""


def _clean(w):
    return re.sub(r"[^\w']+", "", w.lower())


def _pick_highlight(en):
    cands = [w for w in en.split() if _clean(w) and _clean(w) not in STOP and len(_clean(w)) >= 4]
    return [max(cands, key=lambda w: len(_clean(w)))] if cands else []


def _chunks(words, max_words=6, max_dur=2.8, gap=0.45):
    out, cur = [], []
    for k, w in enumerate(words):
        if cur and (w["s"] - cur[-1]["e"] > gap or len(cur) >= max_words or w["e"] - cur[0]["s"] > max_dur):
            out.append(cur); cur = []
        cur.append(w)
        if re.search(r"[.?!,।؟]$", w["w"].strip()):
            out.append(cur); cur = []
    if cur:
        out.append(cur)
    return out


def transcribe(audio_path, out_dir, lang=None, model_name="large-v3", vad=False, hud_left=None, hud_right=None):
    from faster_whisper import WhisperModel, decode_audio
    sys.stderr.write(f"  loading whisper {model_name} (first run downloads ~3 GB)\n")
    m = WhisperModel(model_name, device="cpu", compute_type="int8")
    audio = decode_audio(audio_path, sampling_rate=16000)
    segs, info = m.transcribe(audio, language=lang, task="transcribe", word_timestamps=True, beam_size=5,
                              vad_filter=vad, condition_on_previous_text=False)
    segs = list(segs)
    lang = lang or info.language
    sys.stderr.write(f"  language={lang} (detected {info.language} p={info.language_probability:.2f})\n")
    words = [{"w": w.word.strip(), "s": float(w.start), "e": float(w.end), "p": float(w.probability)}
             for s in segs for w in (s.words or []) if w.word.strip()]
    full_tr = []
    if lang != "en":
        tsegs, _ = m.transcribe(audio, language=lang, task="translate", beam_size=5, vad_filter=vad,
                                condition_on_previous_text=False)
        full_tr = [{"s": round(s.start, 2), "e": round(s.end, 2), "text": s.text.strip()} for s in tsegs]
    chunks = []
    for ch in _chunks(words):
        s, e = ch[0]["s"], ch[-1]["e"]
        native = " ".join(w["w"] for w in ch)
        if lang == "en":
            en = native
        else:
            a, b = max(0, int((s - 0.25) * 16000)), min(len(audio), int((e + 0.25) * 16000))
            ts, _ = m.transcribe(audio[a:b], language=lang, task="translate", beam_size=5,
                                 without_timestamps=True, condition_on_previous_text=False)
            en = " ".join(t.text.strip() for t in ts).strip()
        check = False
        if not en or HALLU.match(en.strip()):   # classic Whisper hallucinations on short slices
            en = _overlap_text(full_tr, s, e)
            check = True
            if HALLU.match(en.strip() or "you"):
                en = ""
        chunks.append({"check": True} if check else {})
        chunks[-1].update({"s": round(s, 2), "e": round(e, 2), "src": romanize(native) if lang == "hi" else native,
                       "en": en, "hl": _pick_highlight(en), "native": native,
                       "conf": round(sum(w["p"] for w in ch) / len(ch), 2)})
        if lang == "en":
            chunks[-1]["src"] = ""
        sys.stderr.write(f"  [{s:6.2f}-{e:6.2f}] {chunks[-1]['src']}  ->  {en}\n")
    json.dump({"language": lang, "segments": [{"s": s.start, "e": s.end, "text": s.text} for s in segs],
               "words": words, "translation_full": full_tr},
              open(os.path.join(out_dir, "asr_raw.json"), "w"), ensure_ascii=False, indent=1)
    cfg = {"_help": ("DRAFT - review every line, then re-render with --captions <this file> --only captions. "
                     "s/e = seconds; src = small decoded line (romanised source language, '' hides it); "
                     "en = big English line (Whisper translation is weak: write/fix it from native/src; "
                     "'check': true marks lines whose translation was missing or a known hallucination); "
                     "hl = words of en to highlight; native/conf/check are reference only."),
           "language": lang,
           "hud_left": hud_left if hud_left is not None else "Reconstructed from lip movement",
           "hud_right": hud_right if hud_right is not None else (f"{lang.upper()} \u2192 EN" if lang != "en" else "LIP \u2192 TEXT"),
           "chunks": chunks}
    return cfg


def fmt_ts(t):
    t = max(0, t); h = int(t // 3600); m = int(t % 3600 // 60); s = t % 60
    return f"{h:02d}:{m:02d}:{int(s):02d},{int(round((s - int(s)) * 1000)) % 1000:03d}"


def write_srt(cfg, path, key):
    lines = []
    k = 0
    for ch in cfg["chunks"]:
        txt = str(ch.get(key, "")).strip()
        if not txt:
            continue
        k += 1
        lines += [str(k), f"{fmt_ts(ch['s'])} --> {fmt_ts(ch['e'] + 0.4)}", txt, ""]
    open(path, "w").write("\n".join(lines))
